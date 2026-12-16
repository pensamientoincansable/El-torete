import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const indexPath = resolve('dist/index.html');
const html = readFileSync(indexPath, 'utf8');
const problems = [];

if (html.includes('/src/main.ts')) {
  problems.push('dist/index.html still points to the TypeScript source (/src/main.ts).');
}

const moduleScript = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/);
if (!moduleScript) {
  problems.push('dist/index.html has no module script for the built bundle.');
}

const stylesheet = html.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/);

for (const [label, match] of [
  ['module bundle', moduleScript],
  ['stylesheet', stylesheet],
]) {
  if (!match) continue;
  const url = match[1];
  if (!url.includes('/assets/') || (!url.endsWith('.js') && !url.endsWith('.css'))) {
    problems.push(`Unexpected ${label} path in dist/index.html: ${url}`);
  }
}

// El cielo necesita las 25 panorámicas y las 25 cubemaps emitidas con hash. Si alguna no
// llega al bundle, la cúpula se queda con el degradado de reserva (un color plano) y el IBL
// sin cubemap: es el fallo que se colaba cuando el registro se resolvía con `import.meta.glob`.
const assets = readdirSync(resolve('dist/assets'));
for (const [label, pattern, expected] of [
  ['panorámicas del cielo', /^Panorama_Sky_(\d+)-.*\.webp$/, 25],
  ['cubemaps del cielo', /^Cubemap_Sky_(\d+)-.*\.webp$/, 25],
]) {
  const frames = new Set(
    assets.map((name) => pattern.exec(name)?.[1]).filter((frame) => frame !== undefined),
  );
  if (frames.size !== expected) {
    problems.push(`${label}: hay ${frames.size} en dist/assets, se esperaban ${expected}.`);
  }
}

const skyChunk = assets.find((name) => name.startsWith('game-scene-') && name.endsWith('.js'));
if (skyChunk) {
  const code = readFileSync(resolve('dist/assets', skyChunk), 'utf8');
  if (code.includes('import.meta.glob')) {
    problems.push(`${skyChunk} conserva import.meta.glob (el cielo quedaría sin texturas).`);
  }
  if (!code.includes('Panorama_Sky_24')) {
    problems.push(`${skyChunk} no incluye las URLs de las panorámicas del cielo.`);
  }
  // Los PNG originales (49 MB) no deben entrar en el bundle: solo la copia WebP.
  for (const name of assets) {
    if (/^(Panorama|Cubemap)_Sky_\d+.*\.png$/.test(name)) {
      problems.push(
        `el PNG original ${name} ha entrado en el bundle: debe servirse solo la copia WebP.`,
      );
      break;
    }
  }
} else {
  problems.push('no se encontró el chunk del juego (game-scene-*.js) en dist/assets.');
}

// --- Assets del personaje ------------------------------------------------------------------
// Se comprueban por extensión y sin hash: Vite les añade uno (`crowd-head-Ab12Cd34.glb`), así que
// el nombre exacto cambia en cada build y buscar la cadena literal daría falsos negativos.
// Si falta una de las seis piezas, `loadModel` de la multitud aborta y no aparece ni un peatón,
// que es el tipo de fallo que no se ve en desarrollo con la caché caliente.
const characterAssets = [
  'aventurero',
  'madrilena',
  'character',
  'crowd-head',
  'crowd-torso',
  'crowd-armLeft',
  'crowd-armRight',
  'crowd-legLeft',
  'crowd-legRight',
  'animations',
];
for (const base of characterAssets) {
  if (!assets.some((name) => name.startsWith(`${base}-`) && name.endsWith('.glb'))) {
    problems.push(`falta el GLB del personaje ${base}.glb en dist/assets.`);
  }
}
if (!assets.some((name) => name.startsWith('color-') && name.endsWith('.webp'))) {
  problems.push('falta la textura del personaje color.webp en dist/assets.');
}
for (const portrait of ['portrait-madrileno', 'portrait-madrilena']) {
  if (!assets.some((name) => name.startsWith(`${portrait}-`) && name.endsWith('.jpg'))) {
    problems.push(`falta el retrato del selector ${portrait}.jpg en dist/assets.`);
  }
}
const adventurerAsset = assets.find((name) => /^aventurero-.*\.glb$/.test(name));
if (adventurerAsset && statSync(resolve('dist/assets', adventurerAsset)).size > 8 * 1024 * 1024) {
  problems.push('el GLB del aventurero en dist/assets supera los 8 MB.');
}
const madrilenaAsset = assets.find((name) => /^madrilena-.*\.glb$/.test(name));
if (madrilenaAsset && statSync(resolve('dist/assets', madrilenaAsset)).size > 8 * 1024 * 1024) {
  problems.push('el GLB de la madrileña en dist/assets supera los 8 MB.');
}

// El GLB del aventurero está comprimido con EXT_meshopt_compression. Si el decodificador o su
// registro desaparecieran del bundle, el protagonista no cargaría en producción aunque el GLB
// estuviera presente y las pruebas unitarias pasaran.
const jsChunks = assets
  .filter((name) => name.endsWith('.js'))
  .map((name) => readFileSync(resolve('dist/assets', name), 'utf8'))
  .join('\n');
if (!jsChunks.includes('EXT_meshopt_compression')) {
  problems.push('falta GLTFLoader con soporte EXT_meshopt_compression en el bundle.');
}
if (!jsChunks.includes('setMeshoptDecoder(')) {
  problems.push('el bundle no registra el decodificador de Meshopt para el aventurero.');
}

if (problems.length > 0) {
  console.error('Build verification failed:');
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}
console.log('Build verification passed: dist/index.html references compiled assets only.');
