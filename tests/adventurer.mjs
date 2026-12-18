import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

/**
 * Prueba de humo del protagonista riggeado en Node, sin navegador.
 *
 * El GLB comprimido lleva tres imágenes embebidas: se instalan los mínimos `self`/`document` que
 * `GLTFLoader` necesita para crear texturas en Node. Así se comprueba el esqueleto real de 22
 * huesos, las siete animaciones del GLB, los tres clips procedurales y que ninguna pista apunta
 * a un hueso inexistente.
 */
globalThis.self = globalThis;
class FakeImage {
  constructor() {
    this.width = 2048;
    this.height = 2048;
    this._load = null;
    this._src = '';
  }
  addEventListener(type, callback) {
    if (type === 'load') this._load = callback;
  }
  removeEventListener() {}
  set crossOrigin(value) {
    this._crossOrigin = value;
  }
  get crossOrigin() {
    return this._crossOrigin;
  }
  set src(value) {
    this._src = value;
    setTimeout(() => this._load?.call(this), 0);
  }
  get src() {
    return this._src;
  }
}
globalThis.document = {
  createElementNS: (_namespace, name) =>
    name === 'img' ? new FakeImage() : { style: {}, getContext: () => null },
};

const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
await MeshoptDecoder.ready;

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

function parseGlb(path, meshopt = false) {
  const data = readFileSync(path);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const loader = new GLTFLoader();
  if (meshopt) loader.setMeshoptDecoder(MeshoptDecoder);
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
  parseGlb(resolve(optimized, 'aventurero.glb'), true),
]);
aventurero.scene.updateMatrixWorld(true);
const bounds = new THREE.Box3().setFromObject(aventurero.scene);
const height = bounds.max.y - bounds.min.y;
const groundOffset = -bounds.min.y;

const clips = adventurerModule.createAdventurerClips(aventurero.scene, aventurero.animations);
assert.deepEqual(
  clips.map((clip) => clip.name).sort(),
  ['crouch', 'idle', 'jump', 'punch', 'run', 'sit', 'talk', 'walk'],
);
let sourceMesh;
aventurero.scene.traverse((object) => {
  if (object.isSkinnedMesh) sourceMesh = object;
});
assert.ok(sourceMesh, 'falta la malla con esqueleto del aventurero');
assert.equal(sourceMesh.geometry.getAttribute('position').count, 45280, 'faltan vértices');
assert.equal(sourceMesh.geometry.index.count / 3, 78190, 'faltan triángulos');
assert.equal(sourceMesh.skeleton.bones.length, 22, 'faltan huesos del rig');
assert.ok(sourceMesh.material.map, 'falta el atlas de color');
assert.ok(sourceMesh.material.normalMap, 'falta el mapa de normales');
assert.equal(aventurero.animations.length, 7, 'faltan clips del GLB riggeado');
for (const clip of clips) {
  assert.ok(clip.tracks.length >= 22, `${clip.name} debe animar los 22 huesos`);
  for (const track of clip.tracks) {
    const nodeName = track.name.split('.')[0];
    assert.ok(
      THREE.PropertyBinding.findNode(aventurero.scene, nodeName),
      `la pista ${track.name} no encuentra el nodo ${nodeName}`,
    );
  }
}

const assets = {
  scene: reparto.scene,
  clips: animaciones.animations,
  texture: new THREE.Texture(),
  adventurer: {
    scene: aventurero.scene,
    clips,
    height,
    groundOffset,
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
  const playerHeight = new THREE.Box3().setFromObject(player.root).getSize(new THREE.Vector3()).y;
  assert.ok(Math.abs(playerHeight - 1.74) < 0.01, `altura inesperada: ${playerHeight.toFixed(2)} m`);

  let playerMesh;
  player.root.traverse((object) => {
    if (object.isSkinnedMesh) playerMesh = object;
  });
  assert.ok(playerMesh, 'falta la malla clonada');
  assert.equal(playerMesh.skeleton.bones.length, 22, 'el clon debe conservar los 22 huesos');
  const rootScale = player.root.scale.x;
  const restLocalSize = new THREE.Box3()
    .setFromBufferAttribute(playerMesh.geometry.getAttribute('position'))
    .getSize(new THREE.Vector3());
  const restPositions = Object.fromEntries(
    ['Hips', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].map(
      (name) => [name, player.root.getObjectByName(name).getWorldPosition(new THREE.Vector3())],
    ),
  );
  const restHip = player.root.getObjectByName('LeftUpLeg').quaternion.clone();
  player.update(0);

  for (const clip of clips) {
    assert.ok(player.actions[clip.name], `falta la acción ${clip.name}`);
    for (const track of clip.tracks) {
      const nodeName = track.name.split('.')[0];
      assert.ok(
        THREE.PropertyBinding.findNode(player.root, nodeName),
        `la pista ${track.name} no engancha con el clon`,
      );
    }
  }
  for (const clip of ['idle', 'walk', 'run', 'jump', 'sit', 'talk', 'crouch', 'punch']) {
    player.play(clip, 0, clip === 'jump' || clip === 'punch');
    player.update(0.12);
    assert.equal(player.current, clip, `no se pudo reproducir ${clip}`);
    assert.ok(
      Math.abs(player.root.scale.x - rootScale) < 1e-6,
      `${clip} no debe cambiar la escala de la raíz`,
    );
    const size = new THREE.Box3()
      .setFromBufferAttribute(playerMesh.geometry.getAttribute('position'))
      .getSize(new THREE.Vector3());
    for (const axis of ['x', 'y', 'z']) {
      assert.ok(
        Math.abs(size[axis] - restLocalSize[axis]) < 1e-6,
        `${clip} altera la geometría local en ${axis}`,
      );
    }
  }
  player.play('crouch', 0);
  player.update(0.12);
  player.root.updateMatrixWorld(true);
  const crouchedHip = player.root.getObjectByName('LeftUpLeg').quaternion;
  assert.ok(
    Math.abs(crouchedHip.dot(restHip)) < 0.999,
    'agacharse debe doblar las piernas del rig',
  );
  const crouchPos = (name) =>
    player.root.getObjectByName(name).getWorldPosition(new THREE.Vector3());
  const cHips = crouchPos('Hips');
  const cLK = crouchPos('LeftLeg');
  const cRK = crouchPos('RightLeg');
  const cLF = crouchPos('LeftFoot');
  const cRF = crouchPos('RightFoot');
  const cLT = crouchPos('LeftToeBase');
  const cRT = crouchPos('RightToeBase');
  assert.ok(
    restPositions.Hips.y - cHips.y > 0.25,
    `las caderas deben bajar al agacharse (${(restPositions.Hips.y - cHips.y).toFixed(3)} m)`,
  );
  assert.ok(
    cLK.z > cHips.z + 0.18 && cRK.z > cHips.z + 0.18,
    'ambas rodillas deben doblarse hacia adelante (+Z) al agacharse',
  );
  assert.ok(
    cLK.z > cLF.z + 0.18 && cRK.z > cRF.z + 0.18,
    'las rodillas deben quedar delante de los tobillos',
  );
  assert.ok(Math.abs(cLK.z - cRK.z) < 0.04, 'las rodillas deben flexionarse de forma simétrica');
  assert.ok(
    Math.abs(cLF.y - restPositions.LeftFoot.y) < 0.03 &&
      Math.abs(cRF.y - restPositions.RightFoot.y) < 0.03 &&
      Math.abs(cLT.y - restPositions.LeftToeBase.y) < 0.03 &&
      Math.abs(cRT.y - restPositions.RightToeBase.y) < 0.03,
    'los pies y punteras deben permanecer apoyados a su altura de reposo',
  );
  player.play('punch', 0, true);
  player.update(0.4);
  assert.equal(player.finished, true, 'el golpe de un solo disparo no termina');
  assert.ok(player.actions.jump.timeScale > 1.5, 'el salto debe acelerarse para cuadrar con la física');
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
  'Aventurero riggeado: 22 huesos, 8 clips (5 del GLB + sit/crouch/punch), ' +
    '78.190 triángulos y 3 texturas, altura 1,74 m y reparto intacto.',
);
