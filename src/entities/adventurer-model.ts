/**
 * Protagonista: el aventurero de `src/assets/personajes/aventurero`.
 *
 * El GLB nuevo es muy distinto del anterior: 78 190 triángulos texturizados con atlas de color,
 * normales y metallic/roughness, vistas de frente/espalda/perfil, y **sin esqueleto ni clips**.
 * No se le puede retargetear el Mixamo de 65 huesos del reparto ni girarle brazos o piernas:
 * cualquier deformación por huesos separaría las caras del modelo. Las seis animaciones de este
 * módulo mueven por tanto un grupo hijo (`adventurerPose`) como cuerpo rígido: balanceo,
 * cabeceo, guiñada y escala uniforme. La malla conserva exactamente su forma desde todos los
 * ángulos y sus tres texturas originales.
 *
 * La nariz mira a **+z**, igual que `atan2(dirX, dirZ)` de `PlayerEntity`. El GLB tiene el origen
 * en las caderas (los pies caen en `y ≈ -0,951`): se desplaza la malla hacia arriba para apoyarla
 * en el suelo. Usa `EXT_meshopt_compression` + `KHR_mesh_quantization`, así que `GLTFLoader`
 * necesita el `MeshoptDecoder` de Three antes de leerlo.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import adventurerUrl from '../assets/personajes/optimized/aventurero.glb?url';
import type { CharacterClip, CharacterModel } from './character-model';

/** Altura del GLB de origen, en metros (de `y = -0,951` a `y = 0,945`). */
export const ADVENTURER_HEIGHT = 1.8968850374221802;
/** Desplazamiento vertical para dejar los pies en `y = 0`; equivale a la altura de caderas. */
export const ADVENTURER_GROUND_OFFSET = 0.9514750242233276;
/** Altura aproximada de las caderas tras apoyar el modelo; ancla el asiento de los coches. */
export const ADVENTURER_HIP_HEIGHT = ADVENTURER_GROUND_OFFSET;

/** Nombre del grupo que mueven los clips. La raíz queda libre para la escala del jugador/coche. */
const POSE_NODE = 'adventurerPose';
const TAU = Math.PI * 2;

interface RigidPose {
  /** Desplazamiento del grupo animado, en metros. */
  x: number;
  y: number;
  z: number;
  /** Cabeceo, guiñada y balanceo de todo el modelo, en radianes. */
  pitch: number;
  yaw: number;
  roll: number;
  /** Escala uniforme: nunca se estira un eje más que otro. */
  scale: number;
}

export interface AdventurerAssets {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
  /** Altura real de la malla cargada, por si el GLB se regenera con otras cotas. */
  height: number;
  /** Distancia desde el origen del GLB hasta la planta de los pies. */
  groundOffset: number;
}

/**
 * Construye un clip de cuerpo rígido sobre `adventurerPose`. No hay pistas para huesos (el GLB
 * no tiene esqueleto) ni para la raíz: así la escala que aplican `PlayerEntity` y los vehículos
 * no se pelea con el `AnimationMixer`.
 */
function buildClip(
  name: CharacterClip,
  duration: number,
  frames: number,
  poseAt: (phase: number) => RigidPose,
): THREE.AnimationClip {
  const times = new Float32Array(frames);
  const positions = new Float32Array(frames * 3);
  const rotations = new Float32Array(frames * 4);
  const scales = new Float32Array(frames * 3);
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  for (let frame = 0; frame < frames; frame += 1) {
    const phase = frame / (frames - 1);
    const pose = poseAt(phase);
    times[frame] = phase * duration;
    positions.set([pose.x, pose.y, pose.z], frame * 3);
    quaternion.setFromEuler(euler.set(pose.pitch, pose.yaw, pose.roll, 'XYZ'));
    rotations.set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], frame * 4);
    scales.set([pose.scale, pose.scale, pose.scale], frame * 3);
  }

  return new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack(`${POSE_NODE}.position`, times, positions),
    new THREE.QuaternionKeyframeTrack(`${POSE_NODE}.quaternion`, times, rotations),
    new THREE.VectorKeyframeTrack(`${POSE_NODE}.scale`, times, scales),
  ]);
}

/** Respiración casi imperceptible. */
function idlePose(phase: number): RigidPose {
  const breath = Math.sin(phase * TAU);
  return {
    x: 0,
    y: breath * 0.004,
    z: 0,
    pitch: breath * 0.003,
    yaw: breath * 0.005,
    roll: 0,
    scale: 1 + breath * 0.0015,
  };
}

/** Andar/correr = subir y bajar el cuerpo, inclinarlo y girarlo un poco; las piernas no se abren. */
function locomotionPose(phase: number, running: boolean): RigidPose {
  const cycle = phase * TAU;
  const wave = Math.sin(cycle);
  const bob = Math.abs(Math.sin(cycle)) * (running ? 0.038 : 0.022);
  return {
    x: wave * (running ? 0.016 : 0.01),
    y: bob - (running ? 0.014 : 0.006),
    z: 0,
    pitch: running ? 0.06 : 0.03,
    yaw: wave * (running ? 0.02 : 0.015),
    roll: wave * (running ? 0.022 : 0.012),
    scale: 1,
  };
}

/** Salto: el motor ya eleva al jugador; el clip solo encoge y estira el cuerpo rígido. */
function jumpPose(phase: number): RigidPose {
  const air = Math.sin(Math.PI * phase);
  const crouch = Math.max(0, 1 - phase * 6) + Math.max(0, (phase - 0.85) * 6);
  return {
    x: 0,
    y: -0.025 * crouch,
    z: 0,
    pitch: 0.025 * air,
    yaw: 0,
    roll: 0,
    scale: 1 - 0.012 * crouch + 0.006 * air,
  };
}

/** Postura dentro del coche: ligera inclinación hacia el respaldo, sin doblar piernas ni brazos. */
function sittingPose(): RigidPose {
  return { x: 0, y: -0.012, z: 0, pitch: -0.05, yaw: 0, roll: 0, scale: 1 };
}

/** Conversación: el mismo balanceo que `idle`, con algo más de guiñada y cabeceo. */
function talkPose(phase: number): RigidPose {
  const gesture = Math.sin(phase * TAU);
  return {
    ...idlePose(phase),
    pitch: gesture * 0.012,
    yaw: gesture * 0.03,
  };
}

/** Los seis clips que espera `CharacterModel`, con el mismo nombre que los del reparto. */
export function createAdventurerClips(): THREE.AnimationClip[] {
  return [
    buildClip('idle', 3.2, 17, idlePose),
    buildClip('walk', 1, 17, (phase) => locomotionPose(phase, false)),
    buildClip('run', 0.62, 17, (phase) => locomotionPose(phase, true)),
    buildClip('jump', 0.58, 15, jumpPose),
    buildClip('sit', 1, 2, sittingPose),
    buildClip('talk', 2.4, 17, talkPose),
  ];
}

/** Carga el GLB del protagonista y prepara sus clips; la caché vive en `character-model.ts`. */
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
    object.frustumCulled = true;
    // `World.dispose` no debe liberar la malla compartida por las instancias del caché.
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  return { scene: gltf.scene, clips: createAdventurerClips(), height, groundOffset };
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

/**
 * Crea una instancia del aventurero. La malla y sus texturas se comparten entre instancias;
 * cada una clona solo el material (para que `World.dispose` pueda liberarlo) y crea un grupo
 * `adventurerPose` que es el único que mueven los clips.
 */
export function createAdventurerModel(assets: AdventurerAssets, height: number): CharacterModel {
  const root = new THREE.Group();
  root.name = 'adventurer';
  root.scale.setScalar(height / assets.height);
  const pose = new THREE.Group();
  pose.name = POSE_NODE;
  root.add(pose);
  const model = assets.scene.clone(true);
  model.position.y = assets.groundOffset;
  pose.add(model);

  const materials: THREE.MeshStandardMaterial[] = [];
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = Array.isArray(object.material) ? object.material[0] : object.material;
    const copy = source.clone() as THREE.MeshStandardMaterial;
    copy.name = 'adventurer';
    // Relleno cálido muy tenue, como en el reparto: evita que la textura se hunda en negro
    // de noche o en las caras opuestas al sol.
    copy.emissive.set(0x28231d);
    copy.emissiveIntensity = 0.28;
    copy.side = THREE.DoubleSide;
    // Las texturas viven en el caché de assets, no en este material clonado.
    copy.userData.sharedTexture = true;
    object.material = copy;
    materials.push(copy);
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = true;
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  if (materials.length === 0) throw new Error('El GLB del aventurero no trae ningún material');
  const resolvedMaterial = materials[0];

  const mixer = new THREE.AnimationMixer(root);
  const actions: Partial<Record<CharacterClip, THREE.AnimationAction>> = {};
  for (const clip of assets.clips) {
    const action = mixer.clipAction(clip);
    action.enabled = true;
    actions[clip.name as CharacterClip] = action;
  }
  let current: CharacterClip | null = null;
  let oneShot: THREE.AnimationAction | null = null;
  const modelInstance: CharacterModel = {
    root,
    material: resolvedMaterial,
    mixer,
    actions,
    // El aventurero lleva el color en su atlas: no tiene regiones que retintar.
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
      resolvedMaterial.dispose();
      root.removeFromParent();
    },
  };
  modelInstance.play('idle', 0);
  return modelInstance;
}
