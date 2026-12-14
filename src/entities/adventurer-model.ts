/**
 * Protagonista: el aventurero de `src/assets/personajes/aventurero`.
 *
 * El GLB optimizado trae color por vértice (sin textura), 11 huesos (`b0`…`b10`) y un único clip
 * de respiración. Es un esqueleto mucho más simple que el Mixamo de 65 huesos que usan los
 * vecinos, así que sus animaciones no se pueden retargetear: se generan aquí con pistas de giro
 * sobre los huesos del propio modelo. Así el protagonista conserva andar, correr, salto, postura
 * sentada y conversación sin mezclar dos rigs incompatibles.
 *
 * La nariz mira a **+z**, igual que el modelo anterior y que `atan2(dirX, dirZ)` de `PlayerEntity`:
 * un giro negativo en X adelanta una extremidad colgante. `b0` son las caderas; de él cuelgan el
 * tronco (`b1`, `b2`), los brazos (`b3`–`b6`) y las piernas (`b7`–`b10`).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import adventurerUrl from '../assets/personajes/optimized/aventurero.glb?url';
import type { CharacterClip, CharacterModel } from './character-model';

/** Altura del modelo optimizado en su GLB, en metros. */
export const ADVENTURER_HEIGHT = 1.725;
/** Altura de las caderas (`b0`) en reposo, en metros. La usa el ancla del asiento del coche. */
export const ADVENTURER_HIP_HEIGHT = 0.7537453174591064;

const BONE_NAMES = ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10'] as const;
type BoneName = (typeof BONE_NAMES)[number];
type Angles = [number, number, number];
const ZERO: Angles = [0, 0, 0];
const TAU = Math.PI * 2;

interface Pose {
  /** Desplazamiento lateral de las caderas. */
  rootX: number;
  /** Altura absoluta de `b0`: el clip de posición sustituye el valor de reposo. */
  rootY: number;
  /** Rotación local de cada hueso, en radianes (X = balanceo adelante/atrás). */
  angles: Partial<Record<BoneName, Angles>>;
}

export interface AdventurerAssets {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

/**
 * Construye un clip con pistas para **todos** los huesos, aunque no se muevan. Si un clip dejara
 * de escribir brazos o piernas, al fundirse con el siguiente esas extremidades se quedarían en la
 * última pose en vez de volver a reposo.
 */
function buildClip(
  name: CharacterClip,
  duration: number,
  frames: number,
  poseAt: (phase: number) => Pose,
): THREE.AnimationClip {
  const times = new Float32Array(frames);
  const rootPositions = new Float32Array(frames * 3);
  const rotations = {} as Record<BoneName, Float32Array>;
  for (const bone of BONE_NAMES) rotations[bone] = new Float32Array(frames * 4);
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');

  for (let frame = 0; frame < frames; frame += 1) {
    const phase = frame / (frames - 1);
    const pose = poseAt(phase);
    times[frame] = phase * duration;
    rootPositions.set([pose.rootX, pose.rootY, 0], frame * 3);
    for (const bone of BONE_NAMES) {
      const [x, y, z] = pose.angles[bone] ?? ZERO;
      quaternion.setFromEuler(euler.set(x, y, z, 'XYZ'));
      rotations[bone].set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], frame * 4);
    }
  }

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('b0.position', times, rootPositions),
  ];
  for (const bone of BONE_NAMES) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, rotations[bone]));
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

function locomotionPose(phase: number, restY: number, running: boolean): Pose {
  const cycle = phase * TAU;
  const wave = Math.sin(cycle);
  const swing = wave * (running ? 0.72 : 0.48);
  const bob = Math.abs(Math.sin(cycle)) * (running ? 0.035 : 0.018);
  const lean = running ? 0.11 : 0.04;
  const roll = wave * (running ? 0.025 : 0.015);
  const yaw = wave * 0.015;
  const leftLeg = -swing;
  const rightLeg = swing;
  // Contrabalanceo: el brazo del mismo lado va al revés que su pierna. Un giro X negativo
  // adelanta la extremidad, así que `leftArm` positivo la echa hacia atrás.
  const leftArm = swing * 0.7;
  const rightArm = -swing * 0.7;
  const leftKnee = 0.12 + Math.max(0, -leftLeg) * (running ? 0.8 : 0.55);
  const rightKnee = 0.12 + Math.max(0, -rightLeg) * (running ? 0.8 : 0.55);
  const leftElbow = -0.14 - Math.max(0, -leftArm) * 0.3;
  const rightElbow = -0.14 - Math.max(0, -rightArm) * 0.3;
  return {
    rootX: wave * 0.008,
    rootY: restY + bob,
    angles: {
      b0: [lean, yaw, roll],
      b1: [0, -yaw * 0.5, -roll * 0.4],
      b2: [0, yaw * 0.6, -roll * 0.5],
      b3: [leftArm, 0, -0.08],
      b4: [leftElbow, 0, 0],
      b5: [rightArm, 0, 0.08],
      b6: [rightElbow, 0, 0],
      b7: [leftLeg, 0, 0],
      b8: [leftKnee, 0, 0],
      b9: [rightLeg, 0, 0],
      b10: [rightKnee, 0, 0],
    },
  };
}

function idlePose(phase: number, restY: number): Pose {
  const breath = Math.sin(phase * TAU);
  return {
    rootX: 0,
    rootY: restY + breath * 0.006,
    angles: {
      b0: [0, breath * 0.01, 0],
      b1: [breath * 0.006, 0, 0],
      b2: [-breath * 0.01, breath * 0.012, 0],
      b3: [0.02 + breath * 0.01, 0, -0.06],
      b4: [-0.08, 0, 0],
      b5: [0.02 - breath * 0.01, 0, 0.06],
      b6: [-0.08, 0, 0],
      b7: ZERO,
      b8: ZERO,
      b9: ZERO,
      b10: ZERO,
    },
  };
}

function talkPose(phase: number, restY: number): Pose {
  const gesture = Math.sin(phase * TAU);
  const idle = idlePose(phase, restY);
  return {
    ...idle,
    angles: {
      ...idle.angles,
      b2: [gesture * 0.06, gesture * 0.08, 0],
      b5: [-0.25 - gesture * 0.1, 0, 0.08],
      b6: [-0.35, 0, 0],
    },
  };
}

/** Pose de un solo disparo: encogida, piernas recogidas en el aire y amortiguación al aterrizar. */
function jumpPose(phase: number, restY: number): Pose {
  const air = Math.sin(Math.PI * phase);
  const crouch = Math.max(0, 1 - phase * 6) + Math.max(0, (phase - 0.85) * 6);
  const thigh = -0.55 * air - 0.3 * crouch;
  const knee = 1.0 * air + 0.5 * crouch;
  const shoulder = 0.5 * air - 0.2 * crouch;
  return {
    rootX: 0,
    rootY: restY - 0.08 * crouch,
    angles: {
      b0: [0.08 * air, 0, 0],
      b1: [-0.04 * air, 0, 0],
      b2: [0.05 * air, 0, 0],
      b3: [shoulder, 0, -0.08],
      b4: [-0.4 * air, 0, 0],
      b5: [shoulder, 0, 0.08],
      b6: [-0.4 * air, 0, 0],
      b7: [thigh, 0, 0],
      b8: [knee, 0, 0],
      b9: [thigh, 0, 0],
      b10: [knee, 0, 0],
    },
  };
}

/** Muslos horizontales, rodillas dobladas y manos al volante: la postura dentro del coche. */
function sittingPose(restY: number): Pose {
  return {
    rootX: 0,
    rootY: restY,
    angles: {
      b0: [0, 0, 0],
      b1: [0.04, 0, 0],
      b2: [-0.04, 0, 0],
      b3: [-0.75, 0, -0.08],
      b4: [-0.55, 0, 0],
      b5: [-0.75, 0, 0.08],
      b6: [-0.55, 0, 0],
      b7: [-1.2, 0, 0],
      b8: [1.25, 0, 0],
      b9: [-1.2, 0, 0],
      b10: [1.25, 0, 0],
    },
  };
}

/** Los seis clips que espera `CharacterModel`, con el mismo nombre que los del reparto. */
export function createAdventurerClips(scene: THREE.Group): THREE.AnimationClip[] {
  const restY = scene.getObjectByName('b0')?.position.y ?? ADVENTURER_HIP_HEIGHT;
  return [
    buildClip('idle', 3.2, 17, (phase) => idlePose(phase, restY)),
    buildClip('walk', 1, 17, (phase) => locomotionPose(phase, restY, false)),
    buildClip('run', 0.62, 17, (phase) => locomotionPose(phase, restY, true)),
    buildClip('jump', 0.58, 15, (phase) => jumpPose(phase, restY)),
    buildClip('sit', 1, 2, () => sittingPose(restY)),
    buildClip('talk', 2.4, 17, (phase) => talkPose(phase, restY)),
  ];
}

/** Carga el GLB del protagonista y prepara sus clips; la caché vive en `character-model.ts`. */
export async function loadAdventurerAssets(): Promise<AdventurerAssets> {
  const gltf = await new GLTFLoader().loadAsync(adventurerUrl);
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
