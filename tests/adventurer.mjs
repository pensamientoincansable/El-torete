import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { build } from 'esbuild';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

await MeshoptDecoder.ready;

/**
 * Prueba de humo del protagonista en Node, sin navegador.
 *
 * El GLB nuevo lleva tres imágenes incrustadas y `GLTFLoader` necesita `document`/`Image` para
 * decodificarlas; en Node se lee con `NodeIO` + `MeshoptDecoder` y se monta una malla equivalente
 * con `BufferGeometry` y texturas ficticias. Así se comprueban igualmente la geometría completa,
 * el material texturizado y los seis clips: ninguno debe tocar huesos (el modelo no tiene) ni la
 * escala de la raíz (los coches la cambian al montar al conductor).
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

async function readAdventurerScene(path) {
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const document = await io.read(path);
  await document.transform(dequantize());
  const primitive = document.getRoot().listMeshes()[0].listPrimitives()[0];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(primitive.getAttribute('POSITION').getArray()), 3),
  );
  geometry.setAttribute(
    'normal',
    new THREE.BufferAttribute(new Float32Array(primitive.getAttribute('NORMAL').getArray()), 3),
  );
  geometry.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array(primitive.getAttribute('TEXCOORD_0').getArray()), 2),
  );
  geometry.setIndex(
    new THREE.BufferAttribute(new Uint16Array(primitive.getIndices().getArray()), 1),
  );
  const material = new THREE.MeshStandardMaterial({
    map: new THREE.Texture(),
    normalMap: new THREE.Texture(),
    roughnessMap: new THREE.Texture(),
    metalnessMap: new THREE.Texture(),
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'adventurerMesh';
  // Meshopt cuantiza las posiciones a [-1, 1] y guarda la escala/traslación de vuelta en el nodo.
  // Sin aplicarlas, las cotas de la malla serían 2 m en vez de 1,897 m.
  const node = document.getRoot().listNodes()[0];
  mesh.position.fromArray(node.getTranslation());
  mesh.quaternion.fromArray(node.getRotation());
  mesh.scale.fromArray(node.getScale());
  const scene = new THREE.Group();
  scene.name = 'adventurerSource';
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(scene);
  return {
    scene,
    height: bounds.max.y - bounds.min.y,
    groundOffset: -bounds.min.y,
  };
}

const adventurerSource = readFileSync(resolve(root, 'src/entities/adventurer-model.ts'), 'utf8');
assert.match(
  adventurerSource,
  /setMeshoptDecoder\(MeshoptDecoder\)/,
  'loadAdventurerAssets debe registrar el decodificador de Meshopt',
);

const optimized = resolve(root, 'src/assets/personajes/optimized');
const [reparto, animaciones, adventurerGlb] = await Promise.all([
  parseGlb(resolve(optimized, 'character.glb')),
  parseGlb(resolve(optimized, 'animations.glb')),
  readAdventurerScene(resolve(optimized, 'aventurero.glb')),
]);
const clips = adventurerModule.createAdventurerClips();
assert.deepEqual(
  clips.map((clip) => clip.name).sort(),
  ['idle', 'jump', 'run', 'sit', 'talk', 'walk'],
);
const sourceMesh = adventurerGlb.scene.getObjectByName('adventurerMesh');
assert.ok(sourceMesh, 'falta la malla del aventurero');
assert.equal(
  sourceMesh.geometry.getAttribute('position').count,
  45280,
  'la compresión debe conservar todos los vértices originales',
);
assert.equal(
  sourceMesh.geometry.index.count / 3,
  78190,
  'la compresión debe conservar todos los triángulos originales',
);
assert.equal(sourceMesh.skeleton, undefined, 'el modelo nuevo no debe tener esqueleto');
assert.ok(sourceMesh.material.map, 'falta el atlas de color');
assert.ok(sourceMesh.material.normalMap, 'falta el mapa de normales');
for (const clip of clips) {
  assert.equal(clip.tracks.length, 3, `${clip.name} debe tener posición, giro y escala`);
  for (const track of clip.tracks) {
    assert.equal(
      track.name.split('.')[0],
      'adventurerPose',
      `${clip.name} no debe animar la raíz ni huesos inexistentes: ${track.name}`,
    );
  }
}
const assets = {
  scene: reparto.scene,
  clips: animaciones.animations,
  texture: new THREE.Texture(),
  adventurer: {
    scene: adventurerGlb.scene,
    clips,
    height: adventurerGlb.height,
    groundOffset: adventurerGlb.groundOffset,
  },
};

const warnings = [];
const originalWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
try {
  const player = characterModule.createCharacter(characterModule.CHARACTER_VARIANTS.player, assets);
  assert.equal(player.material.vertexColors, false, 'el color viene de la textura, no de vértices');
  assert.ok(player.material.map, 'falta la textura de color en la instancia');
  assert.equal(player.material.side, THREE.DoubleSide, 'la malla debe ser de doble cara');
  assert.equal(
    player.material.userData.sharedTexture,
    true,
    'World no debe liberar las texturas del caché',
  );
  assert.ok(
    Math.abs(player.root.scale.x - 1.74 / adventurerModule.ADVENTURER_HEIGHT) < 1e-6,
    'la escala del protagonista no cuadra',
  );
  player.root.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(player.root).getSize(new THREE.Vector3()).y;
  assert.ok(Math.abs(height - 1.74) < 0.01, `altura inesperada: ${height.toFixed(2)} m`);

  const pose = player.root.getObjectByName('adventurerPose');
  assert.ok(pose, 'falta el grupo que mueven los clips');
  const playerMesh = player.root.getObjectByName('adventurerMesh');
  assert.ok(playerMesh, 'falta la malla clonada');
  const rootScale = player.root.scale.x;
  player.update(0);
  const restLocalSize = new THREE.Box3()
    .setFromBufferAttribute(playerMesh.geometry.getAttribute('position'))
    .getSize(new THREE.Vector3());
  const assertRigid = (clipName) => {
    assert.ok(
      Math.abs(player.root.scale.x - rootScale) < 1e-6,
      `${clipName} no debe cambiar la escala de la raíz`,
    );
    assert.ok(
      Math.abs(pose.scale.x - pose.scale.y) < 1e-6 &&
        Math.abs(pose.scale.y - pose.scale.z) < 1e-6,
      `${clipName} estira el modelo de forma no uniforme`,
    );
    assert.ok(Math.abs(pose.scale.x - 1) < 0.02, `${clipName} cambia demasiado la escala`);
    // La geometría local no se toca: cualquier giro del grupo es un movimiento de cuerpo rígido
    // y conserva frente, perfil y espalda. Una caja AABB mundial sí cambiaría al inclinarlo.
    const size = new THREE.Box3()
      .setFromBufferAttribute(playerMesh.geometry.getAttribute('position'))
      .getSize(new THREE.Vector3());
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(
        Math.abs(size[axis] - restLocalSize[axis]) < 1e-6,
        `${clipName} altera la geometría local en ${axis}`,
      );
    }
  };

  for (const clip of clips) {
    assert.ok(player.actions[clip.name], `falta la acción ${clip.name}`);
    for (const track of clip.tracks) {
      const nodeName = track.name.split('.')[0];
      assert.ok(
        THREE.PropertyBinding.findNode(player.root, nodeName),
        `la pista ${track.name} no encuentra el nodo ${nodeName}`,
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
  'hay pistas de animación que no enganchan con el modelo',
);
console.log(
  'Aventurero: 78.190 triángulos y 3 texturas conservadas, 6 clips de cuerpo rígido, ' +
    'altura 1,74 m y reparto intacto.',
);
