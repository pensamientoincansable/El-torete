/**
 * Protagonista: el aventurero **riggeado** de `src/assets/personajes/aventurero`.
 *
 * El GLB trae 78 190 triángulos texturizados, un esqueleto Mixamo de 22 huesos y siete clips CC0
 * (`idle`, `walk`, `run`, `jump`, `wave`, `walk-cartoon`, `run-cartoon`). Se comprime con Meshopt
 * sin simplificar y sin tocar las imágenes; `GLTFLoader` necesita `MeshoptDecoder` para leerlo.
 *
 * El juego espera ocho estados: los cuatro que vienen en el GLB, `talk` (reutiliza `wave`), y
 * `sit`, `crouch` y `punch`, que se generan aquí como poses sobre los huesos del propio rig.
 * `SkeletonUtils.clone` comparte geometría y texturas entre el jugador y sus conductores, pero
 * da a cada instancia su propio esqueleto y su `AnimationMixer`.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import adventurerUrl from '../assets/personajes/optimized/aventurero.glb?url';
import type { CharacterClip, CharacterModel } from './character-model';

/** Altura del GLB riggeado, en metros; los pies ya están en `y = 0`. */
export const ADVENTURER_HEIGHT = 1.8968850374221802;
/** El modelo nuevo ya está apoyado en el suelo. Se conserva por si se regenera con otra cota. */
export const ADVENTURER_GROUND_OFFSET = 0;
/** Altura del hueso `Hips`; ancla el asiento de los vehículos. */
export const ADVENTURER_HIP_HEIGHT = 0.9215437997155822;

type BoneDelta = [number, number, number];
interface RigPose {
  /** Rotación local adicional sobre la pose de reposo, en radianes. */
  bones?: Record<string, BoneDelta>;
  /** Desplazamiento vertical de `Hips` respecto a su posición de reposo. */
  hipsY?: number;
}

export interface WorldRigPose {
  /**
   * Rotación adicional en el espacio del personaje (`+X` izquierda, `+Y` arriba, `+Z` frente),
   * en radianes (Euler XYZ) aplicada antes de la orientación mundial de reposo de cada hueso.
   */
  bones?: Record<string, BoneDelta>;
  /** Desplazamiento vertical de `Hips` respecto a su posición de reposo. */
  hipsY?: number;
  /** Desplazamiento en profundidad de `Hips` respecto a su posición de reposo. */
  hipsZ?: number;
}

export interface AdventurerAssets {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
  /** Altura real de la malla cargada. */
  height: number;
  /** Distancia desde el origen del GLB hasta la planta de los pies. */
  groundOffset: number;
}

/** Baja los brazos desde la pose en T del rig. */
const ARMS_DOWN: Record<string, BoneDelta> = {
  LeftArm: [0, 0, -1.05],
  RightArm: [0, 0, 1.05],
};

/**
 * Pose de agachado en espacio del personaje (`+Z` frente, `+X` izquierda, `+Y` arriba):
 * muslos adelantados (`-X`) y pantorrillas flexionadas hacia atrás (`+X`) para que las rodillas
 * doblen siempre hacia adelante sin depender de los ejes locales del rig Mixamo, con las suelas
 * apoyadas planas en el suelo y el torso ligeramente inclinado al frente.
 */
export function buildCrouchPose(hipsY: number, breathe = 0): WorldRigPose {
  return {
    hipsY: hipsY - breathe * 0.008,
    hipsZ: -0.02,
    bones: {
      Hips: [0.22 + breathe * 0.02, 0, 0],
      Spine: [0.28 + breathe * 0.03, 0, 0],
      Spine1: [0.24 + breathe * 0.02, 0, 0],
      Spine2: [0.18 + breathe * 0.015, 0, 0],
      Neck: [0.06, 0, 0],
      Head: [-0.04, 0, 0],
      LeftUpLeg: [-1.02 - breathe * 0.015, 0.16, 0],
      RightUpLeg: [-1.02 - breathe * 0.015, -0.16, 0],
      LeftLeg: [0.88 + breathe * 0.015, 0.06, 0],
      RightLeg: [0.88 + breathe * 0.015, -0.06, 0],
      LeftFoot: [0, 0.06, 0],
      RightFoot: [0, -0.06, 0],
      LeftShoulder: [0, -0.08, -0.14],
      RightShoulder: [0, 0.08, 0.14],
      LeftArm: [0, -0.58, -1.12],
      RightArm: [0, 0.58, 1.12],
      LeftForeArm: [0, -1.42, -0.25],
      RightForeArm: [0, 1.42, 0.25],
      LeftHand: [0, -1.4, -0.2],
      RightHand: [0, 1.4, 0.2],
    },
  };
}

const PUNCH_WINDUP: RigPose = {
  bones: {
    Spine: [0, -0.12, 0],
    Spine1: [0, -0.08, 0],
    LeftArm: [0, 0, -1.05],
    RightArm: [0, 0.35, 1.05],
    RightForeArm: [-0.5, 0, 0],
  },
};

const PUNCH_STRIKE: RigPose = {
  bones: {
    Spine: [0, 0.12, 0],
    Spine1: [0, 0.1, 0],
    LeftArm: [0, 0, -1.05],
    RightArm: [0, 1.25, 1.05],
    RightForeArm: [-0.25, 0, 0],
    RightShoulder: [0, 0.15, 0],
  },
};

const PUNCH_RECOVER: RigPose = {
  bones: { ...ARMS_DOWN },
};

function renameClip(source: THREE.AnimationClip, name: CharacterClip): THREE.AnimationClip {
  const clip = source.clone();
  clip.name = name;
  return clip;
}

/**
 * Crea un clip de pose con pistas para **los 22 huesos** y para `Hips.position`. Escribir todos
 * los huesos evita que, al fundir con otro clip, un brazo o una pierna se quede en la pose
 * anterior. Las rotaciones se aplican sobre el cuaternión de reposo del rig.
 */
function buildPoseClip(
  name: CharacterClip,
  duration: number,
  times: number[],
  poses: RigPose[],
  boneNames: string[],
  rest: Map<string, THREE.Quaternion>,
  hipsRest: THREE.Vector3,
): THREE.AnimationClip {
  const timeArray = new Float32Array(times);
  const positions = new Float32Array(times.length * 3);
  const rotations = new Map<string, Float32Array>();
  for (const bone of boneNames) rotations.set(bone, new Float32Array(times.length * 4));
  const quaternion = new THREE.Quaternion();
  const delta = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  poses.forEach((pose, frame) => {
    positions.set([hipsRest.x, hipsRest.y + (pose.hipsY ?? 0), hipsRest.z], frame * 3);
    for (const bone of boneNames) {
      const base = rest.get(bone) ?? new THREE.Quaternion();
      const angles = pose.bones?.[bone];
      quaternion.copy(base);
      if (angles) {
        delta.setFromEuler(euler.set(angles[0], angles[1], angles[2], 'XYZ'));
        quaternion.multiply(delta);
      }
      rotations.get(bone)!.set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], frame * 4);
    }
  });

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('Hips.position', timeArray, positions),
  ];
  for (const bone of boneNames) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, timeArray, rotations.get(bone)!),
    );
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

/**
 * Pose de conducción de coche en espacio del personaje (`+Z` frente, `+X` izquierda, `+Y` arriba):
 * piernas extendidas hacia los pedales (evita que las botas sobresalgan por debajo del chasis en
 * deportivos bajos) y ambas manos adelantadas a la altura del volante.
 */
export const DRIVING_SIT_POSE: WorldRigPose = {
  hipsY: -0.1,
  bones: {
    Hips: [-0.14, 0, 0],
    Spine: [-0.08, 0, 0],
    Spine1: [-0.06, 0, 0],
    Spine2: [-0.03, 0, 0],
    Neck: [0.08, 0, 0],
    Head: [0.04, 0, 0],
    LeftUpLeg: [-1.52, 0.14, 0],
    RightUpLeg: [-1.52, -0.14, 0],
    LeftLeg: [-0.98, 0.08, 0],
    RightLeg: [-0.98, -0.08, 0],
    LeftFoot: [-0.28, 0.08, 0],
    RightFoot: [-0.28, -0.08, 0],
    // Desde T-pose (`LeftArm` en `+X`, `RightArm` en `-X`): adelanta los brazos hacia el volante.
    LeftShoulder: [0, -0.12, -0.06],
    RightShoulder: [0, 0.12, 0.06],
    LeftArm: [0, -1.08, -0.54],
    RightArm: [0, 1.08, 0.54],
    LeftForeArm: [0, -1.62, 0.18],
    RightForeArm: [0, 1.62, -0.18],
    LeftHand: [0, -1.58, 0.12],
    RightHand: [0, 1.58, -0.12],
  },
};

/**
 * Pose de conducción en moto/Vespa: piernas a escuadra para apoyar las botas en la plataforma y
 * brazos algo más bajos y adelantados para sujetar el manillar.
 */
export const MOTO_SIT_POSE: WorldRigPose = {
  hipsY: -0.1,
  bones: {
    Hips: [0.04, 0, 0],
    Spine: [0.08, 0, 0],
    Spine1: [0.1, 0, 0],
    Spine2: [0.08, 0, 0],
    Neck: [-0.02, 0, 0],
    Head: [-0.04, 0, 0],
    LeftUpLeg: [-1.22, 0.22, 0],
    RightUpLeg: [-1.22, -0.22, 0],
    LeftLeg: [-0.14, 0.1, 0],
    RightLeg: [-0.14, -0.1, 0],
    LeftFoot: [0.02, 0.08, 0],
    RightFoot: [0.02, -0.08, 0],
    LeftShoulder: [0, -0.15, -0.08],
    RightShoulder: [0, 0.15, 0.08],
    LeftArm: [0, -1.08, -0.82],
    RightArm: [0, 1.08, 0.82],
    LeftForeArm: [0, -1.35, -0.25],
    RightForeArm: [0, 1.35, 0.25],
    LeftHand: [0, -1.38, -0.2],
    RightHand: [0, 1.38, 0.2],
  },
};

/** Desplazamiento vertical de `Hips` respecto al reposo en el clip `sit` de ambos protagonistas. */
export const DRIVING_SIT_HIPS_DROP = -(DRIVING_SIT_POSE.hipsY ?? 0);

/**
 * Construye un clip a partir de rotaciones absolutas (respecto al reposo en T) definidas en el
 * espacio del personaje. Evita depender del signo de los ejes locales de cada rig Mixamo.
 */
export function buildWorldPoseClip(
  name: CharacterClip,
  duration: number,
  times: number[],
  poses: WorldRigPose[],
  scene: THREE.Group,
): THREE.AnimationClip {
  scene.updateMatrixWorld(true);
  const hips = scene.getObjectByName('Hips');
  if (!hips) throw new Error('Falta el hueso Hips en el esqueleto');
  // Incluye tanto los `THREE.Bone` del skin como nodos intermedios del árbol (p. ej. `RightHandMiddle2`
  // en `madrilena.glb`, que GLTFLoader instancia como `Object3D` al no estar en `skin.joints`).
  const bones: THREE.Object3D[] = [];
  const collect = (node: THREE.Object3D): void => {
    bones.push(node);
    for (const child of node.children) collect(child);
  };
  collect(hips);
  const boneSet = new Set(bones);
  const hipsRest = hips.position.clone();
  const restWorld = new Map(
    bones.map((bone) => [bone.name, bone.getWorldQuaternion(new THREE.Quaternion())]),
  );
  const restLocal = new Map(bones.map((bone) => [bone.name, bone.quaternion.clone()]));
  const rootParentWorld = new THREE.Quaternion();
  if (hips.parent) hips.parent.getWorldQuaternion(rootParentWorld);

  const timeArray = new Float32Array(times);
  const positions = new Float32Array(times.length * 3);
  const rotations = new Map<string, Float32Array>();
  for (const bone of bones) rotations.set(bone.name, new Float32Array(times.length * 4));

  const delta = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const invParent = new THREE.Quaternion();
  const local = new THREE.Quaternion();

  poses.forEach((pose, frame) => {
    positions.set(
      [hipsRest.x, hipsRest.y + (pose.hipsY ?? 0), hipsRest.z + (pose.hipsZ ?? 0)],
      frame * 3,
    );
    const computedWorld = new Map<string, THREE.Quaternion>();
    for (const bone of bones) {
      const parentName = bone.parent && boneSet.has(bone.parent) ? bone.parent.name : null;
      const parentWorld = parentName ? computedWorld.get(parentName) : rootParentWorld;
      const angles = pose.bones?.[bone.name];
      const world = new THREE.Quaternion();
      if (angles) {
        // Orden YXZ: primero baja/alza en X/Z si corresponde y orienta en yaw Y alrededor del eje vertical.
        euler.set(angles[0], angles[1], angles[2], 'YXZ');
        delta.setFromEuler(euler);
        world.multiplyQuaternions(delta, restWorld.get(bone.name)!).normalize();
      } else if (parentWorld) {
        world.multiplyQuaternions(parentWorld, restLocal.get(bone.name)!).normalize();
      } else {
        world.copy(restWorld.get(bone.name)!);
      }
      computedWorld.set(bone.name, world);
      if (parentWorld) {
        invParent.copy(parentWorld).invert();
        local.multiplyQuaternions(invParent, world).normalize();
      } else {
        local.copy(world);
      }
      const arr = rotations.get(bone.name)!;
      if (frame > 0) {
        const prev = (frame - 1) * 4;
        const dot =
          arr[prev] * local.x +
          arr[prev + 1] * local.y +
          arr[prev + 2] * local.z +
          arr[prev + 3] * local.w;
        if (dot < 0) local.set(-local.x, -local.y, -local.z, -local.w);
      }
      arr.set([local.x, local.y, local.z, local.w], frame * 4);
    }
  });

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('Hips.position', timeArray, positions),
  ];
  for (const bone of bones) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`,
        timeArray,
        rotations.get(bone.name)!,
      ),
    );
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

/** Clips que consume `CharacterModel`, combinando los del GLB con tres poses procedurales. */
export function createAdventurerClips(
  scene: THREE.Group,
  animations: THREE.AnimationClip[],
): THREE.AnimationClip[] {
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  scene.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) {
      skinnedMeshes.push(object as THREE.SkinnedMesh);
    }
  });
  if (skinnedMeshes.length === 0) {
    throw new Error('El GLB del aventurero no trae malla con esqueleto');
  }
  const skinned = skinnedMeshes[0];
  const boneNames = skinned.skeleton.bones.map((bone) => bone.name);
  const rest = new Map(skinned.skeleton.bones.map((bone) => [bone.name, bone.quaternion.clone()]));
  const hips = scene.getObjectByName('Hips');
  if (!hips) throw new Error('El GLB del aventurero no trae el hueso Hips');
  const hipsRest = hips.position.clone();

  const byName = new Map(animations.map((clip) => [clip.name, clip]));
  const required = ['idle', 'walk', 'run', 'jump', 'wave'] as const;
  for (const name of required) {
    if (!byName.has(name)) throw new Error(`Falta el clip «${name}» en el GLB riggeado`);
  }

  return [
    renameClip(byName.get('idle')!, 'idle'),
    renameClip(byName.get('walk')!, 'walk'),
    renameClip(byName.get('run')!, 'run'),
    renameClip(byName.get('jump')!, 'jump'),
    renameClip(byName.get('wave')!, 'talk'),
    buildWorldPoseClip('sit', 1, [0, 1], [DRIVING_SIT_POSE, DRIVING_SIT_POSE], scene),
    buildWorldPoseClip(
      'crouch',
      1.8,
      [0, 0.9, 1.8],
      [buildCrouchPose(-0.36, 0), buildCrouchPose(-0.36, 1), buildCrouchPose(-0.36, 0)],
      scene,
    ),
    buildPoseClip(
      'punch',
      0.32,
      [0, 0.1, 0.22, 0.32],
      [PUNCH_WINDUP, PUNCH_STRIKE, PUNCH_STRIKE, PUNCH_RECOVER],
      boneNames,
      rest,
      hipsRest,
    ),
  ];
}

/** Carga el GLB comprimido del protagonista y prepara sus ocho clips. */
export async function loadAdventurerAssets(): Promise<AdventurerAssets> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(adventurerUrl);
  gltf.scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  const height = bounds.max.y - bounds.min.y;
  const groundOffset = -bounds.min.y;
  gltf.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    // Un `SkinnedMesh` puede salirse de la caja de la pose de reposo al animarse.
    object.frustumCulled = false;
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  return {
    scene: gltf.scene,
    clips: createAdventurerClips(gltf.scene, gltf.animations),
    height,
    groundOffset,
  };
}

/** Libera la malla, el material y las tres texturas del caché cuando ya no queda ningún mundo. */
export function disposeAdventurerAssets(assets: AdventurerAssets): void {
  const textures = new Set<THREE.Texture>();
  assets.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      const mapped = material as THREE.MeshStandardMaterial;
      for (const key of [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'aoMap',
        'emissiveMap',
        'bumpMap',
        'alphaMap',
      ] as const) {
        const texture = mapped[key];
        if (texture) textures.add(texture);
      }
      material.dispose();
    });
  });
  textures.forEach((texture) => texture.dispose());
}

/** Crea una instancia con esqueleto propio; geometría y texturas se comparten desde el caché. */
export function createAdventurerModel(
  assets: AdventurerAssets,
  height: number,
  options: { name?: string; jumpTimeScale?: number } = {},
): CharacterModel {
  const modelName = options.name ?? 'adventurer';
  const jumpTimeScale = options.jumpTimeScale ?? 1.9;
  const scale = height / assets.height;
  const root = cloneSkinned(assets.scene) as THREE.Group;
  root.name = modelName;
  root.scale.setScalar(scale);
  root.position.y = assets.groundOffset * scale;

  const materials: THREE.MeshStandardMaterial[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = Array.isArray(object.material) ? object.material[0] : object.material;
    const copy = source.clone() as THREE.MeshStandardMaterial;
    copy.name = modelName;
    copy.emissive.set(0x28231d);
    copy.emissiveIntensity = 0.28;
    copy.side = THREE.DoubleSide;
    copy.userData.sharedTexture = true;
    object.material = copy;
    materials.push(copy);
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = false;
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  if (materials.length === 0) throw new Error(`El GLB de ${modelName} no trae ningún material`);
  const resolvedMaterial = materials[0];

  const mixer = new THREE.AnimationMixer(root);
  const actions: Partial<Record<CharacterClip, THREE.AnimationAction>> = {};
  for (const clip of assets.clips) {
    const action = mixer.clipAction(clip);
    action.enabled = true;
    // El salto se acelera para cuadrar con la física del jugador (0,58 s).
    if (clip.name === 'jump') action.timeScale = jumpTimeScale;
    actions[clip.name as CharacterClip] = action;
  }
  let current: CharacterClip | null = null;
  let oneShot: THREE.AnimationAction | null = null;
  const model: CharacterModel = {
    root,
    material: resolvedMaterial,
    mixer,
    actions,
    // El color viene del atlas de texturas; no hay regiones que retintar.
    setRegionColor(region, color) {
      void region;
      void color;
    },
    get current() {
      return current;
    },
    get finished() {
      return oneShot ? oneShot.time >= oneShot.getClip().duration : true;
    },
    play(clip, fade = 0.18, once = false) {
      const next = actions[clip];
      if (!next) return;
      if (current === clip && !once) return;
      const previous = current && current !== clip ? actions[current] : null;
      if (once) {
        next.setLoop(THREE.LoopOnce, 1);
        next.clampWhenFinished = true;
        next.reset();
        oneShot = next;
      } else {
        next.setLoop(THREE.LoopRepeat, Infinity);
        next.clampWhenFinished = false;
        if (current !== clip) next.reset();
      }
      next.setEffectiveWeight(1).fadeIn(fade).play();
      if (previous) previous.fadeOut(fade);
      current = clip;
    },
    update(delta) {
      mixer.update(delta);
    },
    dispose() {
      mixer.stopAllAction();
      for (const material of materials) material.dispose();
      root.removeFromParent();
    },
  };
  model.play('idle', 0);
  return model;
}
