#!/usr/bin/env node
/**
 * Prepara el GLB comprimido del protagonista a partir de `aventurero/Ciudadano aventurero.glb`.
 *
 * El modelo nuevo trae 78 190 triángulos, 45 280 vértices, coordenadas UV y tres texturas
 * (color, normales y metallic/roughness). **No tiene esqueleto ni animaciones**: es una malla
 * rígida texturizada con vistas de frente, espalda y perfil. Para no repetir el error del modelo
 * anterior, no se simplifica, no se sueldan vértices, no se remuestrea ni se sustituye ninguna
 * textura. Solo se podan datos sin usar y se comprimen posiciones, normales, UV e índices con
 * Meshopt + cuantización; las imágenes JPEG/PNG originales se copian tal cual.
 *
 * El resultado necesita `MeshoptDecoder` en `GLTFLoader`; `adventurer-model.ts` lo registra y
 * genera seis clips de cuerpo rígido sobre un grupo hijo, porque la malla no tiene huesos.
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
const source = join(root, 'src/assets/personajes/aventurero/Ciudadano aventurero.glb');
const targetDir = join(root, 'src/assets/personajes/optimized');
const output = join(targetDir, 'aventurero.glb');
const statsPath = join(targetDir, 'aventurero-stats.json');

const LEVEL = 'high';
const QUANTIZE_POSITION = 16;
const QUANTIZE_NORMAL = 10;
const QUANTIZE_TEXCOORD = 12;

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
  const rootNode = document.getRoot();
  return {
    triangles,
    vertices,
    height: maxY - minY,
    groundOffset: -minY,
    textures: rootNode.listTextures().length,
    skins: rootNode.listSkins().length,
    animations: rootNode.listAnimations().length,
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
  // Reordena, cuantiza y comprime sin pérdida de topología. No toca las imágenes.
  meshopt({
    encoder: MeshoptEncoder,
    level: LEVEL,
    quantizePosition: QUANTIZE_POSITION,
    quantizeNormal: QUANTIZE_NORMAL,
    quantizeTexcoord: QUANTIZE_TEXCOORD,
  }),
);

const after = modelStats(document);
for (const key of ['triangles', 'vertices', 'textures', 'skins', 'animations']) {
  if (after[key] !== before[key]) {
    throw new Error(`La compresión cambió ${key}: ${before[key]} → ${after[key]}`);
  }
}
const glb = await io.writeBinary(document);
mkdirSync(targetDir, { recursive: true });
writeFileSync(output, Buffer.from(glb));

const stats = {
  source: 'aventurero/Ciudadano aventurero.glb',
  sourceBytes,
  bytes: glb.byteLength,
  sourceTriangles: before.triangles,
  triangles: after.triangles,
  sourceVertices: before.vertices,
  vertices: after.vertices,
  height: before.height,
  groundOffset: before.groundOffset,
  bones: 0,
  clips: [],
  textures: after.textures,
  images: document.getRoot().listTextures().length,
  simplify: false,
  compression: 'EXT_meshopt_compression',
  level: LEVEL,
  quantizePosition: QUANTIZE_POSITION,
  quantizeNormal: QUANTIZE_NORMAL,
  quantizeTexcoord: QUANTIZE_TEXCOORD,
  extensions: document
    .getRoot()
    .listExtensionsUsed()
    .map((extension) => extension.extensionName),
};
writeFileSync(statsPath, `${JSON.stringify(stats, null, 2)}\n`);

console.log(
  `Aventurero: ${before.triangles.toLocaleString('es-ES')} triángulos y ` +
    `${after.textures} texturas conservadas, ` +
    `${(sourceBytes / 1024 / 1024).toFixed(2)} → ${(glb.byteLength / 1024 / 1024).toFixed(2)} MB`,
);
console.log(`GLB: ${output.replace(`${root}/`, '')}`);
console.log(`Estadísticas: ${statsPath.replace(`${root}/`, '')}`);
