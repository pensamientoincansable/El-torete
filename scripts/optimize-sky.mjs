#!/usr/bin/env node
/**
 * Regenera la copia ligera de los assets del firmamento.
 *
 * Los originales de `src/assets/background` están a 2048×1024 (panorámicas) y 2048×1536
 * (atlas de cubo). El juego solo muestrea la panorámica a ~1 024 px de ancho por pantalla, así
 * que se sirve la mitad de resolución en WebP: 49 MB → ~1,1 MB sin diferencia visible.
 *
 * Uso:  node scripts/optimize-sky.mjs
 * Requiere ImageMagick (`convert`) en el PATH.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'src/assets/background');
const target = join(source, 'optimized');

const jobs = [
  { prefix: 'Panorama_Sky', size: '1024x512', quality: 82 },
  { prefix: 'Cubemap_Sky', size: '1024x768', quality: 80 },
];

mkdirSync(target, { recursive: true });
let before = 0;
let after = 0;
for (const { prefix, size, quality } of jobs) {
  for (let frame = 1; frame <= 25; frame += 1) {
    const name = `${prefix}_${String(frame).padStart(2, '0')}`;
    const input = join(source, `${name}-512x512.png`);
    const output = join(target, `${name}.webp`);
    execFileSync('convert', [
      input,
      '-filter',
      'Lanczos',
      '-resize',
      size,
      '-quality',
      String(quality),
      '-define',
      'webp:method=6',
      output,
    ]);
    before += statSync(input).size;
    after += statSync(output).size;
  }
}
const panoHeader = readFileSync(join(target, 'Panorama_Sky_01.webp')).subarray(0, 4);
if (panoHeader.toString('ascii') !== 'RIFF') throw new Error('ImageMagick no ha generado WebP.');
console.log(
  `Firmamento optimizado: ${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(2)} MB ` +
    `(${Math.round((1 - after / before) * 100)} % menos) en ${target}.`,
);
