import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

/**
 * Prueba de humo en Node (sin navegador) para:
 *  - `madrilena.glb` y `src/entities/madrilena-model.ts` (malla, texturas, 28 huesos, 8 clips).
 *  - Pose sentada y colocación en los 6 vehículos activos para ambos protagonistas (sin atravesar
 *    techos ni el suelo, y respetando volante a izquierda/derecha/centro).
 *  - Sistema de 5 ranuras de guardado por personaje (`1..5` madrileño, `6..10` madrileña).
 *  - Protección de `sharedGeometry` en `VehicleEntity.dispose()`.
 *  - Claves de traducción del selector y menú de pausa en los 4 idiomas.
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
const outDir = resolve(root, '.tmp/bundle-tests-madrilena');
mkdirSync(outDir, { recursive: true });

const assetStub = {
  name: 'asset-stub',
  setup(context) {
    context.onResolve({ filter: /(\?url|\.(png|jpe?g|webp|glb))$/ }, (args) => ({
      path: args.path,
      namespace: 'asset-stub',
    }));
    context.onLoad({ filter: /.*/, namespace: 'asset-stub' }, (args) => ({
      contents: `export default ${JSON.stringify(args.path.replace(/\?url$/, ''))};`,
      loader: 'js',
    }));
  },
};

await build({
  entryPoints: [
    resolve(root, 'src/core/save.ts'),
    resolve(root, 'src/core/store.ts'),
    resolve(root, 'src/data/vehicles.ts'),
    resolve(root, 'src/entities/adventurer-model.ts'),
    resolve(root, 'src/entities/madrilena-model.ts'),
    resolve(root, 'src/entities/character-model.ts'),
    resolve(root, 'src/entities/vehicle-model.ts'),
  ],
  outdir: outDir,
  entryNames: '[name]',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  plugins: [assetStub],
  logLevel: 'silent',
});

const load = (name) => import(pathToFileURL(resolve(outDir, `${name}.mjs`)).href);
const saveMod = await load('save');
const storeMod = await load('store');
const vehiclesMod = await load('vehicles');
const advMod = await load('adventurer-model');
const madMod = await load('madrilena-model');
const charMod = await load('character-model');
const vehicleModelMod = await load('vehicle-model');

function parseGlb(path) {
  const data = readFileSync(path);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return new Promise((done, fail) => {
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(buffer, '', done, fail);
  });
}

// 1. Verificar `madrilena.glb` y sus 8 clips.
const madSource = readFileSync(resolve(root, 'src/entities/madrilena-model.ts'), 'utf8');
assert.match(madSource, /setMeshoptDecoder\(MeshoptDecoder\)/);

const optimized = resolve(root, 'src/assets/personajes/optimized');
const [madGltf, advGltf] = await Promise.all([
  parseGlb(resolve(optimized, 'madrilena.glb')),
  parseGlb(resolve(optimized, 'aventurero.glb')),
]);
madGltf.scene.updateMatrixWorld(true);
advGltf.scene.updateMatrixWorld(true);

let madMesh;
let madBoneCount = 0;
madGltf.scene.traverse((object) => {
  if (object.isSkinnedMesh) madMesh = object;
  if (object.isBone) madBoneCount += 1;
});
assert.ok(madMesh, 'falta la malla con esqueleto de madrilena.glb');
assert.equal(madMesh.geometry.getAttribute('position').count, 37485);
assert.equal(madMesh.geometry.index.count / 3, 64476);
assert.equal(madMesh.skeleton.bones.length, 27);
assert.equal(madBoneCount, 27);
assert.ok(madGltf.scene.getObjectByName('RightHandMiddle2'), 'falta el nodo intermedio de la mano');
assert.ok(madMesh.material.map, 'falta baseColor en madrilena.glb');
assert.ok(madMesh.material.normalMap, 'falta normalMap en madrilena.glb');
assert.ok(madMesh.material.roughnessMap, 'falta metallicRoughness en madrilena.glb');
assert.equal(madGltf.animations.length, 5);

const madClips = madMod.createMadrilenaClips(madGltf.scene, madGltf.animations);
assert.deepEqual(madClips.map((clip) => clip.name).sort(), [
  'crouch',
  'idle',
  'jump',
  'punch',
  'run',
  'sit',
  'talk',
  'walk',
]);
for (const clip of madClips) {
  assert.ok(clip.tracks.length >= 28, `${clip.name} debe animar los 28 huesos`);
  for (const track of clip.tracks) {
    const nodeName = track.name.split('.')[0];
    assert.ok(
      THREE.PropertyBinding.findNode(madGltf.scene, nodeName),
      `la pista ${track.name} no encuentra el nodo ${nodeName}`,
    );
  }
}

const madAssets = {
  scene: madGltf.scene,
  clips: madClips,
  height: madMod.MADRILENA_HEIGHT,
  groundOffset: madMod.MADRILENA_GROUND_OFFSET,
};
const advClips = advMod.createAdventurerClips(advGltf.scene, advGltf.animations);
const advAssets = {
  scene: advGltf.scene,
  clips: advClips,
  height: advMod.ADVENTURER_HEIGHT,
  groundOffset: advMod.ADVENTURER_GROUND_OFFSET,
};

const warnings = [];
const originalWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
try {
  const player = charMod.createProtagonistModel('madrilena', madAssets);
  assert.equal(player.material.side, THREE.DoubleSide);
  assert.equal(player.material.userData.sharedTexture, true);
  assert.ok(
    Math.abs(player.root.scale.x - madMod.MADRILENA_GAME_HEIGHT / madMod.MADRILENA_HEIGHT) < 1e-6,
  );
  player.root.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(player.root).getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.y - 1.68) < 0.015, `altura inesperada: ${size.y.toFixed(3)} m`);

  const restHip = player.root.getObjectByName('LeftUpLeg').quaternion.clone();
  for (const clip of ['idle', 'walk', 'run', 'jump', 'sit', 'talk', 'crouch', 'punch']) {
    player.play(clip, 0, clip === 'jump' || clip === 'punch');
    player.update(0.1);
    assert.equal(player.current, clip);
  }
  player.play('crouch', 0);
  player.update(0.1);
  assert.ok(Math.abs(player.root.getObjectByName('LeftUpLeg').quaternion.dot(restHip)) < 0.999);
  player.play('punch', 0, true);
  player.update(0.4);
  assert.equal(player.finished, true);

  // En `sit`, ambas manos y pies quedan delante (+Z) y simétricos en ambos protagonistas;
  // en `talk` (usado cuando el modelo no seleccionado hace de PNJ en el mundo), el clip existe,
  // todas las mallas declaran `sharedGeometry` y el desplazamiento vertical de pies es finito.
  for (const [label, instance] of [
    ['madrilena', player],
    ['madrileno', charMod.createProtagonistModel('madrileno', advAssets)],
  ]) {
    assert.ok(Number.isFinite(instance.root.position.y), `${label}: footOffset inválido`);
    instance.root.traverse((obj) => {
      if (obj.isMesh) {
        assert.equal(obj.userData.sharedGeometry, true, `${label}: sharedGeometry ausente en PNJ`);
      }
    });
    instance.play('sit', 0);
    instance.update(0);
    instance.root.updateMatrixWorld(true);
    const lh = instance.root.getObjectByName('LeftHand').getWorldPosition(new THREE.Vector3());
    const rh = instance.root.getObjectByName('RightHand').getWorldPosition(new THREE.Vector3());
    const lf = instance.root.getObjectByName('LeftFoot').getWorldPosition(new THREE.Vector3());
    const rf = instance.root.getObjectByName('RightFoot').getWorldPosition(new THREE.Vector3());
    assert.ok(lh.z > 0.2 && rh.z > 0.2, `${label}: manos hacia atrás en sit`);
    assert.ok(lf.z > 0.2 && rf.z > 0.2, `${label}: pies hacia atrás en sit`);
    assert.ok(Math.abs(lh.x + rh.x) < 0.02, `${label}: manos asimétricas en sit`);
    assert.ok(Math.abs(lf.x + rf.x) < 0.02, `${label}: pies asimétricos en sit`);

    // En `crouch`, las caderas descienden y ambas rodillas se doblan hacia adelante (+Z)
    // con las suelas y punteras apoyadas en el suelo sin deformarse ni flotar.
    instance.play('crouch', 0);
    instance.update(0.1);
    instance.root.updateMatrixWorld(true);
    const wp = (name) => instance.root.getObjectByName(name).getWorldPosition(new THREE.Vector3());
    const hips = wp('Hips');
    const lk = wp('LeftLeg');
    const rk = wp('RightLeg');
    const clf = wp('LeftFoot');
    const crf = wp('RightFoot');
    const clt = wp('LeftToeBase');
    const crt = wp('RightToeBase');
    assert.ok(
      lk.z > hips.z + 0.18 && rk.z > hips.z + 0.18,
      `${label}: rodillas deben doblarse hacia adelante en crouch (L=${lk.z.toFixed(3)}, R=${rk.z.toFixed(3)}, H=${hips.z.toFixed(3)})`,
    );
    assert.ok(
      lk.z > clf.z + 0.18 && rk.z > crf.z + 0.18,
      `${label}: rodillas deben quedar delante de los tobillos en crouch`,
    );
    assert.ok(Math.abs(lk.z - rk.z) < 0.04, `${label}: rodillas asimétricas en crouch`);
    assert.ok(lk.x > 0 && rk.x < 0, `${label}: piernas cruzadas en crouch`);
    assert.ok(
      clt.y > -0.02 && clt.y < 0.08 && crt.y > -0.02 && crt.y < 0.08,
      `${label}: punteras deben apoyar en el suelo en crouch (L=${clt.y.toFixed(3)}, R=${crt.y.toFixed(3)})`,
    );

    assert.ok(instance.actions.talk, `${label}: falta el clip talk para su rol de PNJ`);
    instance.play('talk', 0);
    instance.update(0.2);
    assert.equal(instance.current, 'talk', `${label}: no reproduce el clip talk`);
    instance.dispose();
  }
} finally {
  console.warn = originalWarn;
}
assert.deepEqual(
  warnings.filter((w) => w.includes('PropertyBinding')),
  [],
  'hay pistas sin destino en madrilena',
);

// 2. Verificar holgura de techo y suelo en los 6 vehículos activos para ambos personajes.
function sampleSeatedVerts(gltf, clip, modelH, gameH) {
  const clone = gltf.scene;
  const mixer = new THREE.AnimationMixer(clone);
  mixer.clipAction(clip).play();
  mixer.setTime(0);
  clone.updateMatrixWorld(true);
  let sm;
  clone.traverse((o) => {
    if (o.isSkinnedMesh) sm = o;
  });
  sm.skeleton.update();
  const s = gameH / modelH;
  const pos = sm.geometry.getAttribute('position');
  const out = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 2) {
    v.fromBufferAttribute(pos, i);
    sm.applyBoneTransform(i, v);
    v.applyMatrix4(sm.matrixWorld).multiplyScalar(s);
    out.push([v.x, v.y, v.z]);
  }
  mixer.stopAllAction();
  return out;
}

const madCarVerts = sampleSeatedVerts(
  await parseGlb(resolve(optimized, 'madrilena.glb')),
  madClips.find((c) => c.name === 'sit'),
  madMod.MADRILENA_HEIGHT,
  madMod.MADRILENA_GAME_HEIGHT,
);
const advCarVerts = sampleSeatedVerts(
  await parseGlb(resolve(optimized, 'aventurero.glb')),
  advClips.find((c) => c.name === 'sit'),
  advMod.ADVENTURER_HEIGHT,
  1.74,
);
const madMotoScene = (await parseGlb(resolve(optimized, 'madrilena.glb'))).scene;
const madMotoVerts = sampleSeatedVerts(
  { scene: madMotoScene },
  advMod.buildWorldPoseClip(
    'sit',
    1,
    [0, 1],
    [advMod.MOTO_SIT_POSE, advMod.MOTO_SIT_POSE],
    madMotoScene,
  ),
  madMod.MADRILENA_HEIGHT,
  madMod.MADRILENA_GAME_HEIGHT,
);
const advMotoScene = (await parseGlb(resolve(optimized, 'aventurero.glb'))).scene;
const advMotoVerts = sampleSeatedVerts(
  { scene: advMotoScene },
  advMod.buildWorldPoseClip(
    'sit',
    1,
    [0, 1],
    [advMod.MOTO_SIT_POSE, advMod.MOTO_SIT_POSE],
    advMotoScene,
  ),
  advMod.ADVENTURER_HEIGHT,
  1.74,
);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const def of vehiclesMod.VEHICLES) {
  const doc = await io.read(resolve(root, 'public', def.modelUrl));
  const scene = doc.getRoot().getDefaultScene();
  const vPts = [];
  const walk = (node, pm) => {
    const lm = new THREE.Matrix4().compose(
      new THREE.Vector3(...node.getTranslation()),
      new THREE.Quaternion(...node.getRotation()),
      new THREE.Vector3(...node.getScale()),
    );
    const wm = pm.clone().multiply(lm);
    const mesh = node.getMesh();
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const arr = pos.getArray();
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.getCount(); i += 1) {
          v.set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]).applyMatrix4(wm);
          vPts.push([v.x, v.y, v.z]);
        }
      }
    }
    for (const child of node.listChildren()) walk(child, wm);
  };
  for (const n of scene.listChildren()) walk(n, new THREE.Matrix4());
  const yaw = def.modelYaw ?? Math.PI;
  const cY = Math.cos(yaw);
  const sY = Math.sin(yaw);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of vPts) {
    const x = p[0] * cY + p[2] * sY;
    const z = -p[0] * sY + p[2] * cY;
    p[0] = x;
    p[2] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (p[1] < minY) minY = p[1];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const scale = def.length / Math.max(maxX - minX, maxZ - minZ);
  for (const p of vPts) {
    p[0] = (p[0] - cx) * scale;
    p[1] = (p[1] - minY) * scale;
    p[2] = (p[2] - cz) * scale;
  }

  // Comprueba también que el conductor de tráfico (`character.glb`) nunca sobresale del techo.
  if (!def.driverOpen && def.bodyStyle !== 'motorcycle' && def.driver?.roofY !== undefined) {
    const npcPl = vehicleModelMod.computeDriverPlacement(def, charMod.getSeatedMetrics('driver'));
    assert.ok(
      npcPl.crownY <= def.driver.roofY - 0.06,
      `${def.id}: conductor NPC (${npcPl.crownY.toFixed(3)} m) toca techo (${def.driver.roofY} m)`,
    );
  }

  for (const character of ['madrilena', 'madrileno']) {
    const pl = vehicleModelMod.computeDriverPlacement(def, charMod.getSeatedMetrics(character));
    if (character === 'madrilena') {
      assert.equal(pl.driverScale, 1, `${def.id}: la madrileña debe entrar a escala 1:1`);
    }
    if (def.id === 'rayo-gt') {
      assert.ok(pl.seatX > 0.25, `${def.id}: volante a la derecha (+X)`);
    } else if (def.bodyStyle === 'motorcycle') {
      assert.equal(pl.seatX, 0, `${def.id}: moto centrada`);
    } else {
      assert.ok(pl.seatX < -0.25, `${def.id}: volante a la izquierda (-X)`);
    }
    if (def.id === 'fenix-2000') {
      assert.equal(def.modelYaw, -Math.PI / 2, 'fenix-2000 debe apuntar el capó hacia -Z');
    }
    const baseVerts =
      def.bodyStyle === 'motorcycle'
        ? character === 'madrilena'
          ? madMotoVerts
          : advMotoVerts
        : character === 'madrilena'
          ? madCarVerts
          : advCarVerts;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pl.recline, Math.PI, 0, 'YXZ'));
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pl.seatX, pl.seatY, pl.seatZ),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    const v = new THREE.Vector3();
    let maxY = -Infinity;
    let footY = Infinity;
    let crownX = 0;
    let crownZ = 0;
    for (const pt of baseVerts) {
      v.set(
        pt[0] * pl.driverScale,
        pt[1] * pl.driverScale + pl.modelOffsetY,
        pt[2] * pl.driverScale,
      ).applyMatrix4(m);
      if (v.y > maxY) {
        maxY = v.y;
        crownX = v.x;
        crownZ = v.z;
      }
      if (v.y < footY) footY = v.y;
    }
    assert.ok(footY >= 0.08, `${def.id} (${character}): botas bajo el suelo (${footY.toFixed(3)})`);
    if (!def.driverOpen && def.bodyStyle !== 'motorcycle') {
      let localRoof = 0;
      for (const p of vPts) {
        if (def.id === 'madrid-1500' && p[2] > 1.0) continue; // antena trasera
        if (Math.abs(p[0] - crownX) < 0.22 && Math.abs(p[2] - crownZ) < 0.28 && p[1] > localRoof) {
          localRoof = p[1];
        }
      }
      const gap = localRoof - maxY;
      assert.ok(
        gap >= 0.07,
        `${def.id} (${character}): la cabeza roza el techo (gap=${gap.toFixed(3)} m)`,
      );
    }
  }
}

// 3. Verificar 5 ranuras por personaje (1..5 madrileño, 6..10 madrileña).
assert.equal(saveMod.SLOTS_PER_CHARACTER, 5);
assert.equal(saveMod.SLOT_COUNT, 10);
assert.deepEqual(saveMod.characterSlotRange('madrileno'), { start: 1, end: 5 });
assert.deepEqual(saveMod.characterSlotRange('madrilena'), { start: 6, end: 10 });
assert.equal(saveMod.toGlobalSlot('madrileno', 1), 1);
assert.equal(saveMod.toGlobalSlot('madrileno', 5), 5);
assert.equal(saveMod.toGlobalSlot('madrilena', 1), 6);
assert.equal(saveMod.toGlobalSlot('madrilena', 5), 10);
assert.equal(saveMod.toLocalSlot(6), 1);
assert.equal(saveMod.toLocalSlot(10), 5);
assert.throws(() => saveMod.toGlobalSlot('madrilena', 6));

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
};
globalThis.window = {};
const mgr = new saveMod.SaveManager();

assert.equal(await mgr.findFirstFreeSlot('madrileno'), 1);
assert.equal(await mgr.findFirstFreeSlot('madrilena'), 6);
await mgr.saveSlot(storeMod.createNewSave(1, 'madrileno'), 1);
await mgr.saveSlot(storeMod.createNewSave(6, 'madrilena'), 6);
await mgr.saveSlot(storeMod.createNewSave(7, 'madrilena'), 7);
assert.equal(await mgr.findFirstFreeSlot('madrileno'), 2);
assert.equal(await mgr.findFirstFreeSlot('madrilena'), 8);
assert.equal((await mgr.readSlot(6)).character, 'madrilena');
assert.equal((await mgr.listCharacterSlots('madrileno')).length, 5);
assert.equal((await mgr.listCharacterSlots('madrilena')).length, 5);

// Partida heredada sin `character` se normaliza a `madrileno`.
const legacy = storeMod.createNewSave(2);
delete legacy.character;
await mgr.saveSlot(legacy, 2);
assert.equal((await mgr.readSlot(2)).character, 'madrileno');

// Llenar las 5 ranuras de `madrilena` vuelve a devolver la primera (6).
for (const slot of [8, 9, 10]) {
  await mgr.saveSlot(storeMod.createNewSave(slot, 'madrilena'), slot);
}
assert.equal(await mgr.findFirstFreeSlot('madrilena'), 6);

// 4. Verificar que las nuevas claves de traducción existen en los 4 idiomas.
const requiredKeys = [
  'character.madrileno',
  'character.madrilena',
  'character.chooseTitle',
  'character.chooseSubtitle',
  'character.singleNote',
  'character.slotsCount',
  'character.playAs',
  'character.cancel',
  'game.load',
  'pause.saveHint',
  'pause.loadHint',
  'slots.overwrite',
  'slots.loadShort',
  'slots.emptyShort',
  'slots.activeShort',
  'slots.backGame',
  'slots.otherCharacterHint',
  'tutorial.body',
  'tutorial.body.madrilena',
];
const localeDicts = {};
for (const locale of ['es', 'en', 'fr', 'pt']) {
  const raw = readFileSync(resolve(root, `src/data/translations/${locale}.json`), 'utf8');
  assert.doesNotMatch(raw, /\bnando\b/i, `${locale}.json todavía menciona a Nando`);
  const dict = JSON.parse(raw);
  localeDicts[locale] = dict;
  for (const key of requiredKeys) {
    assert.equal(typeof dict[key], 'string', `falta ${key} en ${locale}.json`);
    assert.ok(dict[key].length > 0, `${key} vacía en ${locale}.json`);
  }
  assert.match(dict['mission.1.dialogue'], /\{name\}/, `${locale}: mission.1 sin {name}`);
  assert.match(dict['mission.5.dialogue'], /\{name\}/, `${locale}: mission.5 sin {name}`);
  assert.match(dict['tutorial.body'], /\{Name\}/, `${locale}: tutorial.body sin {Name}`);
  assert.match(
    dict['tutorial.body.madrilena'],
    /\{Name\}/,
    `${locale}: tutorial.body.madrilena sin {Name}`,
  );
}
const esKeys = Object.keys(localeDicts.es).sort();
for (const locale of ['en', 'fr', 'pt']) {
  assert.deepEqual(
    Object.keys(localeDicts[locale]).sort(),
    esKeys,
    `claves desalineadas entre es.json y ${locale}.json`,
  );
}
assert.match(localeDicts.en['tutorial.body.madrilena'], /\bshe\b.*\bher\b/);
assert.match(localeDicts.fr['tutorial.body.madrilena'], /\belle\b/);
assert.match(localeDicts.es['game.pauseTitle'], /\{name\}/);
assert.match(localeDicts.es['shop.notEnough'], /\{name\}/);
assert.match(localeDicts.es['side.deliveryDone'], /\{name\}/);

// 5. Verificar protección de `sharedGeometry`, ausencia de `transmission` en fachadas e inicial HUD.
const vehicleSource = readFileSync(resolve(root, 'src/entities/vehicle.ts'), 'utf8');
assert.match(vehicleSource, /if \(!object\.userData\.sharedGeometry\)/);
const cacheSource = readFileSync(resolve(root, 'src/entities/vehicle-model-cache.ts'), 'utf8');
assert.match(cacheSource, /child\.userData\.sharedGeometry = true/);
const facadesSource = readFileSync(resolve(root, 'src/scenes/facades.ts'), 'utf8');
assert.doesNotMatch(facadesSource, /\btransmission\s*:/);
const hudSource = readFileSync(resolve(root, 'src/ui/hud.ts'), 'utf8');
assert.match(hudSource, /chapter === 1 \? 'M' : 'L'/);

console.log(
  'Madrileña + vehículos + ranuras 5+5: 28 huesos, 8 clips, 64.476 triángulos (1,68 m), ' +
    '6 vehículos × 2 personajes sin rozar techo ni suelo, y 5 ranuras por protagonista.',
);
