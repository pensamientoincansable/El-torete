/**
 * Carga e instanciado del modelo jugable femenino (`madrileña`), procedente de
 * `src/assets/personajes/female/Meshy_AI_T_Pose_Explorer_20261216_animated_mixamo_60fps_All_animation.fbx`
 * y preprocesado por `scripts/build-madrilena-player.mjs` (64.476 triángulos, esqueleto Mixamo
 * de 28 huesos y 5 clips embebidos con texturas PBR y compresión Meshopt).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import madrilenaUrl from '../assets/personajes/optimized/madrilena.glb?url';
import {
  buildWorldPoseClip,
  createAdventurerModel,
  disposeAdventurerAssets,
  DRIVING_SIT_POSE,
  type AdventurerAssets,
  type WorldRigPose,
} from './adventurer-model';
import type { CharacterClip, CharacterModel } from './character-model';

/** Altura total del GLB de la madrileña en metros (pies en `y = 0`). */
export const MADRILENA_HEIGHT = 1.7599999985239165;
/** Altura a la que se escala la madrileña dentro del juego (en metros). */
export const MADRILENA_GAME_HEIGHT = 1.68;
/** Altura del hueso `Hips` en la pose de reposo del GLB (metros). */
export const MADRILENA_HIP_HEIGHT = 1.003749966621399;
/** Desplazamiento vertical para apoyar las suelas sobre `y = 0`. */
export const MADRILENA_GROUND_OFFSET = 0;

export type MadrilenaAssets = AdventurerAssets;

const CROUCH: WorldRigPose = {
  hipsY: -0.3,
  bones: {
    Hips: [0.18, 0, 0],
    Spine: [0.22, 0, 0],
    Spine1: [0.22, 0, 0],
    Spine2: [0.18, 0, 0],
    Neck: [0.05, 0, 0],
    Head: [-0.04, 0, 0],
    LeftUpLeg: [-0.88, 0.12, 0],
    RightUpLeg: [-0.88, -0.12, 0],
    LeftLeg: [0.82, 0.06, 0],
    RightLeg: [0.82, -0.06, 0],
    LeftFoot: [0.04, 0.06, 0],
    RightFoot: [0.04, -0.06, 0],
    LeftShoulder: [0, 0, -0.12],
    RightShoulder: [0, 0, 0.12],
    LeftArm: [0, -0.82, -1.1],
    RightArm: [0, 0.82, 1.1],
    LeftForeArm: [0, -1.72, -0.18],
    RightForeArm: [0, 1.72, 0.18],
  },
};

const PUNCH_RELAX: WorldRigPose = {
  hipsY: -0.01,
  bones: {
    Hips: [0.04, 0, 0],
    Spine: [0.05, 0, 0],
    Spine1: [0.04, 0, 0],
    LeftUpLeg: [-0.1, 0.08, 0],
    RightUpLeg: [0.08, -0.08, 0],
    LeftLeg: [0.16, 0.04, 0],
    RightLeg: [0.12, -0.04, 0],
    LeftArm: [0, -0.35, -1.2],
    RightArm: [0, 0.35, 1.2],
    LeftForeArm: [0, -0.75, -0.8],
    RightForeArm: [0, 0.75, 0.8],
  },
};

const PUNCH_WINDUP: WorldRigPose = {
  hipsY: -0.01,
  bones: {
    Hips: [0.08, -0.25, 0],
    Spine: [0.1, -0.32, 0],
    Spine1: [0.08, -0.38, 0],
    Spine2: [0.06, -0.4, 0],
    Head: [0, 0, 0],
    LeftUpLeg: [-0.24, 0.14, 0],
    RightUpLeg: [0.2, -0.14, 0],
    LeftLeg: [0.3, 0.08, 0],
    RightLeg: [0.22, -0.08, 0],
    LeftArm: [0, -1.1, -0.85],
    LeftForeArm: [0, -1.85, 0.42],
    RightArm: [0, -0.15, 0.92],
    RightForeArm: [0, 1.95, -0.32],
  },
};

const PUNCH_STRIKE: WorldRigPose = {
  hipsY: -0.02,
  hipsZ: 0.08,
  bones: {
    Hips: [0.14, 0.22, 0],
    Spine: [0.16, 0.34, 0],
    Spine1: [0.14, 0.44, 0],
    Spine2: [0.12, 0.5, 0],
    Head: [0.02, 0.02, 0],
    LeftUpLeg: [-0.32, 0.1, 0],
    RightUpLeg: [0.26, -0.08, 0],
    LeftLeg: [0.36, 0.06, 0],
    RightLeg: [0.14, -0.04, 0],
    LeftArm: [0, -0.75, -0.95],
    LeftForeArm: [0, -1.85, 0.45],
    RightArm: [0, 1.5, 0.04],
    RightForeArm: [0, 1.55, 0.02],
  },
};

type RequiredClip = 'idle' | 'walk' | 'run' | 'jump' | 'talk';

function stripRootMotion(clip: THREE.AnimationClip, name: CharacterClip): THREE.AnimationClip {
  const clone = clip.clone();
  clone.name = name;
  clone.tracks = clone.tracks.map((track) => {
    if (track.name !== 'Hips.position') return track;
    const values = Float32Array.from(track.values);
    const x0 = values[0];
    const z0 = values[2];
    for (let i = 0; i < values.length; i += 3) {
      values[i] = x0;
      values[i + 2] = z0;
    }
    return new THREE.VectorKeyframeTrack(track.name, Float32Array.from(track.times), values);
  });
  return clone;
}

/** Clips que consume `CharacterModel`, combinando los 5 del GLB con tres poses procedurales. */
export function createMadrilenaClips(
  scene: THREE.Group,
  animations: THREE.AnimationClip[],
): THREE.AnimationClip[] {
  const byName = new Map(animations.map((clip) => [clip.name, clip]));
  const pick = (name: RequiredClip): THREE.AnimationClip => {
    const clip = byName.get(name);
    if (!clip) throw new Error(`Falta el clip "${name}" en madrilena.glb`);
    return stripRootMotion(clip, name);
  };
  return [
    pick('idle'),
    pick('walk'),
    pick('run'),
    pick('jump'),
    pick('talk'),
    buildWorldPoseClip('crouch', 1, [0, 1], [CROUCH, CROUCH], scene),
    buildWorldPoseClip('sit', 1, [0, 1], [DRIVING_SIT_POSE, DRIVING_SIT_POSE], scene),
    buildWorldPoseClip(
      'punch',
      0.34,
      [0, 0.09, 0.2, 0.34],
      [PUNCH_RELAX, PUNCH_WINDUP, PUNCH_STRIKE, PUNCH_RELAX],
      scene,
    ),
  ];
}

/** Carga una vez el GLB de la madrileña (malla, texturas PBR, esqueleto y animaciones). */
export async function loadMadrilenaAssets(): Promise<MadrilenaAssets> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(madrilenaUrl);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const clips = createMadrilenaClips(scene, gltf.animations);
  return {
    scene,
    clips,
    height: MADRILENA_HEIGHT,
    groundOffset: MADRILENA_GROUND_OFFSET,
  };
}

/** Crea una instancia con esqueleto propio; geometría y texturas se comparten desde el caché. */
export function createMadrilenaModel(assets: MadrilenaAssets, height: number): CharacterModel {
  // El salto del GLB dura 0,87 s y la física del jugador 0,58 s: se acelera para cuadrarlos.
  return createAdventurerModel(assets, height, { name: 'madrilena', jumpTimeScale: 1.5 });
}

/** Libera geometría, materiales base y texturas compartidas del modelo femenino. */
export function disposeMadrilenaAssets(assets: MadrilenaAssets): void {
  disposeAdventurerAssets(assets);
}
