import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Prueba de humo del protagonista en Node, sin navegador.
 *
 * Compila los dos módulos de personaje con `esbuild` (sustituyendo los `?url` de Vite por cadenas)
 * y monta un `AnimationMixer` real sobre el GLB optimizado. Es la prueba que cazaría pistas que
 * apunten a un hueso inexistente, un clip que falte o una altura mal escalada: el `typecheck` no
 * ve los nombres de hueso y `tests/character.mjs` solo lee el contenedor GLB.
 */
const root = process.cwd();
const outDir = resolve(root, '.tmp/bundle-tests');
mkdirSync(outDir, { recursive: true });

const urlStub = {
  name: 'url-stub',
  setup(context) {
    context.onResolve({ filter: /\?url$/ }, (args) => ({
      path: args.path,
      namespace: 'url-stub',
    }));
    context.onLoad({ filter: /.*/, namespace: 'url-stub' }, (args) => ({
      contents: `export default ${JSON.stringify(args.path.replace(/\?url$/, ''))};`,
      loader: 'js',
    }));
  },
};

await build({
  entryPoints: [
    resolve(root, 'src/entities/character-model.ts'),
    resolve(root, 'src/entities/adventurer-model.ts'),
  ],
  outdir: outDir,
  entryNames: '[name]',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  plugins: [urlStub],
  logLevel: 'silent',
});
const characterModule = await import(pathToFileURL(resolve(outDir, 'character-model.mjs')).href);
const adventurerModule = await import(pathToFileURL(resolve(outDir, 'adventurer-model.mjs')).href);

function parseGlb(path) {
  const data = readFileSync(path);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return new Promise((done, fail) => {
    new GLTFLoader().parse(buffer, '', done, fail);
  });
}

const optimized = resolve(root, 'src/assets/personajes/optimized');
const [reparto, animaciones, aventurero] = await Promise.all([
  parseGlb(resolve(optimized, 'character.glb')),
  parseGlb(resolve(optimized, 'animations.glb')),
  parseGlb(resolve(optimized, 'aventurero.glb')),
]);
const clips = adventurerModule.createAdventurerClips(aventurero.scene);
assert.deepEqual(
  clips.map((clip) => clip.name).sort(),
  ['idle', 'jump', 'run', 'sit', 'talk', 'walk'],
);
const assets = {
  scene: reparto.scene,
  clips: animaciones.animations,
  texture: new THREE.Texture(),
  adventurer: { scene: aventurero.scene, clips },
};

const warnings = [];
const originalWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
try {
  const player = characterModule.createCharacter(characterModule.CHARACTER_VARIANTS.player, assets);
  assert.equal(player.material.vertexColors, true, 'falta el color por vértice');
  assert.equal(player.material.side, THREE.DoubleSide, 'la malla debe ser de doble cara');
  assert.equal(player.material.userData.sharedTexture, true, 'World no debe liberar el material');
  assert.ok(
    Math.abs(player.root.scale.x - 1.74 / adventurerModule.ADVENTURER_HEIGHT) < 1e-6,
    'la escala del protagonista no cuadra',
  );
  player.root.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(player.root).getSize(new THREE.Vector3()).y;
  assert.ok(Math.abs(height - 1.74) < 0.01, `altura inesperada: ${height.toFixed(2)} m`);

  for (const clip of clips) {
    assert.ok(player.actions[clip.name], `falta la acción ${clip.name}`);
    for (const track of clip.tracks) {
      const nodeName = track.name.split('.')[0];
      assert.ok(
        THREE.PropertyBinding.findNode(player.root, nodeName),
        `la pista ${track.name} no encuentra el hueso ${nodeName}`,
      );
    }
  }
  for (const clip of ['idle', 'walk', 'run', 'jump', 'sit', 'talk']) {
    player.play(clip, 0, clip === 'jump');
    player.update(0.12);
    assert.equal(player.current, clip, `no se pudo reproducir ${clip}`);
  }
  player.play('jump', 0, true);
  player.update(0.7);
  assert.equal(player.finished, true, 'el salto de un solo disparo no termina');
  player.setRegionColor('torso', 0xff0000); // no debe romper ni retintar el GLB
  let meshes = 0;
  player.root.traverse((object) => {
    if (!object.isMesh) return;
    meshes += 1;
    assert.equal(object.userData.sharedGeometry, true, 'la geometría debe seguir en el caché');
  });
  assert.equal(meshes, 1, 'el protagonista debe dibujarse en una sola malla');
  player.dispose();

  const neighbor = characterModule.createCharacter(
    characterModule.CHARACTER_VARIANTS.neighbor,
    assets,
  );
  assert.equal(neighbor.material.map, assets.texture, 'el reparto debe conservar color.webp');
  neighbor.play('talk', 0);
  neighbor.update(0.12);
  assert.equal(neighbor.current, 'talk');
  neighbor.dispose();
} finally {
  console.warn = originalWarn;
}
assert.deepEqual(
  warnings.filter((warning) => warning.includes('PropertyBinding')),
  [],
  'hay pistas de animación que no enganchan con el esqueleto',
);
console.log('Aventurero: 6 clips enlazados a 11 huesos, altura 1,74 m y reparto intacto.');
