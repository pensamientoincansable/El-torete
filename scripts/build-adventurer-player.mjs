#!/usr/bin/env node
/**
 * Prepara el GLB optimizado del protagonista a partir de `aventurero/Ciudadano aventurero.glb`.
 *
 * El original pesa ~24 MB, tiene 523 204 triángulos y guarda el color en `COLOR_0`: no lleva
 * texturas, pero sí atributos de 32 bits y un `TEXCOORD_0` que no usa ningún material. El juego
 * sirve una copia con:
 *
 *  - malla simplificada al 15 % (el modelo se ve a menos de 5 m, pero la cara sigue legible),
 *  - posiciones, normales, colores y pesos cuantificados (`KHR_mesh_quantization`),
 *  - UV sin usar, nodos y claves de animación redundantes eliminados,
 *  - esqueleto de 11 huesos y clip `idle breathe` conservados.
 *
 * Uso: npm run build:aventurero
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import {
  dedup,
  prune,
  quantize,
  resample,
  simplify,
  sparse,
  weld,
} from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'src/assets/personajes/aventurero/Ciudadano aventurero.glb');
const targetDir = join(root, 'src/assets/personajes/optimized');
const output = join(targetDir, 'aventurero.glb');
const statsPath = join(targetDir, 'aventurero-stats.json');

const RATIO = 0.15;
const ERROR = 0.01;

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

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
const document = await io.read(source);
const before = meshStats(document);
const sourceBytes = statSync(source).size;

await document.transform(
  dedup(),
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: ERROR }),
  resample(),
  prune({ keepAttributes: false }),
  sparse(),
  quantize({
    quantizePosition: 14,
    quantizeNormal: 10,
    quantizeColor: 8,
    quantizeWeight: 8,
  }),
  dedup(),
);

const after = meshStats(document);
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
  ratio: RATIO,
  error: ERROR,
  extensions: document
    .getRoot()
    .listExtensionsUsed()
    .map((extension) => extension.extensionName),
};
writeFileSync(statsPath, `${JSON.stringify(stats, null, 2)}\n`);

console.log(
  `Aventurero: ${before.triangles.toLocaleString('es-ES')} → ` +
    `${after.triangles.toLocaleString('es-ES')} triángulos, ` +
    `${(sourceBytes / 1024 / 1024).toFixed(2)} → ${(glb.byteLength / 1024 / 1024).toFixed(2)} MB`,
);
console.log(`GLB: ${output.replace(`${root}/`, '')}`);
console.log(`Estadísticas: ${statsPath.replace(`${root}/`, '')}`);
