#!/usr/bin/env node
/**
 * Prepara el GLB comprimido del protagonista a partir de `Ciudadano_aventurero_rigged.glb`.
 *
 * El modelo riggeado trae 78 190 triángulos, 45 280 vértices, tres texturas, un esqueleto Mixamo
 * de 22 huesos y siete animaciones CC0. No se simplifica, no se sueldan vértices, no se
 * remuestrean clips ni se convierten las imágenes: solo se podan datos sin usar y se comprimen
 * geometría y animaciones con Meshopt + cuantización. El GLB resultante sigue necesitando
 * `MeshoptDecoder` en `GLTFLoader` (lo registra `adventurer-model.ts`).
 *
 * Uso: npm run build:aventurero
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'src/assets/personajes/aventurero/Ciudadano_aventurero_rigged.glb');
const targetDir = join(root, 'src/assets/personajes/optimized');
const output = join(targetDir, 'aventurero.glb');
const statsPath = join(targetDir, 'aventurero-stats.json');

const LEVEL = 'high';
const QUANTIZE_POSITION = 16;
const QUANTIZE_NORMAL = 10;
const QUANTIZE_TEXCOORD = 12;
const QUANTIZE_WEIGHT = 8;

function modelStats(document) {
  let triangles = 0;
  let vertices = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      vertices += position.getCount();
      const indices = primitive.getIndices();
      triangles += (indices ? indices.getCount() : position.getCount()) / 3;
      const min = position.getMin([]);
      const max = position.getMax([]);
      minY = Math.min(minY, min[1]);
      maxY = Math.max(maxY, max[1]);
    }
  }
  const gltfRoot = document.getRoot();
  const hips = gltfRoot.listNodes().find((node) => node.getName() === 'Hips');
  return {
    triangles,
    vertices,
    height: maxY - minY,
    groundOffset: -minY,
    hipHeight: hips ? hips.getTranslation()[1] : 0,
    textures: gltfRoot.listTextures().length,
    skins: gltfRoot.listSkins().length,
    bones: gltfRoot.listSkins()[0]?.listJoints().length ?? 0,
    animations: gltfRoot.listAnimations().map((animation) => animation.getName()),
  };
}

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const document = await io.read(source);
const before = modelStats(document);
const sourceBytes = statSync(source).size;

await document.transform(
  prune({ keepAttributes: false }),
  // Reordena, cuantiza y comprime sin pérdida de topología; conserva las siete pistas de huesos.
  meshopt({
    encoder: MeshoptEncoder,
    level: LEVEL,
    quantizePosition: QUANTIZE_POSITION,
    quantizeNormal: QUANTIZE_NORMAL,
    quantizeTexcoord: QUANTIZE_TEXCOORD,
    quantizeWeight: QUANTIZE_WEIGHT,
  }),
);

const after = modelStats(document);
for (const key of ['triangles', 'vertices', 'textures', 'skins', 'bones']) {
  if (after[key] !== before[key]) {
    throw new Error(`La compresión cambió ${key}: ${before[key]} → ${after[key]}`);
  }
}
if (after.animations.length !== before.animations.length) {
  throw new Error(
    `La compresión cambió el número de clips: ${before.animations.length} → ${after.animations.length}`,
  );
}
for (const name of before.animations) {
  if (!after.animations.includes(name)) {
    throw new Error(`La compresión eliminó el clip «${name}»`);
  }
}
const glb = await io.writeBinary(document);
mkdirSync(targetDir, { recursive: true });
writeFileSync(output, Buffer.from(glb));

const stats = {
  source: 'aventurero/Ciudadano_aventurero_rigged.glb',
  sourceBytes,
  bytes: glb.byteLength,
  sourceTriangles: before.triangles,
  triangles: after.triangles,
  sourceVertices: before.vertices,
  vertices: after.vertices,
  height: before.height,
  groundOffset: before.groundOffset,
  hipHeight: before.hipHeight,
  bones: after.bones,
  clips: after.animations,
  textures: after.textures,
  images: document.getRoot().listTextures().length,
  simplify: false,
  compression: 'EXT_meshopt_compression',
  level: LEVEL,
  quantizePosition: QUANTIZE_POSITION,
  quantizeNormal: QUANTIZE_NORMAL,
  quantizeTexcoord: QUANTIZE_TEXCOORD,
  quantizeWeight: QUANTIZE_WEIGHT,
  extensions: document
    .getRoot()
    .listExtensionsUsed()
    .map((extension) => extension.extensionName),
};
writeFileSync(statsPath, `${JSON.stringify(stats, null, 2)}\n`);

console.log(
  `Aventurero riggeado: ${before.triangles.toLocaleString('es-ES')} triángulos, ` +
    `${after.bones} huesos y ${after.animations.length} clips conservados, ` +
    `${(sourceBytes / 1024 / 1024).toFixed(2)} → ${(glb.byteLength / 1024 / 1024).toFixed(2)} MB`,
);
console.log(`GLB: ${output.replace(`${root}/`, '')}`);
console.log(`Estadísticas: ${statsPath.replace(`${root}/`, '')}`);
