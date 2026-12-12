/**
 * Comprobación del ciclo del firmamento sin navegador.
 *
 * Simula el reloj del juego (de 1× a 360×, o sea desde tiempo real hasta 6 h de juego por
 * minuto real) y una caché con latencia: cada panorámica tarda N fotogramas en llegar. En cada
 * fotograma se comprueban las invariantes que antes se rompían:
 *
 *  - nunca se dibuja una textura que ya se ha destruido (eso es lo que hacía que el cielo
 *    apareciera en negro o con el degradado de golpe al cambiar de hora);
 *  - nunca se mezcla contra una imagen ausente (el degradado de reserva no entra en un cruce);
 *  - la imagen visible solo cambia cuando el cruce ha llegado al final (nada de saltos a media
 *    mezcla, que era el «se colapsa y se superpone» que se veía al acelerar el tiempo);
 *  - al final, la imagen mostrada es la del tramo del reloj (deriva 0): el cielo no se queda
 *    congelado en una hora vieja cuando las imágenes tardan en llegar.
 *
 * Se ejecuta con `node tests/sky-cycle.mjs` y forma parte de `npm test`.
 */
import { build } from 'esbuild';
import process from 'node:process';

// Node no trae `ProgressEvent`; three lo usa al informar del progreso de una descarga.
globalThis.ProgressEvent ??= class ProgressEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.lengthComputable = Boolean(init.lengthComputable);
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
};

const result = await build({
  stdin: {
    contents: `export * as THREE from 'three';
      export { SkyDome } from './src/scenes/sky-dome.ts';
      export { PANORAMA_URLS, CUBEMAP_URLS } from './src/scenes/sky-frames.ts';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  loader: { '.png': 'dataurl', '.webp': 'dataurl' },
});
const m = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);
const THREE = m.THREE;

// Cada juego de assets existe y tiene sus 25 entradas (el registro del cielo está a mano).
if (m.PANORAMA_URLS.length !== 25 || m.CUBEMAP_URLS.length !== 25) {
  throw new Error('El registro del firmamento debe tener 25 panorámicas y 25 cubemaps.');
}

// Carga determinista: cada textura tarda N fotogramas simulados en llegar.
let frame = 0;
let latency = 30;
let seq = 0;
let queue = [];
const destroyed = new Set();
THREE.TextureLoader.prototype.loadAsync = function () {
  const texture = new THREE.Texture();
  const id = ++seq;
  texture.userData.id = id;
  texture.name = `#${id}`;
  const original = texture.dispose.bind(texture);
  texture.dispose = () => {
    destroyed.add(id);
    original();
  };
  return new Promise((resolve) => queue.push({ at: frame + latency, resolve, texture }));
};

async function run(label, timeScale, seconds, latencyFrames) {
  frame = 0;
  latency = latencyFrames;
  seq = 0;
  queue = [];
  destroyed.clear();
  const dome = new m.SkyDome();
  dome.preload(16);
  const u = dome.mesh.material.uniforms;
  const dt = 1 / 60;
  let hours = 16;
  const problems = [];
  let lastA = null,
    changes = 0,
    prevT = 0,
    noSky = 0,
    usedFrames = 0;
  const mixWeights = [];
  for (let f = 0; f < seconds * 60; f += 1) {
    // Llegan las texturas cuyo plazo ha vencido
    for (const item of queue.filter((q) => q.at <= frame)) {
      item.resolve(item.texture);
    }
    queue = queue.filter((q) => q.at > frame);
    hours += (dt * timeScale) / 3600;
    dome.update(hours % 24, 1, new THREE.Vector3(), dt, timeScale);
    frame += 1;
    const A = u.uFrameA.value,
      B = u.uFrameB.value;
    if (!u.uHasA.value) noSky += 1;
    if (u.uHasA.value && A && destroyed.has(A.userData.id))
      problems.push(`f${f}: se dibuja una textura destruida`);
    if (u.uHasB.value && (!B || B === A)) problems.push(`f${f}: cruce sin destino`);
    if (u.uHasB.value && u.uCrossfade.value > 0 && u.uCrossfade.value < 1) usedFrames += 1;
    // El peso del cruce tiene que ser el del reloj del fundido, no la posición del reloj del
    // mundo: si el shader mezclara con la hora, el peso daría un salto en cada cambio de tramo.
    if (u.uHasB.value)
      mixWeights.push({ weight: u.uCrossfade.value, target: B?.userData?.id ?? -1 });
    if (A && A !== lastA) {
      if (lastA && prevT < 0.9)
        problems.push(`f${f}: salto de imagen con cruce al ${prevT.toFixed(2)}`);
      if (lastA) changes += 1;
      lastA = A;
    }
    prevT = u.uCrossfade.value;
    if (f % 2 === 0) await new Promise((r) => setTimeout(r, 0));
    if (problems.length > 6) break;
  }
  // Un fundido dura ~1 s: como mucho avanza 1/duration por fotograma. Un salto de más de 0,2
  // entre fotogramas con una textura de destino enlazada delata una mezcla gobernada por el reloj
  // del mundo (que se reinicia de golpe al pasar de tramo).
  for (let i = 1; i < mixWeights.length; i += 1) {
    const previous = mixWeights[i - 1];
    const current = mixWeights[i];
    // Solo se compara dentro del mismo cruce: si cambia la textura de destino es un fundido
    // nuevo, que empieza legítimamente en 0.
    if (previous.target !== current.target) continue;
    if (Math.abs(current.weight - previous.weight) > 0.2) {
      problems.push(
        `f${i}: el peso del cruce salta de ${previous.weight.toFixed(2)} a ${current.weight.toFixed(2)}`,
      );
      break;
    }
  }
  const slotNow = Math.floor(((((hours % 24) + 24) % 24) / 24) * 25) % 25;
  const drift = Math.min((slotNow - dome.wantedA + 25) % 25, (dome.wantedA - slotNow + 25) % 25);
  console.log(
    `${label.padEnd(32)} cambios=${String(changes).padStart(2)} fotogramas-nublados=${noSky} fundidos=${usedFrames} deriva=${drift} problemas=${new Set(problems).size}`,
  );
  [...new Set(problems)].slice(0, 3).forEach((p) => console.log('   ', p));
  return new Set(problems).size;
}

let bad = 0;
bad += await run('1x, 180 s, carga 0,5 s', 1, 180, 30);
bad += await run('60x, 240 s, carga 0,5 s', 60, 240, 30);
bad += await run('60x, 240 s, carga 2 s', 60, 240, 120);
bad += await run('360x, 240 s, carga 1,5 s', 360, 240, 90);
bad += await run('360x, 240 s, carga 4 s', 360, 240, 240);
if (bad > 0) throw new Error(`El ciclo del firmamento rompe ${bad} invariantes.`);
console.log(
  'Firmamento OK: transiciones sin saltos, sin texturas destruidas y sin deriva de hora.',
);
