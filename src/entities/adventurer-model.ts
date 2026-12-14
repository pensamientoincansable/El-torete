/**
 * Protagonista: el aventurero de `src/assets/personajes/aventurero`.
 *
 * El GLB comprimido conserva **todos** los 523 204 triángulos y 269 896 vértices del original.
 * No es una malla tubular: es un relieve fotográfico con profundidad, con color en `COLOR_0` y
 * once huesos (`b0`…`b10`). Su único clip original anima exclusivamente `b0`. Si se giran por su
 * cuenta los huesos de brazos, piernas o tronco, las capas del relieve se separan: la vista
 * frontal aguanta, pero aparecen cuñas y agujeros en los laterales y la espalda, sobre todo al
 * caminar. Por eso las seis animaciones de este módulo mueven **solo la raíz `b0`**, como cuerpo
 * rígido (balanceo, cabeceo y respiración uniformes), y dejan los otros diez huesos en reposo.
 * La silueta original se mantiene idéntica desde cualquier ángulo y en cualquier clip.
 *
 * La nariz mira a **+z**, igual que el modelo anterior y que `atan2(dirX, dirZ)` de `PlayerEntity`.
 * El GLB usa `EXT_meshopt_compression` + `KHR_mesh_quantization`: `GLTFLoader` necesita el
 * `MeshoptDecoder` de Three antes de leerlo. La compresión no elimina geometría.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import adventurerUrl from '../assets/personajes/optimized/aventurero.glb?url';
import type { CharacterClip, CharacterModel } from './character-model';

/** Altura del modelo optimizado en su GLB, en metros. */
export const ADVENTURER_HEIGHT = 1.725;
/** Altura de las caderas (`b0`) en reposo, en metros. La usa el ancla del asiento del coche. */
export const ADVENTURER_HIP_HEIGHT = 0.7537453174591064;

/** Nombres de los once huesos, para comprobar que el esqueleto sigue completo. */
const BONE_NAMES = ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10'] as const;
const ROOT_BONE = 'b0';
const TAU = Math.PI * 2;

interface RigidPose {
  /** Desplazamiento de la raíz respecto a su posición de reposo, en metros. */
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

interface RestPose {
  x: number;
  y: number;
  z: number;
}

export interface AdventurerAssets {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

/**
 * Construye un clip de **cuerpo rígido**: tres pistas, todas sobre `b0`. No se escriben pistas
 * para brazos, piernas ni tronco: así ningún fundido entre clips puede doblar el relieve y romper
 * las vistas laterales o traseras.
 */
function buildClip(
  name: CharacterClip,
  duration: number,
  frames: number,
  rest: RestPose,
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
    positions.set([rest.x + pose.x, rest.y + pose.y, rest.z + pose.z], frame * 3);
    quaternion.setFromEuler(euler.set(pose.pitch, pose.yaw, pose.roll, 'XYZ'));
    rotations.set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], frame * 4);
    scales.set([pose.scale, pose.scale, pose.scale], frame * 3);
  }

  return new THREE.AnimationClip(name, duration, [
    new THREE.VectorKeyframeTrack(`${ROOT_BONE}.position`, times, positions),
    new THREE.QuaternionKeyframeTrack(`${ROOT_BONE}.quaternion`, times, rotations),
    new THREE.VectorKeyframeTrack(`${ROOT_BONE}.scale`, times, scales),
  ]);
}

/** Respiración casi imperceptible; el original también animaba únicamente `b0`. */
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
export function createAdventurerClips(scene: THREE.Group): THREE.AnimationClip[] {
  const missing = BONE_NAMES.filter((name) => !scene.getObjectByName(name));
  if (missing.length > 0) {
    throw new Error(`El GLB del aventurero no tiene los huesos ${missing.join(', ')}`);
  }
  const root = scene.getObjectByName(ROOT_BONE);
  const rest: RestPose = {
    x: root?.position.x ?? 0,
    y: root?.position.y ?? ADVENTURER_HIP_HEIGHT,
    z: root?.position.z ?? 0,
  };
  const clips: THREE.AnimationClip[] = [
    buildClip('idle', 3.2, 17, rest, idlePose),
    buildClip('walk', 1, 17, rest, (phase) => locomotionPose(phase, false)),
    buildClip('run', 0.62, 17, rest, (phase) => locomotionPose(phase, true)),
    buildClip('jump', 0.58, 15, rest, jumpPose),
    buildClip('sit', 1, 2, rest, sittingPose),
    buildClip('talk', 2.4, 17, rest, talkPose),
  ];
  // Defensa frente a futuros cambios: si una pista toca otro hueso, las capas del relieve se
  // separarían otra vez en las vistas de perfil y espalda.
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (track.name.split('.')[0] !== ROOT_BONE) {
        throw new Error(`El clip ${clip.name} deforma el aventurero con la pista ${track.name}`);
      }
    }
  }
  return clips;
}

/** Carga el GLB del protagonista y prepara sus clips; la caché vive en `character-model.ts`. */
export async function loadAdventurerAssets(): Promise<AdventurerAssets> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(adventurerUrl);
  gltf.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = true;
    // `World.dispose` no debe liberar la malla compartida por las instancias del caché.
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  return { scene: gltf.scene, clips: createAdventurerClips(gltf.scene) };
}

/** Libera la malla y el material original cuando ya no queda ningún mundo en pantalla. */
export function disposeAdventurerAssets(assets: AdventurerAssets): void {
  assets.scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => material.dispose());
  });
}

/**
 * Crea una instancia del aventurero. `SkeletonUtils.clone` duplica los 11 huesos pero comparte la
 * geometría: el jugador a pie y el conductor de sus coches usan la misma malla cacheada.
 */
export function createAdventurerModel(assets: AdventurerAssets, height: number): CharacterModel {
  const root = cloneSkinned(assets.scene) as THREE.Group;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0,
    // El mismo relleno cálido que el reparto: evita que la ropa se hunda en negro de noche.
    emissive: 0x28231d,
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide,
  });
  material.name = 'adventurer';
  material.userData.sharedTexture = true;
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.material = material;
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = true;
    object.userData.sharedGeometry = true;
    object.userData.sharedTexture = true;
  });
  root.scale.setScalar(height / ADVENTURER_HEIGHT);

  const mixer = new THREE.AnimationMixer(root);
  const actions: Partial<Record<CharacterClip, THREE.AnimationAction>> = {};
  for (const clip of assets.clips) {
    const action = mixer.clipAction(clip);
    action.enabled = true;
    actions[clip.name as CharacterClip] = action;
  }
  let current: CharacterClip | null = null;
  let oneShot: THREE.AnimationAction | null = null;
  const model: CharacterModel = {
    root,
    material,
    mixer,
    actions,
    // El aventurero lleva el color horneado en `COLOR_0`: no tiene regiones que retintar.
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
      material.dispose();
      root.removeFromParent();
    },
  };
  model.play('idle', 0);
  return model;
}
