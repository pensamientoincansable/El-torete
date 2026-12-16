#!/usr/bin/env node
/**
 * Prepara el GLB comprimido del personaje femenino jugable («madrileña») a partir de
 * `src/assets/personajes/female/Meshy_AI_T_Pose_Explorer_20261216_animated_mixamo_60fps_All_animation.fbx`.
 *
 * El FBX de origen pesa ~25 MB porque guarda la malla sin indexar (193 428 vértices para 64 476
 * triángulos), cuatro texturas 4K/2K incrustadas y ocho clips a 60 fps. Este script:
 *  - conserva los 64 476 triángulos sin simplificar, soldando únicamente vértices idénticos
 *    (posición, normal, UV y pesos de piel);
 *  - invierte V en las UV (FBX usa origen inferior; glTF, origen superior);
 *  - limpia el prefijo `mixamorig` del esqueleto de 28 huesos (27 joints con pesos);
 *  - empaqueta las tres texturas PBR (color 2048², normales 2048², metallicRoughness 1024²);
 *  - conserva los ciclos nativos `walk` (`Walking_Woman`) y `run` (`Running`) ajustados al suelo
 *    y retargetea `idle`, `jump` y `talk` desde los FBX Mixamo del repositorio;
 *  - comprime geometría y animaciones con Meshopt + cuantización (igual que `aventurero.glb`).
 *
 * Uso: npm run build:madrilena
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import * as THREE from 'three';

// --- Entorno mínimo para `FBXLoader` en Node ----------------------------------------------------
const embeddedBlobs = [];
const originalCreateObjectURL = URL.createObjectURL;
URL.createObjectURL = (blob) => {
  embeddedBlobs.push(blob);
  return `blob:madrilena-${embeddedBlobs.length - 1}`;
};
const fakeDomNode = () => {
  const node = {
    width: 1,
    height: 1,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
    setAttribute() {},
  };
  Object.defineProperty(node, 'src', { set() {}, get: () => '' });
  return node;
};
globalThis.window ??= globalThis;
globalThis.self ??= globalThis;
globalThis.ProgressEvent ??= class ProgressEvent {};
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
globalThis.document ??= { createElementNS: fakeDomNode, createElement: fakeDomNode };
globalThis.Image ??= class {
  constructor() {
    Object.assign(this, fakeDomNode());
  }
};

const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceFbx = join(
  root,
  'src/assets/personajes/female/Meshy_AI_T_Pose_Explorer_20261216_animated_mixamo_60fps_All_animation.fbx',
);
const mixamoDir = join(root, 'src/assets/personajes');
const targetDir = join(root, 'src/assets/personajes/optimized');
const output = join(targetDir, 'madrilena.glb');
const statsPath = join(targetDir, 'madrilena-stats.json');

const LEVEL = 'high';
const QUANTIZE_POSITION = 16;
const QUANTIZE_NORMAL = 10;
const QUANTIZE_TEXCOORD = 12;
const QUANTIZE_WEIGHT = 8;

const cleanName = (name) => name.replace(/^mixamorig:?/, '');

function parseFbx(path) {
  const data = readFileSync(path);
  return new FBXLoader().parse(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    '',
  );
}

/** Calcula la cota inferior real de la malla deformada en la pose actual (muestreo rápido). */
function sampleMinY(sceneRoot, mesh, step = 12) {
  sceneRoot.updateMatrixWorld(true);
  mesh.skeleton.update();
  const pos = mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  let minY = Infinity;
  for (let i = 0; i < pos.count; i += step) {
    v.fromBufferAttribute(pos, i);
    mesh.applyBoneTransform(i, v);
    v.applyMatrix4(mesh.matrixWorld);
    if (v.y < minY) minY = v.y;
  }
  return minY;
}

/** Mantiene continuidad de signo en una pista de cuaterniones para interpolar por el arco corto. */
function enforceShortestPath(rotations, frameCount) {
  for (let f = 1; f < frameCount; f += 1) {
    const prev = (f - 1) * 4;
    const curr = f * 4;
    const dot =
      rotations[prev] * rotations[curr] +
      rotations[prev + 1] * rotations[curr + 1] +
      rotations[prev + 2] * rotations[curr + 2] +
      rotations[prev + 3] * rotations[curr + 3];
    if (dot < 0) {
      rotations[curr] = -rotations[curr];
      rotations[curr + 1] = -rotations[curr + 1];
      rotations[curr + 2] = -rotations[curr + 2];
      rotations[curr + 3] = -rotations[curr + 3];
    }
  }
}

// --- 1. Cargar el FBX principal y extraer las texturas embebidas --------------------------------
embeddedBlobs.length = 0;
const sourceBytes = statSync(sourceFbx).size;
const femaleRoot = parseFbx(sourceFbx);
const rawTextures = [...embeddedBlobs];
URL.createObjectURL = originalCreateObjectURL;

if (rawTextures.length < 4) {
  throw new Error(
    `Se esperaban 4 texturas embebidas en el FBX, se encontraron ${rawTextures.length}`,
  );
}

femaleRoot.updateMatrixWorld(true);
let mesh = null;
const bones = [];
const collectBones = (node) => {
  if (node.isBone) bones.push(node);
  for (const child of node.children) collectBones(child);
};
femaleRoot.traverse((node) => {
  if (node.isSkinnedMesh && !mesh) mesh = node;
});
femaleRoot.children.forEach(collectBones);
if (!mesh) throw new Error('El FBX femenino no contiene una malla con esqueleto');

const restLocalPos = new Map(bones.map((b) => [cleanName(b.name), b.position.clone()]));
const restLocalQuat = new Map(bones.map((b) => [cleanName(b.name), b.quaternion.clone()]));
const restWorldQuat = new Map(
  bones.map((b) => [cleanName(b.name), b.getWorldQuaternion(new THREE.Quaternion())]),
);
const restWorldPos = new Map(
  bones.map((b) => [cleanName(b.name), b.getWorldPosition(new THREE.Vector3())]),
);
const boneByName = new Map(bones.map((b) => [cleanName(b.name), b]));
const hipsRest = restLocalPos.get('Hips');
if (!hipsRest) throw new Error('Falta el hueso mixamorigHips en el FBX femenino');

// --- 2. Optimizar texturas PBR con ImageMagick --------------------------------------------------
const workDir = mkdtempSync(join(tmpdir(), 'madrilena-tex-'));
let baseColorBytes;
let normalBytes;
let mrBytes;
try {
  const [baseBlob, normalBlob, roughBlob, metalBlob] = rawTextures;
  const baseIn = join(workDir, 'base.jpg');
  const normalIn = join(workDir, 'normal.png');
  const roughIn = join(workDir, 'rough.png');
  const metalIn = join(workDir, 'metal.png');
  writeFileSync(baseIn, Buffer.from(await baseBlob.arrayBuffer()));
  writeFileSync(normalIn, Buffer.from(await normalBlob.arrayBuffer()));
  writeFileSync(roughIn, Buffer.from(await roughBlob.arrayBuffer()));
  writeFileSync(metalIn, Buffer.from(await metalBlob.arrayBuffer()));

  const baseOut = join(workDir, 'base_2048.jpg');
  const normalOut = join(workDir, 'normal_2048.jpg');
  const roughResized = join(workDir, 'rough_1024.png');
  const metalResized = join(workDir, 'metal_1024.png');
  const white1024 = join(workDir, 'white_1024.png');
  const mrOut = join(workDir, 'mr_1024.png');

  execFileSync('convert', [baseIn, '-resize', '2048x2048!', '-quality', '88', '-strip', baseOut]);
  execFileSync('convert', [
    normalIn,
    '-resize',
    '2048x2048!',
    '-sampling-factor',
    '4:4:4',
    '-quality',
    '90',
    '-strip',
    normalOut,
  ]);
  execFileSync('convert', [
    roughIn,
    '-resize',
    '1024x1024!',
    '-colorspace',
    'Gray',
    '-type',
    'Grayscale',
    '-strip',
    roughResized,
  ]);
  execFileSync('convert', [
    metalIn,
    '-resize',
    '1024x1024!',
    '-colorspace',
    'Gray',
    '-type',
    'Grayscale',
    '-strip',
    metalResized,
  ]);
  execFileSync('convert', ['-size', '1024x1024', 'xc:white', '-depth', '8', white1024]);
  // glTF 2.0: R libre (255), G = roughness, B = metallic.
  execFileSync('convert', [
    white1024,
    roughResized,
    metalResized,
    '-set',
    'colorspace',
    'sRGB',
    '-combine',
    '-depth',
    '8',
    '-strip',
    `PNG24:${mrOut}`,
  ]);

  baseColorBytes = new Uint8Array(readFileSync(baseOut));
  normalBytes = new Uint8Array(readFileSync(normalOut));
  mrBytes = new Uint8Array(readFileSync(mrOut));
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

// --- 3. Indexar la malla sin pérdida de topología -----------------------------------------------
const posAttr = mesh.geometry.getAttribute('position');
const normAttr = mesh.geometry.getAttribute('normal');
const uvAttr = mesh.geometry.getAttribute('uv');
const skinIdxAttr = mesh.geometry.getAttribute('skinIndex');
const skinWgtAttr = mesh.geometry.getAttribute('skinWeight');
const rawVertexCount = posAttr.count;
const triangleCount = rawVertexCount / 3;

const vertexMap = new Map();
const outPos = [];
const outNorm = [];
const outUv = [];
const outJoints = [];
const outWeights = [];
const outIndices = new Uint32Array(rawVertexCount);

let minY = Infinity;
let maxY = -Infinity;
for (let i = 0; i < rawVertexCount; i += 1) {
  const px = posAttr.getX(i);
  const py = posAttr.getY(i);
  const pz = posAttr.getZ(i);
  if (py < minY) minY = py;
  if (py > maxY) maxY = py;

  let nx = normAttr.getX(i);
  let ny = normAttr.getY(i);
  let nz = normAttr.getZ(i);
  const nLen = Math.hypot(nx, ny, nz) || 1;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  const u = uvAttr.getX(i);
  // FBX tiene origen V abajo (`flipY = true`); glTF tiene origen V arriba (`flipY = false`).
  const v = 1 - uvAttr.getY(i);

  const j0 = skinIdxAttr.getX(i);
  const j1 = skinIdxAttr.getY(i);
  const j2 = skinIdxAttr.getZ(i);
  const j3 = skinIdxAttr.getW(i);

  let w0 = Math.max(0, skinWgtAttr.getX(i));
  let w1 = Math.max(0, skinWgtAttr.getY(i));
  let w2 = Math.max(0, skinWgtAttr.getZ(i));
  let w3 = Math.max(0, skinWgtAttr.getW(i));
  const wSum = w0 + w1 + w2 + w3 || 1;
  w0 /= wSum;
  w1 /= wSum;
  w2 /= wSum;
  w3 /= wSum;

  const key = [
    px.toFixed(6),
    py.toFixed(6),
    pz.toFixed(6),
    nx.toFixed(4),
    ny.toFixed(4),
    nz.toFixed(4),
    u.toFixed(5),
    v.toFixed(5),
    j0,
    j1,
    j2,
    j3,
    w0.toFixed(4),
    w1.toFixed(4),
    w2.toFixed(4),
    w3.toFixed(4),
  ].join(',');

  let idx = vertexMap.get(key);
  if (idx === undefined) {
    idx = outPos.length / 3;
    vertexMap.set(key, idx);
    outPos.push(px, py, pz);
    outNorm.push(nx, ny, nz);
    outUv.push(u, v);
    outJoints.push(j0, j1, j2, j3);
    outWeights.push(w0, w1, w2, w3);
  }
  outIndices[i] = idx;
}
const uniqueVertexCount = outPos.length / 3;
const modelHeight = maxY - minY;
const groundOffset = -minY;

// --- 4. Muestrear clips nativos y retargetear los que faltan desde Mixamo -----------------------
function restoreRestPose() {
  for (const bone of bones) {
    const name = cleanName(bone.name);
    bone.position.copy(restLocalPos.get(name));
    bone.quaternion.copy(restLocalQuat.get(name));
    bone.scale.set(1, 1, 1);
  }
  femaleRoot.updateMatrixWorld(true);
}

/** Muestrea un clip nativo del propio FBX femenino y lo apoya exactamente sobre y = 0. */
function sampleNativeClip(sourceName, targetName, fps, maxDuration = Infinity) {
  restoreRestPose();
  const clip = femaleRoot.animations.find((c) => c.name === sourceName);
  if (!clip) throw new Error(`Falta el clip nativo «${sourceName}» en el FBX femenino`);
  const duration = Math.min(clip.duration, maxDuration);
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const times = new Float32Array(frames);
  const hipsPositions = new Float32Array(frames * 3);
  const rotations = new Map(bones.map((b) => [cleanName(b.name), new Float32Array(frames * 4)]));

  const mixer = new THREE.AnimationMixer(femaleRoot);
  mixer.clipAction(clip).play();

  let lowestFootY = Infinity;
  const frameMinYs = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    const t = (f / (frames - 1)) * duration;
    times[f] = t;
    mixer.setTime(t);
    femaleRoot.updateMatrixWorld(true);
    const minFrameY = sampleMinY(femaleRoot, mesh, 16);
    frameMinYs[f] = minFrameY;
    if (minFrameY < lowestFootY) lowestFootY = minFrameY;

    const hips = boneByName.get('Hips');
    // Centra X/Z alrededor de 0 para evitar deriva lateral y conserva el balanceo vertical.
    hipsPositions[f * 3] = hips.position.x - hipsRest.x;
    hipsPositions[f * 3 + 1] = hips.position.y;
    hipsPositions[f * 3 + 2] = hips.position.z - hipsRest.z;
    for (const bone of bones) {
      const name = cleanName(bone.name);
      const q = bone.quaternion;
      rotations.get(name).set([q.x, q.y, q.z, q.w], f * 4);
    }
  }
  mixer.uncacheRoot(femaleRoot);
  restoreRestPose();

  // Ajusta la altura global del ciclo para que la pisada más baja toque y = 0 sin flotar.
  if (Number.isFinite(lowestFootY)) {
    for (let f = 0; f < frames; f += 1) {
      hipsPositions[f * 3 + 1] -= lowestFootY;
    }
  }
  for (const arr of rotations.values()) enforceShortestPath(arr, frames);
  return { name: targetName, times, hipsPositions, rotations };
}

/**
 * Retargetea un FBX Mixamo (en T) al esqueleto femenino mediante deltas de rotación en mundo:
 *   qWorldTarget(b, t) = [ qWorldSrc(b, t) · qWorldSrcRest(b)⁻¹ ] · qWorldTargetRest(b)
 * Es totalmente independiente de la escala y de las diferencias de longitud de los huesos.
 */
function retargetMixamoClip(
  fbxFile,
  targetName,
  fps,
  { keepHipsDip = false, groundAlign = true, loopBlend = 0 } = {},
) {
  const srcRoot = parseFbx(join(mixamoDir, fbxFile));
  srcRoot.updateMatrixWorld(true);
  const srcBones = new Map();
  const srcRestWorldQuat = new Map();
  srcRoot.traverse((node) => {
    if (!node.isBone) return;
    const name = cleanName(node.name);
    srcBones.set(name, node);
    srcRestWorldQuat.set(name, node.getWorldQuaternion(new THREE.Quaternion()));
  });
  const srcHips = srcBones.get('Hips');
  const srcHipsRestY = srcHips.getWorldPosition(new THREE.Vector3()).y;
  const srcScale = srcHipsRestY > 1e-4 ? restWorldPos.get('Hips').y / srcHipsRestY : 0.01;

  const clip = srcRoot.animations[0];
  if (!clip) throw new Error(`El FBX «${fbxFile}» no contiene animaciones`);
  const duration = clip.duration;
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const times = new Float32Array(frames);
  const hipsPositions = new Float32Array(frames * 3);
  const rotations = new Map(bones.map((b) => [cleanName(b.name), new Float32Array(frames * 4)]));

  const mixer = new THREE.AnimationMixer(srcRoot);
  mixer.clipAction(clip).play();

  const invSrcRest = new THREE.Quaternion();
  const deltaWorld = new THREE.Quaternion();
  const targetWorld = new THREE.Quaternion();
  const invParentWorld = new THREE.Quaternion();
  const targetLocal = new THREE.Quaternion();
  const srcWorld = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();

  for (let f = 0; f < frames; f += 1) {
    const t = (f / (frames - 1)) * duration;
    times[f] = t;
    mixer.setTime(t);
    srcRoot.updateMatrixWorld(true);

    const computedWorld = new Map();
    for (const bone of bones) {
      const name = cleanName(bone.name);
      const parentName = bone.parent?.isBone ? cleanName(bone.parent.name) : null;
      const srcBone = srcBones.get(name);
      if (srcBone) {
        srcBone.getWorldQuaternion(srcWorld);
        invSrcRest.copy(srcRestWorldQuat.get(name)).invert();
        deltaWorld.multiplyQuaternions(srcWorld, invSrcRest);
        targetWorld.multiplyQuaternions(deltaWorld, restWorldQuat.get(name));
      } else if (parentName && computedWorld.has(parentName)) {
        targetWorld.multiplyQuaternions(computedWorld.get(parentName), restLocalQuat.get(name));
      } else {
        targetWorld.copy(restWorldQuat.get(name));
      }
      computedWorld.set(name, targetWorld.clone());
      if (parentName && computedWorld.has(parentName)) {
        invParentWorld.copy(computedWorld.get(parentName)).invert();
        targetLocal.multiplyQuaternions(invParentWorld, targetWorld);
      } else {
        targetLocal.copy(targetWorld);
      }
      targetLocal.normalize();
      rotations.get(name).set([targetLocal.x, targetLocal.y, targetLocal.z, targetLocal.w], f * 4);
    }

    srcHips.getWorldPosition(tmpPos);
    const dy = (tmpPos.y - srcHipsRestY) * srcScale;
    // En el salto la altura de vuelo la aplica `PlayerEntity.updateJump`; aquí solo conservamos
    // la flexión hacia abajo para no duplicar la altura del salto.
    const clampedDy = keepHipsDip ? Math.min(0.04, Math.max(-0.22, dy)) : 0;
    hipsPositions[f * 3] = hipsRest.x;
    hipsPositions[f * 3 + 1] = hipsRest.y + clampedDy;
    hipsPositions[f * 3 + 2] = hipsRest.z;
  }
  mixer.uncacheRoot(srcRoot);

  // Mezcla suave del cierre del bucle cuando se pide.
  if (loopBlend > 0) {
    const blendFrames = Math.min(loopBlend, Math.floor(frames / 4));
    const q0 = new THREE.Quaternion();
    const q1 = new THREE.Quaternion();
    for (const arr of rotations.values()) {
      q0.set(arr[0], arr[1], arr[2], arr[3]);
      for (let k = 0; k < blendFrames; k += 1) {
        const f = frames - blendFrames + k;
        const alpha = (k + 1) / blendFrames;
        q1.set(arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]);
        q1.slerp(q0, alpha).normalize();
        arr.set([q1.x, q1.y, q1.z, q1.w], f * 4);
      }
    }
  }

  for (const arr of rotations.values()) enforceShortestPath(arr, frames);

  if (groundAlign) {
    restoreRestPose();
    let lowest = Infinity;
    const hips = boneByName.get('Hips');
    for (let f = 0; f < frames; f += Math.max(1, Math.floor(frames / 16))) {
      hips.position.set(hipsPositions[f * 3], hipsPositions[f * 3 + 1], hipsPositions[f * 3 + 2]);
      for (const bone of bones) {
        const arr = rotations.get(cleanName(bone.name));
        bone.quaternion.set(arr[f * 4], arr[f * 4 + 1], arr[f * 4 + 2], arr[f * 4 + 3]);
      }
      lowest = Math.min(lowest, sampleMinY(femaleRoot, mesh, 24));
    }
    restoreRestPose();
    if (Number.isFinite(lowest)) {
      for (let f = 0; f < frames; f += 1) {
        hipsPositions[f * 3 + 1] -= lowest;
      }
    }
  }

  return { name: targetName, times, hipsPositions, rotations };
}

const builtClips = [
  retargetMixamoClip('Breathing Idle.fbx', 'idle', 15, { loopBlend: 6 }),
  sampleNativeClip('Walking_Woman', 'walk', 30),
  sampleNativeClip('Running', 'run', 30),
  retargetMixamoClip('Jump.fbx', 'jump', 30, { keepHipsDip: true, groundAlign: true }),
  retargetMixamoClip('Talking.fbx', 'talk', 15, { loopBlend: 6 }),
];

// --- 5. Construir el documento glTF 2.0 y comprimir con Meshopt ---------------------------------
const doc = new Document();
const buffer = doc.createBuffer('main');
const scene = doc.createScene('Scene');

const baseColorTex = doc
  .createTexture('baseColor')
  .setImage(baseColorBytes)
  .setMimeType('image/jpeg');
const normalTex = doc.createTexture('normal').setImage(normalBytes).setMimeType('image/jpeg');
const mrTex = doc.createTexture('metallicRoughness').setImage(mrBytes).setMimeType('image/png');

const material = doc
  .createMaterial('madrilena')
  .setBaseColorTexture(baseColorTex)
  .setNormalTexture(normalTex)
  .setMetallicRoughnessTexture(mrTex)
  .setMetallicFactor(1)
  .setRoughnessFactor(1)
  .setDoubleSided(true);

const primitive = doc
  .createPrimitive()
  .setMaterial(material)
  .setIndices(
    doc.createAccessor('indices').setType('SCALAR').setArray(outIndices).setBuffer(buffer),
  )
  .setAttribute(
    'POSITION',
    doc
      .createAccessor('position')
      .setType('VEC3')
      .setArray(new Float32Array(outPos))
      .setBuffer(buffer),
  )
  .setAttribute(
    'NORMAL',
    doc
      .createAccessor('normal')
      .setType('VEC3')
      .setArray(new Float32Array(outNorm))
      .setBuffer(buffer),
  )
  .setAttribute(
    'TEXCOORD_0',
    doc.createAccessor('uv').setType('VEC2').setArray(new Float32Array(outUv)).setBuffer(buffer),
  )
  .setAttribute(
    'JOINTS_0',
    doc
      .createAccessor('joints')
      .setType('VEC4')
      .setArray(new Uint8Array(outJoints))
      .setBuffer(buffer),
  )
  .setAttribute(
    'WEIGHTS_0',
    doc
      .createAccessor('weights')
      .setType('VEC4')
      .setArray(new Float32Array(outWeights))
      .setBuffer(buffer),
  );

const gltfMesh = doc.createMesh('madrilena_mesh').addPrimitive(primitive);

// Nodos del esqueleto (conservando los 28 huesos en su jerarquía original).
const gltfNodes = new Map();
for (const bone of bones) {
  const name = cleanName(bone.name);
  const p = restLocalPos.get(name);
  const q = restLocalQuat.get(name);
  const node = doc
    .createNode(name)
    .setTranslation([p.x, p.y, p.z])
    .setRotation([q.x, q.y, q.z, q.w])
    .setScale([1, 1, 1]);
  gltfNodes.set(name, node);
}
const armatureNode = doc.createNode('Armature');
for (const bone of bones) {
  const name = cleanName(bone.name);
  const node = gltfNodes.get(name);
  if (bone.parent?.isBone) {
    gltfNodes.get(cleanName(bone.parent.name)).addChild(node);
  } else {
    armatureNode.addChild(node);
  }
}

// Skin: exactamente los 27 joints referenciados por `JOINTS_0` y sus matrices inversas reales.
const skin = doc.createSkin('Armature_skin').setSkeleton(gltfNodes.get('Hips'));
const ibm = new Float32Array(mesh.skeleton.bones.length * 16);
mesh.skeleton.bones.forEach((joint, index) => {
  const jointNode = gltfNodes.get(cleanName(joint.name));
  if (!jointNode) throw new Error(`Joint sin nodo glTF: ${joint.name}`);
  skin.addJoint(jointNode);
  const inv = mesh.skeleton.boneInverses[index];
  for (let k = 0; k < 16; k += 1) {
    if (!Number.isFinite(inv.elements[k])) {
      throw new Error(`Matriz inversa no finita en ${joint.name}`);
    }
    ibm[index * 16 + k] = inv.elements[k];
  }
});
skin.setInverseBindMatrices(
  doc.createAccessor('ibm').setType('MAT4').setArray(ibm).setBuffer(buffer),
);

const meshNode = doc.createNode('madrilena').setMesh(gltfMesh).setSkin(skin);
scene.addChild(armatureNode);
scene.addChild(meshNode);

// Animaciones: todas las pistas apuntan a los nodos sin prefijo del esqueleto.
for (const clip of builtClips) {
  const anim = doc.createAnimation(clip.name);
  const input = doc
    .createAccessor(`${clip.name}_time`)
    .setType('SCALAR')
    .setArray(clip.times)
    .setBuffer(buffer);
  const hipsPosOut = doc
    .createAccessor(`${clip.name}_hips_pos`)
    .setType('VEC3')
    .setArray(clip.hipsPositions)
    .setBuffer(buffer);
  const hipsSampler = doc
    .createAnimationSampler()
    .setInput(input)
    .setOutput(hipsPosOut)
    .setInterpolation('LINEAR');
  anim.addSampler(hipsSampler);
  anim.addChannel(
    doc
      .createAnimationChannel()
      .setTargetNode(gltfNodes.get('Hips'))
      .setTargetPath('translation')
      .setSampler(hipsSampler),
  );
  for (const bone of bones) {
    const name = cleanName(bone.name);
    const out = doc
      .createAccessor(`${clip.name}_${name}_rot`)
      .setType('VEC4')
      .setArray(clip.rotations.get(name))
      .setBuffer(buffer);
    const sampler = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(out)
      .setInterpolation('LINEAR');
    anim.addSampler(sampler);
    anim.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(gltfNodes.get(name))
        .setTargetPath('rotation')
        .setSampler(sampler),
    );
  }
}

await MeshoptEncoder.ready;
await doc.transform(
  prune({ keepAttributes: false }),
  meshopt({
    encoder: MeshoptEncoder,
    level: LEVEL,
    quantizePosition: QUANTIZE_POSITION,
    quantizeNormal: QUANTIZE_NORMAL,
    quantizeTexcoord: QUANTIZE_TEXCOORD,
    quantizeWeight: QUANTIZE_WEIGHT,
  }),
);

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const glb = await io.writeBinary(doc);

mkdirSync(targetDir, { recursive: true });
writeFileSync(output, Buffer.from(glb));

const stats = {
  source: 'female/Meshy_AI_T_Pose_Explorer_20261216_animated_mixamo_60fps_All_animation.fbx',
  sourceBytes,
  bytes: glb.byteLength,
  sourceTriangles: triangleCount,
  triangles: triangleCount,
  sourceVertices: rawVertexCount,
  vertices: uniqueVertexCount,
  height: modelHeight,
  groundOffset,
  hipHeight: hipsRest.y,
  bones: bones.length,
  joints: mesh.skeleton.bones.length,
  clips: doc
    .getRoot()
    .listAnimations()
    .map((a) => a.getName()),
  textures: doc.getRoot().listTextures().length,
  images: doc.getRoot().listTextures().length,
  simplify: false,
  compression: 'EXT_meshopt_compression',
  level: LEVEL,
  quantizePosition: QUANTIZE_POSITION,
  quantizeNormal: QUANTIZE_NORMAL,
  quantizeTexcoord: QUANTIZE_TEXCOORD,
  quantizeWeight: QUANTIZE_WEIGHT,
  extensions: doc
    .getRoot()
    .listExtensionsUsed()
    .map((ext) => ext.extensionName),
};
writeFileSync(statsPath, `${JSON.stringify(stats, null, 2)}\n`);

console.log(
  `Madrileña riggeada: ${triangleCount.toLocaleString('es-ES')} triángulos ` +
    `(${rawVertexCount.toLocaleString('es-ES')} → ${uniqueVertexCount.toLocaleString('es-ES')} vértices), ` +
    `${bones.length} huesos (${mesh.skeleton.bones.length} joints), ${stats.clips.length} clips, ` +
    `${(sourceBytes / 1024 / 1024).toFixed(2)} → ${(glb.byteLength / 1024 / 1024).toFixed(2)} MB`,
);
console.log(
  `  Texturas: baseColor ${(baseColorBytes.byteLength / 1024).toFixed(0)} KB, ` +
    `normal ${(normalBytes.byteLength / 1024).toFixed(0)} KB, ` +
    `metallicRoughness ${(mrBytes.byteLength / 1024).toFixed(0)} KB`,
);
console.log(`GLB: ${output.replace(`${root}/`, '')}`);
console.log(`Estadísticas: ${statsPath.replace(`${root}/`, '')}`);
