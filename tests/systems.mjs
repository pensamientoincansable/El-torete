import { existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { setTimeout } from 'node:timers';
import { build } from 'esbuild';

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
    contents: `export { SaveManager, SaveStorageError } from './src/core/save.ts';
      export { logger } from './src/core/logger.ts';
      export { createNewSave, DEFAULT_SETTINGS } from './src/core/store.ts';
      export { GameScene } from './src/scenes/game-scene.ts';
      export { World } from './src/scenes/world.ts';
      export { WORLD_MARKERS } from './src/data/missions.ts';
      export { SERVICE_POINTS } from './src/scenes/city-plan.ts';
      export { PlayerEntity } from './src/entities/player.ts';
      export { VehicleEntity } from './src/entities/vehicle.ts';
      export { VEHICLES } from './src/data/vehicles.ts';
      export { ReputationSystem } from './src/systems/reputation.ts';
      export { EconomySystem } from './src/systems/economy.ts';
      export { MissionSystem } from './src/systems/mission-system.ts';
      export { planTreeSpots } from './src/scenes/tree-plan.ts';
      export { SKY_DAY_ORDER, skyFrameUrls } from './src/scenes/sky-dome.ts';
      export { PANORAMA_URLS, CUBEMAP_URLS } from './src/scenes/sky-frames.ts';
      export {
        CUBE_FACE_ORDER,
        CUBE_FACE_RECTS,
        CUBE_FACE_SIZE,
        faceRect,
        validateAtlas,
      } from './src/scenes/cubemap-faces.ts';
      export { buildFaceCanvas } from './src/scenes/sky-environment.ts';
      export { ROAD_HALF, ROAD_POSITIONS, ROUNDABOUTS } from './src/scenes/city-layout.ts';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  // Los assets de Vite (`?url`) se resuelven como data URLs para poder probar en Node:
  // así `sky-frames.ts` y `trees.ts` reciben cadenas reales en vez de romper el bundle.
  loader: { '.glb': 'dataurl', '.png': 'dataurl' },
});
const {
  SaveManager,
  SaveStorageError,
  logger,
  GameScene,
  World,
  WORLD_MARKERS,
  SERVICE_POINTS,
  DEFAULT_SETTINGS,
  createNewSave,
  PlayerEntity,
  VehicleEntity,
  VEHICLES,
  ReputationSystem,
  EconomySystem,
  MissionSystem,
  planTreeSpots,
  SKY_DAY_ORDER,
  skyFrameUrls,
  PANORAMA_URLS,
  CUBEMAP_URLS,
  CUBE_FACE_ORDER,
  CUBE_FACE_RECTS,
  CUBE_FACE_SIZE,
  faceRect,
  validateAtlas,
  buildFaceCanvas,
  ROAD_HALF,
  ROAD_POSITIONS,
  ROUNDABOUTS,
} = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
globalThis.window = {};
logger.configure('error');
const manager = new SaveManager();
const save = createNewSave(10);
assert.equal(save.tutorialCompleted, false);
assert.equal((await manager.listSlots()).length, 10);
await manager.saveSlot(save, 10);
assert.equal((await manager.readSlot(10)).slot, 10);
assert.equal(await manager.readSlot(11), null);
await assert.rejects(manager.saveSlot(save, 11));

// Varias transacciones seguidas no deben descartar el último saldo.
save.money = 100;
const first = manager.saveSlot(save, 10);
save.money = 60;
const second = manager.saveSlot(save, 10);
await Promise.all([first, second]);
assert.equal((await manager.readSlot(10)).money, 60);
assert.equal((await manager.readQuick()).money, 60);
// Emula una base lenta: las escrituras deben llegar en orden, incluso si la primera tarda más.
const db = new Map();
manager.writeDatabase = async (key, value) => {
  await new Promise((resolve) => setTimeout(resolve, value.money === 40 ? 15 : 0));
  db.set(key, JSON.parse(JSON.stringify(value)));
  return true;
};
manager.readDatabase = async (key) => db.get(key) ?? null;
save.money = 40;
const slow = manager.saveSlot(save, 10);
save.money = 20;
const fast = manager.saveSlot(save, 10);
await Promise.all([slow, fast]);
assert.equal(db.get('10').money, 20);
assert.equal(db.get('quick').money, 20);
assert.equal((await manager.readSlot(10)).money, 20);

// El fallo de ambos almacenes se notifica y no bloquea guardados posteriores.
const brokenStorage = new SaveManager();
const setItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = () => {
  throw new Error('quota');
};
await assert.rejects(brokenStorage.saveSlot(save, 2), SaveStorageError);
await assert.rejects(brokenStorage.saveQuick(save), SaveStorageError);
globalThis.localStorage.setItem = setItem;
await brokenStorage.saveSlot(save, 2);
assert.equal((await brokenStorage.readSlot(2)).money, save.money);

// Si localStorage falla en una escritura y ambas caen en el mismo milisegundo,
// la copia nueva de IndexedDB no debe perder frente a la copia local anterior.
const clockManager = new SaveManager();
const clockDb = new Map();
clockManager.writeDatabase = async (key, value) => {
  clockDb.set(key, value);
  return true;
};
clockManager.readDatabase = async (key) => clockDb.get(key) ?? null;
const realNow = Date.now;
Date.now = () => 1000;
const clockSave = createNewSave(3);
clockSave.money = 100;
await clockManager.saveSlot(clockSave, 3);
globalThis.localStorage.setItem = () => {
  throw new Error('quota');
};
clockSave.money = 30;
await clockManager.saveSlot(clockSave, 3);
globalThis.localStorage.setItem = setItem;
Date.now = realNow;
assert.equal((await clockManager.readSlot(3)).money, 30);

// Tras leer un registro con fecha posterior al reloj actual, el siguiente guardado
// debe seguir siendo más reciente, incluso si falla el respaldo local.
const restartManager = new SaveManager();
restartManager.writeDatabase = clockManager.writeDatabase;
restartManager.readDatabase = clockManager.readDatabase;
Date.now = () => 500;
assert.equal((await restartManager.readSlot(3)).money, 30);
globalThis.localStorage.setItem = () => {
  throw new Error('quota');
};
clockSave.money = 10;
await restartManager.saveSlot(clockSave, 3);
globalThis.localStorage.setItem = setItem;
Date.now = realNow;
assert.equal((await restartManager.readSlot(3)).money, 10);

// Una partida antigua sin campos nuevos sigue siendo válida y no repite el tutorial.
const old = createNewSave(1);
delete old.tutorialCompleted;
delete old.sideJobs;
delete old.vehicleDetails;
await manager.saveSlot(old, 1);
assert.equal((await manager.readSlot(1)).tutorialCompleted, true);

const rep = new ReputationSystem();
const economy = new EconomySystem(rep);
const mission = new MissionSystem(rep);
const story = createNewSave();
assert.equal(mission.interact(story, 'mechanic').status, 'advance');
assert.equal(story.chapter, 2);
assert.equal(economy.buy(story, 'bread'), 'bought');
assert.equal(story.inventory.bread, 1);
assert.ok(story.money < 380);

const player = new PlayerEntity({ x: 0, z: 0, yaw: 0 });
player.jump();
let maxHeight = 0;
for (let i = 0; i < 100; i++) {
  player.move(0.016, { x: 0, z: 0 }, 0, false, () => true);
  maxHeight = Math.max(maxHeight, player.position.y);
}
assert.ok(maxHeight > 0.5 && maxHeight < 1);
assert.ok(player.position.y < 0.001, 'jump returns to ground');
for (let i = 0; i < 30; i++) player.move(0.016, { x: 1, z: 0 }, 0, false, () => false);
assert.equal(player.position.x, 0, 'collision blocks movement');
player.dispose();

const context = new Proxy(
  {},
  {
    get: (_target, key) =>
      key === 'createRadialGradient' || key === 'createLinearGradient'
        ? () => ({ addColorStop() {} })
        : () => {},
    set: () => true,
  },
);
globalThis.document = { createElement: () => ({ getContext: () => context }) };
const car = new VehicleEntity(VEHICLES[0]);
const fuelBefore = car.fuel;
let distance = 0;
for (let i = 0; i < 300; i++) {
  const x = car.position.x;
  const z = car.position.z;
  car.drive(0.05, 1, 0, false, () => true);
  distance += Math.hypot(car.position.x - x, car.position.z - z);
}
assert.ok(distance > 0);
assert.ok(Math.abs(fuelBefore - car.fuel - (distance * car.consumption) / 100000) < 1e-8);
car.fuel = 0;
car.speed = 0;
car.drive(0.05, 1, 0, false, () => true);
assert.equal(car.speed, 0, 'empty tank prevents acceleration');
car.dispose();

// Comprueba el mundo procedimental real, no solo coordenadas aisladas.
const world = new World({ ...DEFAULT_SETTINGS, trafficDensity: 0, pedestrianDensity: 0 });
assert.ok(world.canMoveTo(-34, -39, 0.38), 'the new story spawn is not inside a building');
for (const definition of VEHICLES) {
  if (definition.modelUrl) {
    assert.ok(
      existsSync(join('public', definition.modelUrl)),
      `${definition.id} model file is missing`,
    );
  }
  assert.ok(
    world.canMoveTo(definition.spawn.x, definition.spawn.z, 1),
    `${definition.id} spawn is blocked`,
  );
}
// Búsqueda en la cuadrícula para detectar puntos de misión aislados por edificios.
const start = [-34, -40];
const keyFor = (x, z) => `${x},${z}`;
const visited = new Set([keyFor(...start)]);
const queue = [start];
for (let index = 0; index < queue.length; index++) {
  const [x, z] = queue[index];
  for (const [dx, dz] of [
    [2, 0],
    [-2, 0],
    [0, 2],
    [0, -2],
  ]) {
    const nx = x + dx;
    const nz = z + dz;
    const key = keyFor(nx, nz);
    if (
      Math.abs(nx) > 100 ||
      nz < -98 ||
      nz > 100 ||
      visited.has(key) ||
      !world.canMoveTo(nx, nz, 0.5)
    )
      continue;
    visited.add(key);
    queue.push([nx, nz]);
  }
}
for (const marker of WORLD_MARKERS) {
  let reachable = false;
  for (let dx = -5; dx <= 5 && !reachable; dx++) {
    for (let dz = -5; dz <= 5 && !reachable; dz++) {
      if (
        Math.hypot(dx, dz) <= marker.radius + 1 &&
        world.canMoveTo(marker.x + dx, marker.z + dz, 0.5)
      )
        reachable = true;
    }
  }
  assert.ok(reachable, `${marker.id} must have space for an interaction`);
  assert.ok(
    queue.some(([x, z]) => Math.hypot(marker.x - x, marker.z - z) <= marker.radius + 1),
    `${marker.id} must be reachable from the starting area`,
  );
}

// Prueba de interacción sin WebGL: servicios, salida alternativa y proximidad a un coche.
const scene = Object.create(GameScene.prototype);
// Escena junto a la gasolinera (punto de servicio real), con el coche a 3 m del jugador.
const fuelStop = SERVICE_POINTS.fuel;
const driver = new PlayerEntity({ x: fuelStop.x, z: fuelStop.z, yaw: 0 });
const testCar = new VehicleEntity(VEHICLES[0]);
testCar.position.set(fuelStop.x - 3, 0, fuelStop.z - 3);
// Lado derecho del coche bloqueado; la salida debe hacerse por el izquierdo.
const openMaxX = fuelStop.x - 2;
testCar.setYaw(0);
let choices = [];
let dialogTitle = '';
let saves = 0;
scene.player = driver;
scene.vehicles = [testCar];
scene.activeVehicle = testCar;
scene.save = createNewSave();
scene.save.vehicleStatus[testCar.definition.id] = 'stolen';
scene.save.garage = [{ vehicleId: testCar.definition.id, condition: 1 }];
scene.input = { getBindings: () => ({ interact: 'KeyE', steal: 'KeyF' }) };
scene.i18n = { t: (key) => key };
scene.hud = {
  showToast() {},
  showChoices: (title, _body, items) => {
    dialogTitle = title;
    choices = items;
  },
};
scene.persistQuick = async () => {
  saves++;
  return true;
};
scene.world = {
  nearestMarker: (position) =>
    WORLD_MARKERS.map((marker) => ({
      marker,
      distance: Math.hypot(marker.x - position.x, marker.z - position.z),
    })).sort((a, b) => a.distance - b.distance)[0],
  // El lado derecho está bloqueado; debe probarse el izquierdo.
  canMoveTo: (x) => x <= openMaxX,
  vehicleCollision: () => false,
};
scene.interact();
assert.equal(dialogTitle, 'npc.fuel');
assert.ok(choices.some((choice) => choice.label === 'service.exitVehicle'));
choices.find((choice) => choice.label === 'service.exitVehicle').action();
assert.equal(scene.activeVehicle, null);
assert.ok(driver.position.x < openMaxX, 'can leave through the unblocked side');
assert.ok(saves > 0);

testCar.position.set(SERVICE_POINTS.scrapyard.x - 3, 0, SERVICE_POINTS.scrapyard.z);
scene.activeVehicle = testCar;
scene.interact();
assert.equal(dialogTitle, 'npc.scrapyard');
assert.ok(
  choices.some((choice) => choice.label === 'service.exitVehicle'),
  'scrapyard offers a way out',
);

// Un coche cercano no debe ocultar la interacción del banco si estamos sobre el marcador.
scene.activeVehicle = null;
driver.position.set(SERVICE_POINTS.bank.x, 0, SERVICE_POINTS.bank.z);
testCar.position.set(SERVICE_POINTS.bank.x, 0, SERVICE_POINTS.bank.z + 3);
scene.crateHeld = false;
scene.crate = { position: { distanceTo: () => 100 } };
scene.interact();
assert.equal(dialogTitle, 'npc.bank');

// --- árboles instanciados: fuera de las carreteras y sin invadir parcelas ----------------
const treeSpots = planTreeSpots({
  blocked: [],
  driftContains: () => false,
});
assert.ok(treeSpots.length > 40, `se esperan muchos árboles, hay ${treeSpots.length}`);
for (const spot of treeSpots) {
  assert.ok(
    ROAD_POSITIONS.every((road) => Math.abs(spot.x - road) >= ROAD_HALF),
    `árbol sobre la calzada en x=${spot.x}, z=${spot.z}`,
  );
  assert.ok(
    ROAD_POSITIONS.every((road) => Math.abs(spot.z - road) >= ROAD_HALF),
    `árbol sobre la calzada en x=${spot.x}, z=${spot.z}`,
  );
  for (const roundabout of ROUNDABOUTS) {
    assert.ok(
      Math.hypot(spot.x - roundabout.x, spot.z - roundabout.z) > 8.2,
      'árbol dentro de una rotonda',
    );
  }
  assert.ok(spot.scale > 0.15 && spot.scale < 0.4, 'escala de árbol fuera de rango');
}
// Las copias no se solapan entre sí.
for (let i = 0; i < treeSpots.length; i += 1) {
  for (let j = i + 1; j < treeSpots.length; j += 1) {
    const distance = Math.hypot(
      treeSpots[i].x - treeSpots[j].x,
      treeSpots[i].z - treeSpots[j].z,
    );
    assert.ok(distance >= 2.6, `dos árboles a ${distance.toFixed(2)} m`);
  }
}

// --- ciclo del cielo: las 25 panorámicas se usan una sola vez --------------------------
assert.equal(SKY_DAY_ORDER.length, 25);
assert.deepEqual(
  [...SKY_DAY_ORDER].sort((a, b) => a - b),
  Array.from({ length: 25 }, (_, index) => index + 1),
  'el orden del cielo debe recorrer las 25 imágenes sin repetir',
);


// --- registro de texturas del cielo: 25 URLs reales, sin depender de import.meta.glob ----
// (Con `import.meta.glob` + guarda `typeof`, el registro quedaba vacío en el navegador y el
// cielo solo pintaba el degradado de reserva: un color plano que cambiaba con la hora.)
assert.equal(skyFrameUrls().length, 25, 'la cúpula debe tener las 25 panorámicas');
assert.equal(PANORAMA_URLS.length, 25, 'faltan panorámicas en el registro');
assert.equal(CUBEMAP_URLS.length, 25, 'faltan cubemaps en el registro');
for (const [index, url] of skyFrameUrls().entries()) {
  assert.equal(typeof url, 'string', `la panorámica ${index + 1} no es una URL`);
  assert.ok(url.length > 0, `la panorámica ${index + 1} está vacía`);
  // En Node los assets llegan como data URL; en la build, como /assets/Panorama_Sky_NN-*.png.
  assert.ok(
    url.startsWith('data:') || url.includes('Panorama_Sky_'),
    `la panorámica ${index + 1} no apunta a su asset`,
  );
  for (const frame of SKY_DAY_ORDER) {
    assert.ok(typeof PANORAMA_URLS[frame - 1] === 'string');
  }
}
for (const [index, url] of CUBEMAP_URLS.entries()) {
  assert.ok(
    url.startsWith('data:') || url.includes('Cubemap_Sky_'),
    `la cubemap ${index + 1} no apunta a su asset`,
  );
}

// --- atlas de cubemap: 6 caras de 512 px en un atlas 4x3, sin solapes --------------------
assert.equal(CUBE_FACE_ORDER.length, 6, 'un cubo tiene seis caras');
assert.equal(new Set(CUBE_FACE_ORDER.map((face) => faceRect(face).x + ':' + faceRect(face).y)).size, 6);
for (const face of CUBE_FACE_ORDER) {
  const rect = faceRect(face);
  assert.equal(rect.width, CUBE_FACE_SIZE);
  assert.equal(rect.height, CUBE_FACE_SIZE);
}
assert.deepEqual(validateAtlas(2048, 1536), [], 'el atlas real debe ser 2048x1536');
assert.ok(validateAtlas(2048, 1024).length > 0, 'un atlas mal dimensionado debe avisar');
// Las caras laterales van en la fila central y el cenit/nadir en la columna central.
assert.deepEqual(CUBE_FACE_RECTS.pz, { column: 1, row: 1 });
assert.deepEqual(CUBE_FACE_RECTS.nz, { column: 3, row: 1 });
assert.equal(CUBE_FACE_RECTS.py.row, 0);
assert.equal(CUBE_FACE_RECTS.ny.row, 2);

// --- composición 3x2 de las caras: usa canvas 2D real (Node no lo trae) ------------------
{
  const calls = [];
  class FakeContext {
    set imageSmoothingEnabled(_) {}
    set imageSmoothingQuality(_) {}
    save() {}
    restore() {}
    translate() {}
    rotate(angle) {
      calls.push(['rotate', angle]);
    }
    scale(x, y) {
      calls.push(['scale', x, y]);
    }
    drawImage(_image, sx, sy, sw, sh) {
      calls.push(['draw', sx, sy, sw, sh]);
    }
  }
  globalThis.OffscreenCanvas = class OffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return new FakeContext();
    }
  };
  const composed = buildFaceCanvas({ width: 2048, height: 1536 });
  assert.equal(composed.width, CUBE_FACE_SIZE * 3);
  assert.equal(composed.height, CUBE_FACE_SIZE * 2);
  const draws = calls.filter((call) => call[0] === 'draw');
  assert.equal(draws.length, 6, 'se deben recortar las seis caras');
  const sources = new Set(draws.map((call) => `${call[1]}:${call[2]}`));
  assert.equal(sources.size, 6, 'cada cara sale de una tesela distinta');
  // Giro de +90 grados medido contra la panorámica equivalente.
  assert.ok(calls.some((call) => call[0] === 'rotate' && Math.abs(call[1] - Math.PI / 2) < 1e-9));
  delete globalThis.OffscreenCanvas;
}

world.dispose();
driver.dispose();
testCar.dispose();
console.log(
  'Systems: save recovery, ordering, migration, economy, missions, fuel, map and interactions OK',
);

// --- IBL del cielo: aplica la cubemap de la hora, no reintenta fallos y libera memoria -----
{
  const { SkyEnvironment } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(
        (
          await build({
            stdin: {
              contents: `export { SkyEnvironment } from './src/scenes/sky-environment.ts';`,
              resolveDir: process.cwd(),
              loader: 'ts',
            },
            bundle: true,
            platform: 'node',
            format: 'esm',
            write: false,
            loader: { '.png': 'dataurl' },
          })
        ).outputFiles[0].text,
      ).toString('base64')
  );

  let rendered = 0;
  const disposed = [];
  globalThis.OffscreenCanvas = class OffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return {
        set imageSmoothingEnabled(_) {},
        set imageSmoothingQuality(_) {},
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        scale() {},
        drawImage() {
          rendered += 1;
        },
      };
    }
  };
  // PMREM falso: no hay WebGL en Node, pero la lógica de carga es la misma.
  const createPmrem = () => ({
    compileCubemapShader() {},
    fromCubemap(texture) {
      texture.dispose();
      return { texture: {}, dispose: () => disposed.push('target') };
    },
    dispose() {},
  });

  let decodes = 0;
  const broken = new Set([2]);
  const decode = async (url) => {
    decodes += 1;
    const frame = Number(/(\d+)\.png/.exec(url)?.[1] ?? 1);
    if (broken.has(frame)) throw new Error('cubemap rota a propósito');
    return { width: 2048, height: 1536 };
  };

  const env = new SkyEnvironment({}, { decode, createPmrem, urlFor: (frame) => `cubemap-${frame}.png` });
  assert.equal(env.texture, null, 'sin datos aún no hay textura de entorno');
  env.setFrame(4);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(env.texture, 'la cubemap de la hora debe aplicarse');
  assert.equal(env.frame, 4, 'el entorno debe recordar qué cubemap aplicó');
  // 6 recortes del atlas al lienzo compuesto + 6 recortes de cada celda a su cara.
  assert.equal(rendered, 12, 'se recortan las seis caras del atlas por cubemap');

  // Una cubemap rota no rompe nada y no se reintenta en cada fotograma.
  env.setFrame(2);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const afterFail = decodes;
  env.setFrame(2);
  env.setFrame(2);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(decodes, afterFail, 'una cubemap fallida no debe reintentarse en bucle');
  assert.equal(env.frame, 4, 'sigue aplicado el entorno anterior');

  env.dispose();
  assert.equal(env.texture, null, 'al liberar, el entorno deja de existir');
  assert.ok(disposed.length > 0, 'al liberar se destruyen los mapas prefiltrtados');
  delete globalThis.OffscreenCanvas;
}
