import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

await MeshoptDecoder.ready;

/**
 * Prueba de humo del protagonista en Node, sin navegador.
 *
 * Compila los dos módulos de personaje con `esbuild` (sustituyendo los `?url` de Vite por cadenas)
 * y monta un `AnimationMixer` real sobre el GLB comprimido con Meshopt. Además de cazar pistas
 * que apunten a un hueso inexistente, comprueba que los clips no doblan brazos ni piernas: el
 * aventurero es un relieve y cualquier giro de esos huesos abre las capas en perfil y espalda.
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
  // El protagonista usa EXT_meshopt_compression: sin el decodificador GLTFLoader lanza aquí mismo.
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return new Promise((done, fail) => {
    loader.parse(buffer, '', done, fail);
  });
}

const adventurerSource = readFileSync(resolve(root, 'src/entities/adventurer-model.ts'), 'utf8');
assert.match(
  adventurerSource,
  /setMeshoptDecoder\(MeshoptDecoder\)/,
  'loadAdventurerAssets debe registrar el decodificador de Meshopt',
);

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
let sourceMesh;
aventurero.scene.traverse((object) => {
  if (object.isMesh) sourceMesh = object;
});
assert.ok(sourceMesh, 'falta la malla del aventurero');
assert.equal(
  sourceMesh.geometry.getAttribute('position').count,
  269896,
  'la compresión debe conservar todos los vértices originales',
);
assert.equal(
  sourceMesh.geometry.index.count / 3,
  523204,
  'la compresión debe conservar todos los triángulos originales',
);
assert.equal(sourceMesh.skeleton.bones.length, 11, 'faltan huesos del esqueleto');
for (const clip of clips) {
  assert.equal(clip.tracks.length, 3, `${clip.name} debe tener posición, giro y escala de b0`);
  for (const track of clip.tracks) {
    assert.equal(
      track.name.split('.')[0],
      'b0',
      `${clip.name} no debe deformar las capas del relieve con ${track.name}`,
    );
  }
}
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

  // Los diez huesos colgantes deben seguir en reposo en todos los clips: el relieve se rompe en
  // perfil y por detrás en cuanto se gira aunque sea un brazo o una rodilla.
  const restBones = new Map();
  player.root.traverse((object) => {
    if (!object.isBone) return;
    restBones.set(object.name, {
      position: object.position.clone(),
      quaternion: object.quaternion.clone(),
    });
  });
  assert.equal(restBones.size, 11, 'el clon debe conservar los 11 huesos');
  player.update(0);
  const restSize = new THREE.Box3()
    .setFromObject(player.root, true)
    .getSize(new THREE.Vector3());
  const assertRigid = (clipName) => {
    for (const [name, rest] of restBones) {
      if (name === 'b0') continue;
      const bone = player.root.getObjectByName(name);
      assert.ok(bone, `falta el hueso ${name}`);
      assert.ok(
        bone.position.distanceTo(rest.position) < 1e-6,
        `${clipName} mueve la posición de ${name}`,
      );
      assert.ok(
        Math.abs(bone.quaternion.dot(rest.quaternion)) > 0.999999,
        `${clipName} gira ${name} y deforma el relieve`,
      );
    }
    const rootBone = player.root.getObjectByName('b0');
    assert.ok(
      Math.abs(rootBone.scale.x - rootBone.scale.y) < 1e-6 &&
        Math.abs(rootBone.scale.y - rootBone.scale.z) < 1e-6,
      `${clipName} estira el modelo de forma no uniforme`,
    );
    assert.ok(Math.abs(rootBone.scale.x - 1) < 0.02, `${clipName} cambia demasiado la escala`);
    const size = new THREE.Box3()
      .setFromObject(player.root, true)
      .getSize(new THREE.Vector3());
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(
        Math.abs(size[axis] - restSize[axis]) < restSize[axis] * 0.08,
        `${clipName} cambia la silueta en ${axis}: ${restSize[axis].toFixed(3)} → ${size[axis].toFixed(3)}`,
      );
    }
  };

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
    player.root.updateMatrixWorld(true);
    assertRigid(clip);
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
console.log(
  'Aventurero: 523.204 triángulos conservados, 6 clips de cuerpo rígido sobre b0, ' +
    '11 huesos intactos, altura 1,74 m y reparto intacto.',
);
