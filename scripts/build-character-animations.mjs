#!/usr/bin/env node
/**
 * Convierte las animaciones Mixamo en FBX del repositorio en un GLB ligero que encaja con el
 * esqueleto del personaje (`src/assets/personajes/niño rizado.glb`).
 *
 * ## Por qué no se cargan los FBX
 *
 * Cada FBX pesa entre 4,5 y 5,5 MB (37 MB los siete) porque lleva dentro la malla y las texturas,
 * que aquí sobran: el esqueleto y la malla ya están en el GLB. Este script se queda solo con las
 * curvas de animación, las **retargetea** sobre la pose de reposo del GLB y las guarda en un GLB
 * de unos cientos de KB con los 65 huesos y nada más.
 *
 * ## Retargeteo
 *
 * Los dos esqueletos son de Mixamo (`mixamorig:Hips`, `mixamorig:Spine`…), pero **no comparten
 * pose de reposo**: el FBX viene en T, con la cadera girada y en centímetros. Copiar rotaciones
 * locales tal cual dejaría al personaje doblado. Para cada hueso y fotograma se calcula cuánto se
 * aparta el FBX de su propio reposo y se aplica ese desplazamiento sobre el reposo del GLB:
 *
 *     mundo(b, t) = [ mundoFBX(b, t) · mundoReposoFBX(b)⁻¹ ] · mundoReposoGLB(b)
 *
 * y luego se pasa a transformaciones locales recorriendo la jerarquía. Con el clip `T-Pose` la
 * desviación respecto al reposo del GLB sale 0,0000, que es lo que comprueba
 * `tests/character-anim.mjs`: si la conversión de espacios estuviera mal, no daría cero.
 *
 * Uso:  node scripts/build-character-animations.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = join(root, 'src/assets/personajes');
const targetDir = join(sourceDir, 'optimized');

// --- three dentro de Node -------------------------------------------------------------------
// FBXLoader toca el DOM para las texturas embebidas, que aquí se descartan.
const fakeNode = () => ({
  width: 1,
  height: 1,
  addEventListener() {},
  removeEventListener() {},
  style: {},
  getContext: () => null,
  src: '',
});
globalThis.window ??= globalThis;
globalThis.self ??= globalThis;
globalThis.ProgressEvent ??= class ProgressEvent {};
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
globalThis.document ??= { createElementNS: () => fakeNode(), createElement: () => fakeNode() };
globalThis.Image ??= class {
  constructor() {
    Object.assign(this, fakeNode());
  }
};

const bundle = await build({
  stdin: {
    contents: `export * as THREE from 'three';
      export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
      export { FBXLoader } from 'three/addons/loaders/FBXLoader.js';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const modules = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);
const THREE = modules.THREE;
const { FBXLoader } = modules;
const { GLTFLoader } = modules;

/** Nombre de hueso sin el prefijo de Mixamo, que es lo que comparten los dos formatos. */
const shortName = (name) => name.replace(/^mixamorig:?/, '');
/** Nombre limpio para el GLB exportado: sin el prefijo de Mixamo ni separadores. */
const exportName = (name) => shortName(name).replace(/[^A-Za-z0-9_]/g, '');

/** Animaciones de origen, nombre final y fotogramas por segundo del muestreo. */
const CLIPS = [
  { file: 'Breathing Idle.fbx', name: 'idle', fps: 24 },
  { file: 'Walking.fbx', name: 'walk', fps: 24 },
  { file: 'Running.fbx', name: 'run', fps: 24 },
  { file: 'Jump.fbx', name: 'jump', fps: 24 },
  { file: 'Sitting.fbx', name: 'sit', fps: 20 },
  { file: 'Talking.fbx', name: 'talk', fps: 20 },
];

const loader = new FBXLoader();

// --- Esqueleto del personaje ----------------------------------------------------------------
const characterPath = join(sourceDir, 'niño rizado.glb');
const character = await new Promise((resolve, reject) => {
  const data = readFileSync(characterPath);
  new GLTFLoader().parse(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    '',
    resolve,
    reject,
  );
});
character.scene.updateMatrixWorld(true);

/** Huesos en orden de recorrido: los padres siempre van antes que sus hijos. */
const bones = [];
const collect = (node) => {
  if (node.isBone) bones.push(node);
  for (const child of node.children) collect(child);
};
character.scene.children.forEach(collect);
const parentOf = new Map(bones.map((bone) => [bone, bone.parent?.isBone ? bone.parent : null]));
const restCharacter = new Map(bones.map((bone) => [bone, bone.matrixWorld.clone()]));
const restLocal = new Map(bones.map((bone) => [bone, bone.matrix.clone()]));

/** Ángulo máximo (radianes) que se aparta cada hueso de su reposo en todo el clip. */
function deviations(samples) {
  const worst = new Map();
  const q = new THREE.Quaternion();
  const rest = new THREE.Quaternion();
  for (const bone of bones) {
    restLocal.get(bone).decompose(new THREE.Vector3(), rest, new THREE.Vector3());
    let max = 0;
    for (const sample of samples) {
      sample.get(bone).decompose(new THREE.Vector3(), q, new THREE.Vector3());
      max = Math.max(max, 2 * Math.acos(Math.min(1, Math.abs(q.dot(rest)))));
    }
    worst.set(bone.name, max);
  }
  return worst;
}

/**
 * Muestrea un FBX ya cargado y devuelve, por hueso y fotograma, la matriz **local** que debe
 * tener ese hueso en el personaje.
 *
 * ## Por qué con deltas locales
 *
 * El camino anterior convertía a mundo, aplicaba el desplazamiento y volvía a local. Con dos
 * jerarquías de `Armature` distintas (el GLB trae escala 0,01 y una rotación a Y-arriba; los
 * FBX, centímetros) eso mezcla espacios con escalas diferentes y el personaje se desarma. Un
 * esqueleto Mixamo, en cambio, tiene **la misma jerarquía de huesos** en el FBX y en el GLB, así
 * que la conversión correcta es por hueso y en local:
 *
 *     localGLB(t) = localGLB_reposo · (localFBX_reposo⁻¹ · localFBX(t))
 *
 * que solo depende de rotaciones y traslaciones locales, nunca de la escala de los padres.
 */
function sampleClip(source, duration, fps) {
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const mixer = new THREE.AnimationMixer(source.object);
  const action = mixer.clipAction(source.object.animations[0]);
  action.play();

  const restSourceLocal = new Map(
    [...source.bonesByName].map(([name, bone]) => [name, bone.matrix.clone()]),
  );
  const inverseRestSource = new THREE.Matrix4();
  const inverseRestCharacter = new THREE.Matrix4();
  const delta = new THREE.Matrix4();
  const samples = [];
  for (let frame = 0; frame < frames; frame += 1) {
    mixer.setTime((frame / (frames - 1)) * duration);
    source.object.updateMatrixWorld(true);
    const local = new Map();
    for (const bone of bones) {
      const name = shortName(bone.name);
      const sourceBone = source.bonesByName.get(name);
      if (!sourceBone || !restSourceLocal.has(name)) {
        // Hueso que no existe en el origen: se queda en reposo.
        local.set(bone, restLocal.get(bone));
        continue;
      }
      // Desplazamiento del hueso respecto a su reposo, en el espacio local del propio hueso.
      inverseRestSource.copy(restSourceLocal.get(name)).invert();
      delta.multiplyMatrices(inverseRestSource, sourceBone.matrix);
      // La raíz (la cadera) no lleva traslación: su recorrido viene en centímetros del FBX y en
      // el juego la altura la fija el propio objeto. Se conserva solo el giro.
      if (!parentOf.get(bone)) delta.setPosition(0, 0, 0);
      inverseRestCharacter.copy(restLocal.get(bone)).invert();
      local.set(
        bone,
        new THREE.Matrix4()
          .copy(restLocal.get(bone))
          .multiply(delta)
          .multiply(inverseRestCharacter)
          .multiply(restLocal.get(bone)),
      );
    }
    samples.push(local);
  }
  mixer.uncacheRoot(source.object);
  return samples;
}

// --- Escritura del GLB ----------------------------------------------------------------------
// Se escribe a mano en vez de usar GLTFExporter: así el orden de nodos es el del esqueleto y no
// se cuela ningún nodo auxiliar (cámara, luces, esqueleto virtual) que luego habría que limpiar.
const buffer = [];
let bufferLength = 0;
function appendArray(array) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  // Los accessor de glTF exigen que cada bloque empiece en múltiplo de 4.
  while (bufferLength % 4 !== 0) {
    buffer.push(Buffer.alloc(1));
    bufferLength += 1;
  }
  const view = { buffer: 0, byteOffset: bufferLength, byteLength: bytes.length };
  buffer.push(bytes);
  bufferLength += bytes.length;
  return view;
}

const bufferViews = [];
const accessors = [];
function accessor(array, type, minMax = false) {
  const component = { Float32Array: 5126, Uint16Array: 5123, Uint32Array: 5125 }[
    array.constructor.name
  ];
  if (!component) throw new Error(`Tipo no soportado: ${array.constructor.name}`);
  const components = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
  const view = appendArray(array);
  bufferViews.push(view);
  const entry = {
    bufferView: bufferViews.length - 1,
    componentType: component,
    count: array.length / components,
    type,
  };
  if (minMax) {
    entry.min = [];
    entry.max = [];
    for (let index = 0; index < components; index += 1) {
      let low = Infinity;
      let high = -Infinity;
      for (let value = index; value < array.length; value += components) {
        low = Math.min(low, array[value]);
        high = Math.max(high, array[value]);
      }
      entry.min.push(low);
      entry.max.push(high);
    }
  }
  accessors.push(entry);
  return accessors.length - 1;
}

const nodes = bones.map((bone) => ({ name: exportName(bone.name) }));
const children = bones.map(() => []);
bones.forEach((bone, index) => {
  const parent = parentOf.get(bone);
  if (parent) children[bones.indexOf(parent)].push(index);
});
children.forEach((list, index) => {
  if (list.length) nodes[index].children = list;
});

const animations = [];
for (const spec of CLIPS) {
  const data = readFileSync(join(sourceDir, spec.file));
  const object = loader.parse(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    '',
  );
  object.updateMatrixWorld(true);
  const source = {
    object,
    bonesByName: new Map(),
    restWorld: new Map(),
  };
  object.traverse((node) => {
    if (node.isBone) source.bonesByName.set(shortName(node.name), node);
  });
  for (const [name, bone] of source.bonesByName) {
    source.restWorld.set(name, bone.matrixWorld.clone());
  }
  const duration = object.animations[0]?.duration ?? 0;
  if (!duration) continue;
  const samples = sampleClip(source, duration, spec.fps);

  const times = new Float32Array(samples.length);
  samples.forEach((_, index) => {
    times[index] = (index / (samples.length - 1)) * duration;
  });
  const timeAccessor = accessor(times, 'SCALAR', true);

  const samplers = [];
  const channels = [];
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  bones.forEach((bone, index) => {
    const translations = new Float32Array(samples.length * 3);
    const rotations = new Float32Array(samples.length * 4);
    const scales = new Float32Array(samples.length * 3);
    samples.forEach((sample, frame) => {
      sample.get(bone).decompose(position, quaternion, scale);
      translations.set([position.x, position.y, position.z], frame * 3);
      rotations.set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], frame * 4);
      scales.set([scale.x, scale.y, scale.z], frame * 3);
    });
    // Solo se guardan las pistas que se mueven de verdad: los 65 huesos con tres pistas cada uno
    // engordarían el archivo con curvas constantes.
    const moves = (array, components, tolerance) => {
      for (let i = components; i < array.length; i += 1) {
        if (Math.abs(array[i] - array[i % components]) > tolerance) return true;
      }
      return false;
    };
    const identityScale = scales.every((value, i) => Math.abs(value - [1, 1, 1][i % 3]) < 1e-5);
    const restPosition = restCharacter
      .get(bone)
      .decompose(new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3());
    const positionMoves = moves(translations, 3, 1e-4);
    const rotationMoves = moves(rotations, 4, 1e-4);
    void restPosition;

    const push = (path, array, type) => {
      const input = timeAccessor;
      const output = accessor(array, type);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({
        sampler: samplers.length - 1,
        target: { node: index, path },
      });
    };
    // La cadera se desplaza en los clips, pero ese desplazamiento viene en el espacio del FBX de
    // origen (centímetros y con otra jerarquía de `Armature`), y aplicarlo desarma el personaje.
    // Se queda en su sitio: el balanceo de cadera de andar y correr está en sus rotaciones, así
    // que se pierde muy poco a cambio de que el esqueleto no se salga de la malla.
    if (positionMoves && parentOf.get(bone)) push('translation', translations, 'VEC3');
    if (rotationMoves) push('rotation', rotations, 'VEC4');
    if (!identityScale) push('scale', scales, 'VEC3');
  });

  animations.push({
    name: spec.name,
    samplers,
    channels,
    extras: { duration, fps: spec.fps },
  });
  const worst = [...deviations(samples)].sort((a, b) => b[1] - a[1]).slice(0, 2);
  console.log(
    `  ${spec.name.padEnd(5)} ${duration.toFixed(2)} s · ${samples.length} fotogramas · ` +
      `${channels.length} canales · hueso que más se mueve: ` +
      worst
        .map(([name, angle]) => `${shortName(name)} ${((angle * 180) / Math.PI).toFixed(0)}°`)
        .join(', '),
  );
  mixerCleanup();
}
function mixerCleanup() {
  // Nada que liberar: cada FBX se descarta al terminar su clip (los siguientes se leen aparte).
}

const bin = Buffer.concat(buffer);
const gltf = {
  asset: { version: '2.0', generator: 'El-torete · scripts/build-character-animations.mjs' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes,
  accessors,
  bufferViews,
  buffers: [{ byteLength: bin.length }],
  animations,
};

// GLB: cabecera de 12 bytes + bloque JSON + bloque BIN, ambos alineados a 4.
const jsonText = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPadding = (4 - (jsonText.length % 4)) % 4;
const jsonChunk = Buffer.concat([jsonText, Buffer.alloc(jsonPadding, 0x20)]);
const binPadding = (4 - (bin.length % 4)) % 4;
const binChunk = Buffer.concat([bin, Buffer.alloc(binPadding, 0)]);
const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonChunk.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binChunk.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

mkdirSync(targetDir, { recursive: true });
const output = join(targetDir, 'animations.glb');
writeFileSync(output, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]));
console.log(
  `Animaciones retargeteadas: ${animations.length} clips, ${(total / 1024).toFixed(0)} KB → ` +
    output.replace(root + '/', ''),
);
