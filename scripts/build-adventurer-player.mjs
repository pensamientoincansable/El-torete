#!/usr/bin/env node
/**
 * Prepara el GLB comprimido del protagonista a partir de `aventurero/Ciudadano aventurero.glb`.
 *
 * El original pesa ~24 MB y tiene 523 204 triángulos con color en `COLOR_0`. Es un relieve con
 * muy poco volumen lateral: **no se simplifica**, porque cualquier reducción empeora las vistas
 * de perfil y trasera, y tampoco se sustituye su topología por una malla nueva. En su lugar:
 *
 *  - se conservan todos los triángulos, vértices, pesos de piel, 11 huesos y las 97 muestras
 *    de la animación original; solo se poda la UV que ningún material utiliza;
 *  - se cuantizan atributos a 16/8 bits (`KHR_mesh_quantization`);
 *  - se comprime el buffer con `EXT_meshopt_compression` (~2,4 MB), sin simplificar ni soldar
 *    vértices ni remuestrear claves.
 *
 * El resultado necesita `MeshoptDecoder` en `GLTFLoader`; `adventurer-model.ts` lo registra.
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
const QUANTIZE_NORMAL = 8;
const QUANTIZE_COLOR = 8;
const QUANTIZE_WEIGHT = 8;

function meshStats(document) {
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
  return { triangles, vertices, height: maxY - minY };
}

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const document = await io.read(source);
const before = meshStats(document);
const sourceBytes = statSync(source).size;

await document.transform(
  prune({ keepAttributes: false }),
  // `meshopt` reordena, cuantiza y marca el buffer para comprimirlo al escribir. No simplifica,
  // no suelda vértices y no toca las claves de animación.
  meshopt({
    encoder: MeshoptEncoder,
    level: LEVEL,
    quantizePosition: QUANTIZE_POSITION,
    quantizeNormal: QUANTIZE_NORMAL,
    quantizeColor: QUANTIZE_COLOR,
    quantizeWeight: QUANTIZE_WEIGHT,
  }),
);

const after = meshStats(document);
if (after.triangles !== before.triangles || after.vertices !== before.vertices) {
  throw new Error(
    `La compresión cambió la topología: ${before.triangles} → ${after.triangles} triángulos, ` +
      `${before.vertices} → ${after.vertices} vértices`,
  );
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
  bones: document.getRoot().listSkins()[0]?.listJoints().length ?? 0,
  clips: document.getRoot().listAnimations().map((animation) => animation.getName()),
  simplify: false,
  compression: 'EXT_meshopt_compression',
  level: LEVEL,
  quantizePosition: QUANTIZE_POSITION,
  quantizeNormal: QUANTIZE_NORMAL,
  quantizeColor: QUANTIZE_COLOR,
  quantizeWeight: QUANTIZE_WEIGHT,
  extensions: document
    .getRoot()
    .listExtensionsUsed()
    .map((extension) => extension.extensionName),
};
writeFileSync(statsPath, `${JSON.stringify(stats, null, 2)}\n`);

console.log(
  `Aventurero: ${before.triangles.toLocaleString('es-ES')} triángulos conservados, ` +
    `${(sourceBytes / 1024 / 1024).toFixed(2)} → ${(glb.byteLength / 1024 / 1024).toFixed(2)} MB`,
);
console.log(`GLB: ${output.replace(`${root}/`, '')}`);
console.log(`Estadísticas: ${statsPath.replace(`${root}/`, '')}`);
