import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { performance } from 'node:perf_hooks';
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
      export { World, companionNpcAssignment } from './src/scenes/world.ts';
      export { WORLD_MARKERS } from './src/data/missions.ts';
      export { SERVICE_POINTS, npcYaw } from './src/scenes/city-plan.ts';
      export { PlayerEntity } from './src/entities/player.ts';
      export { VehicleEntity } from './src/entities/vehicle.ts';
      export { VEHICLES } from './src/data/vehicles.ts';
      export {
        isFullscreenSupported,
        isFullscreenActive,
        enterLandscapeFullscreen,
        exitFullscreen,
        onFullscreenChange,
      } from './src/core/fullscreen.ts';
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
      export {
        ROAD_HALF,
        ROAD_POSITIONS,
        ROAD_WIDTH,
        ROUNDABOUTS,
        RING,
      } from './src/scenes/city-layout.ts';
      export {
        MAP_HALF,
        BUILD_LINE,
        FRONT_GAP,
        SIDEWALK_CENTER,
        SIDEWALK_REACH,
        SIDEWALK_WIDTH,
        fillerBuildings,
        LOTS,
        rectClearOfRoads,
        YARD_BLOCK,
      } from './src/scenes/city-plan.ts';
      export {
        CHARACTER_HEIGHT,
        MODEL_HEIGHT,
        CHARACTER_VARIANTS,
        CHARACTER_REGIONS,
        acquireCharacterAssets,
        releaseCharacterAssets,
        characterAssetsInUse,
      } from './src/entities/character-model.ts';
      export { sidewalkLayout, SIDEWALK_THICKNESS } from './src/scenes/city-plan.ts';
      export { MADRID_JUNCTIONS, MADRID_STREETS, isMadridRoad, validateMadridStreetPlan } from './src/data/madrid-street-plan.ts';
      export { buildHistoricStreetSurfaces } from './src/scenes/street-geometry.ts';
      export { PARKING_LOTS, PARKING_SPOTS } from './src/scenes/parking-lots.ts';
      export { planLampSpots } from './src/scenes/street-lamps.ts';
      export { buildVehicle } from './src/entities/vehicle-model.ts';
      export { roundaboutTreeSpots } from './src/scenes/tree-plan.ts';
      export { batchStaticMeshes } from './src/scenes/static-batch.ts';
      export { bakeVehicleMeshes } from './src/entities/vehicle-bake.ts';
      export { buildSidewalkGraph as buildCrowdGraph } from './src/entities/sidewalk-graph.ts';
      export { CrowdSystem as CrowdSystemForTest } from './src/entities/crowd.ts';
      export { TrafficSignalSystem as TrafficSignalSystemForTest } from './src/scenes/traffic-signals.ts';
      export { trafficLane, obbGap, headingYaw, TRAFFIC_MIN_STREET_WIDTH, HistoricTrafficSystem as HistoricTrafficSystemForTest } from './src/entities/historic-traffic.ts';
      export { GameHud, HOTWIRE_ZONE_WIDTH, HOTWIRE_TOLERANCE, HOTWIRE_NEEDLE_SPEED, hotwireNeedleValue } from './src/ui/hud.ts';
      export { sampleGroundHeight, GROUND_Y, ASPHALT_Y, SIDEWALK_Y, CURB_Y, PARKING_Y, DRIFT_TRACK_Y, ROUNDABOUT_ASPHALT_Y, ROUNDABOUT_ISLAND_Y } from './src/scenes/ground-height.ts';
      export { PARKED_VEHICLE_LAYOUT } from './src/scenes/parking-lots.ts';
      export { baseVehicleId, findVehicleDefinition, vehicleSurfaceHeight } from './src/data/vehicles.ts';
      export { streetJunction } from './src/data/madrid-street-plan.ts';
      export {
        PARK_PLAZAS,
        PLAZA_Y,
        TOWN_HALL_FOUNTAIN,
        TOWN_HALL_MARKER,
        TOWN_HALL_PLAZA,
        EXTERIOR_FOUNTAIN_COLLIDERS,
      } from './src/scenes/park-layout.ts';
      export { BENCH_MIN_ROAD_CLEARANCE, BENCH_SEAT_HEIGHT } from './src/scenes/benches.ts';
      export { circleObbGap, circleObbPush } from './src/core/collision-2d.ts';
      export * as THREE from 'three';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  // Los assets de Vite (`?url`) se resuelven como data URLs para poder probar en Node:
  // así `sky-frames.ts` y `trees.ts` reciben cadenas reales en vez de romper el bundle.
  loader: { '.glb': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
});
const {
  SaveManager,
  SaveStorageError,
  logger,
  GameScene,
  World,
  companionNpcAssignment,
  WORLD_MARKERS,
  SERVICE_POINTS,
  npcYaw,
  DEFAULT_SETTINGS,
  createNewSave,
  PlayerEntity,
  VehicleEntity,
  VEHICLES,
  isFullscreenSupported,
  isFullscreenActive,
  enterLandscapeFullscreen,
  exitFullscreen,
  onFullscreenChange,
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
  THREE,
  roundaboutTreeSpots,
  batchStaticMeshes,
  bakeVehicleMeshes,
  faceRect,
  validateAtlas,
  buildFaceCanvas,
  ROAD_HALF,
  ROAD_POSITIONS,
  buildCrowdGraph,
  CrowdSystemForTest,
  TrafficSignalSystemForTest,
  trafficLane,
  obbGap,
  headingYaw,
  TRAFFIC_MIN_STREET_WIDTH,
  HistoricTrafficSystemForTest,
  GameHud,
  HOTWIRE_ZONE_WIDTH,
  HOTWIRE_TOLERANCE,
  HOTWIRE_NEEDLE_SPEED,
  hotwireNeedleValue,
  sampleGroundHeight,
  GROUND_Y,
  ASPHALT_Y,
  SIDEWALK_Y,
  CURB_Y,
  PARKING_Y,
  DRIFT_TRACK_Y,
  ROUNDABOUT_ASPHALT_Y,
  ROUNDABOUT_ISLAND_Y,
  PARKED_VEHICLE_LAYOUT,
  baseVehicleId,
  findVehicleDefinition,
  vehicleSurfaceHeight,
  streetJunction,
  PARK_PLAZAS,
  PLAZA_Y,
  TOWN_HALL_FOUNTAIN,
  TOWN_HALL_MARKER,
  TOWN_HALL_PLAZA,
  EXTERIOR_FOUNTAIN_COLLIDERS,
  BENCH_MIN_ROAD_CLEARANCE,
  BENCH_SEAT_HEIGHT,
  circleObbGap,
  circleObbPush,
  ROAD_WIDTH,
  ROUNDABOUTS,
  RING,
  MAP_HALF,
  BUILD_LINE,
  FRONT_GAP,
  SIDEWALK_CENTER,
  SIDEWALK_REACH,
  SIDEWALK_WIDTH,
  fillerBuildings,
  LOTS,
  rectClearOfRoads,
  YARD_BLOCK,
  CHARACTER_HEIGHT,
  MODEL_HEIGHT,
  acquireCharacterAssets,
  releaseCharacterAssets,
  characterAssetsInUse,
  CHARACTER_VARIANTS,
  CHARACTER_REGIONS,
  sidewalkLayout,
  SIDEWALK_THICKNESS,
  MADRID_JUNCTIONS,
  MADRID_STREETS,
  isMadridRoad,
  validateMadridStreetPlan,
  buildHistoricStreetSurfaces,
  PARKING_LOTS,
  PARKING_SPOTS,
  planLampSpots,
  buildVehicle,
} = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

assert.deepEqual(
  validateMadridStreetPlan(),
  [],
  'the vector street plan has valid vertex references',
);
for (const roundabout of ROUNDABOUTS) {
  const junction = MADRID_JUNCTIONS.find(
    (candidate) => candidate.x === roundabout.x && candidate.z === roundabout.z,
  );
  assert.ok(junction, `roundabout ${roundabout.x},${roundabout.z} must match a named junction`);
  assert.ok(!junction.signal, `roundabout ${junction.id} cannot also be signal-controlled`);
  assert.ok(
    MADRID_STREETS.filter((route) => route.points.includes(junction.id)).length >= 3,
    `roundabout ${junction.id} needs at least three connecting streets`,
  );
}
assert.equal(LOTS.length, 64, 'lot keys remain stable after physical parcel relocation');
assert.ok(
  rectClearOfRoads({
    x0: YARD_BLOCK.x - 10.35,
    x1: YARD_BLOCK.x + 10.35,
    z0: YARD_BLOCK.z - 10.35,
    z1: YARD_BLOCK.z + 10.35,
  }),
  'scrapyard parcel overlaps a historic street',
);
for (let index = 0; index < LOTS.length; index += 1) {
  const lot = LOTS[index];
  assert.ok(
    rectClearOfRoads({
      x0: lot.x - 4.75,
      x1: lot.x + 4.75,
      z0: lot.z - 4.75,
      z1: lot.z + 4.75,
    }),
    `parcel ${lot.key} overlaps a vector road`,
  );
  for (const other of LOTS.slice(index + 1)) {
    assert.ok(
      Math.abs(lot.x - other.x) >= 10 || Math.abs(lot.z - other.z) >= 10,
      `parcel footprints overlap: ${lot.key} (${lot.x},${lot.z}) and ${other.key} (${other.x},${other.z})`,
    );
  }
}
for (const [service, point] of Object.entries(SERVICE_POINTS)) {
  if (service === 'scrapyard') continue;
  assert.ok(!isMadridRoad(point.x, point.z), `servicio ${service} no debe quedar sobre la calzada`);
}
const streetAdjacency = new Map(MADRID_JUNCTIONS.map(({ id }) => [id, new Set()]));
for (const street of MADRID_STREETS) {
  for (let index = 1; index < street.points.length; index += 1) {
    streetAdjacency.get(street.points[index - 1]).add(street.points[index]);
    streetAdjacency.get(street.points[index]).add(street.points[index - 1]);
  }
}
const connectedStreetNodes = new Set();
const streetQueue = [MADRID_JUNCTIONS[0].id];
while (streetQueue.length) {
  const current = streetQueue.shift();
  if (connectedStreetNodes.has(current)) continue;
  connectedStreetNodes.add(current);
  streetQueue.push(...streetAdjacency.get(current));
}
assert.equal(
  connectedStreetNodes.size,
  MADRID_JUNCTIONS.length,
  'Madrid street graph is connected',
);
assert.ok(
  MADRID_STREETS.some((street) => street.points.length > 2),
  'plan includes bent streets',
);
const historicSurfaces = buildHistoricStreetSurfaces({
  asphalt: new THREE.MeshBasicMaterial(),
  sidewalk: new THREE.MeshBasicMaterial(),
  curb: new THREE.MeshBasicMaterial(),
});
assert.ok(
  historicSurfaces.children.length > 0 && historicSurfaces.children.length < 300,
  'calzada, bordillos y aceras deben generarse como superficies fusionadas y acotadas',
);
assert.ok(historicSurfaces.children.every((mesh) => mesh.userData.streetSurface));
historicSurfaces.updateMatrixWorld(true);
// Comprobar la superficie visible, no solo la distancia al eje lógico de la calle.
const probe = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
const asphalt = historicSurfaces.children[0].material;
for (const street of MADRID_STREETS) {
  const { points } = trafficLane(street);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.5);
    for (let j = 0; j < steps; j++) {
      const x = a.x + ((b.x - a.x) * j) / steps;
      const z = a.z + ((b.z - a.z) * j) / steps;
      const distance = Math.min(...ROUNDABOUTS.map((r) => Math.hypot(r.x - x, r.z - z)));
      const location = `${street.id} (${x.toFixed(2)}, ${z.toFixed(2)})`;
      assert.ok(distance > RING.inner + 1, `Ruta sobre jardín: ${location}`);
      probe.ray.origin.set(x, 2, z);
      const [hit] = probe.intersectObjects(historicSurfaces.children, false);
      // El asfalto circular se monta aparte en buildRoundabouts.
      if (!hit && distance < RING.outer) continue;
      assert.ok(hit?.object.material === asphalt, `Calzada tapada o ausente: ${location}`);
    }
  }
}
const firstHistoricRoadBounds = new THREE.Box3().setFromObject(historicSurfaces.children[0]);
assert.ok(
  firstHistoricRoadBounds.max.z > 0,
  'las calzadas deben conservar el signo Z del plan vectorial (no espejarse al rotar ShapeGeometry)',
);
const lampSpots = planLampSpots();
assert.ok(lampSpots.length >= 30, 'el plan vectorial debe mantener farolas en las calles');
assert.ok(
  lampSpots.every((spot) => !isMadridRoad(spot.x, spot.z)),
  'farola colocada sobre calzada',
);
for (let i = 0; i < lampSpots.length; i += 1) {
  for (let j = i + 1; j < lampSpots.length; j += 1) {
    const gap = Math.hypot(lampSpots[i].x - lampSpots[j].x, lampSpots[i].z - lampSpots[j].z);
    assert.ok(gap >= 9.9, `farolas demasiado juntas (${gap.toFixed(2)} m)`);
  }
}

assert.equal(PARKING_LOTS.length, 4, 'deben existir cuatro aparcamientos');
assert.equal(PARKING_SPOTS.length, 16, 'cada aparcamiento debe tener cuatro plazas');
assert.equal(new Set(PARKING_SPOTS.map((spot) => `${spot.x},${spot.z}`)).size, 16);

assert.equal(
  VEHICLES.length,
  6,
  'solo se publican modelos texturizados incluidos en el repositorio',
);
assert.ok(
  VEHICLES.every((vehicle) => vehicle.modelUrl),
  'ningún vehículo jugable es low-poly sin asset',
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
assert.ok(maxHeight > 1.2 && maxHeight < 1.65, `salto esperado ~1,40 m (actual: ${maxHeight.toFixed(2)})`);
assert.ok(player.position.y < 0.001, 'jump returns to ground');
// Un segundo salto en el aire no debe reiniciar el vuelo.
player.jump();
for (let i = 0; i < 3; i++) player.move(0.016, { x: 0, z: 0 }, 0, false, () => true);
player.jump();
let doubleJump = 0;
for (let i = 0; i < 120; i++) {
  player.move(0.016, { x: 0, z: 0 }, 0, false, () => true);
  doubleJump = Math.max(doubleJump, player.position.y);
}
assert.ok(doubleJump < 1.65, 'no se puede saltar dos veces en el aire');
// Y tras aterrizar se puede volver a saltar.
player.jump();
let secondJump = 0;
for (let i = 0; i < 100; i++) {
  player.move(0.016, { x: 0, z: 0 }, 0, false, () => true);
  secondJump = Math.max(secondJump, player.position.y);
}
assert.ok(secondJump > 0.5, 'se vuelve a saltar tras aterrizar');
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
    `${marker.id} must be reachable from the starting area: ${marker.x}, ${marker.z}`,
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
// Las cuatro rotondas ajardinadas llevan su árbol en el centro de la isla: es el único punto del
// plano que cae sobre una calle por definición, así que se comprueba aparte y con su propio radio.
const treeSpots = planTreeSpots({
  blocked: [],
  driftContains: () => false,
});
assert.ok(treeSpots.length > 40, `se esperan muchos árboles, hay ${treeSpots.length}`);
for (const spot of treeSpots) {
  const isRoundaboutTree = ROUNDABOUTS.some(
    (roundabout) =>
      roundabout.kind === 'garden' &&
      Math.hypot(spot.x - roundabout.x, spot.z - roundabout.z) < 0.01,
  );
  if (isRoundaboutTree) {
    // El árbol de la isla: copa de 2,3 m de radio dentro del anillo (radio libre 3,55 m).
    assert.ok(spot.scale * 27.46 * 0.34 < 3.4, 'la copa del árbol de rotonda invade el anillo');
    continue;
  }
  assert.ok(!isMadridRoad(spot.x, spot.z), `árbol sobre la calzada en x=${spot.x}, z=${spot.z}`);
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
    const distance = Math.hypot(treeSpots[i].x - treeSpots[j].x, treeSpots[i].z - treeSpots[j].z);
    assert.ok(distance >= 2.6, `dos árboles a ${distance.toFixed(2)} m`);
  }
}

// --- aceras lisas y proporciones coherentes entre calle, acera, edificio y peatón ---------
// La acera es una losa continua de 2,2 m: calzada (±4,75) + acera llega justo al límite de
// edificación, sin franjas intermedias ni junquillos que dibujar.
assert.ok(
  SIDEWALK_WIDTH >= 2.2 && SIDEWALK_WIDTH <= 2.6,
  `la acera debe medir entre 2,2 y 2,6 m y mide ${SIDEWALK_WIDTH}`,
);
assert.equal(ROAD_WIDTH, ROAD_HALF * 2, 'la calzada debe medir el doble de su semianchura');
assert.ok(
  Math.abs(ROAD_HALF + SIDEWALK_WIDTH - BUILD_LINE) < 0.001,
  `calzada + acera (${(ROAD_HALF + SIDEWALK_WIDTH).toFixed(2)}) debe llegar al límite de edificación (${BUILD_LINE})`,
);
assert.ok(
  Math.abs(SIDEWALK_CENTER - (ROAD_HALF + SIDEWALK_WIDTH / 2)) < 0.001,
  'el centro de la acera debe caer en mitad de la losa',
);
// El punto de servicio (donde se coloca el jugador) sigue dentro de la acera, con sitio.
assert.ok(
  SIDEWALK_REACH > 0 && SIDEWALK_REACH < SIDEWALK_WIDTH,
  `el punto de servicio (${SIDEWALK_REACH.toFixed(2)} m) debe quedar dentro de la acera`,
);
assert.ok(FRONT_GAP >= 0 && FRONT_GAP <= 0.3, 'los edificios no se retranquean de la acera');

// Proporciones: un peatón mide 1,74 m, de modo que una planta (2,9 m) le dobla en altura.
// El modelo se mide como el juego lo escala (altura de la variante / altura del GLB), no con una
// caja de muñeco procedural: el personaje es ahora la malla real del repositorio.
assert.equal(CHARACTER_HEIGHT, 1.74, `el peatón debe medir 1,74 m (mide ${CHARACTER_HEIGHT})`);
assert.ok(
  MODEL_HEIGHT > 4 && MODEL_HEIGHT < 5.2,
  `el modelo original debe medir ~4,87 (mide ${MODEL_HEIGHT})`,
);
for (const [id, variant] of Object.entries(CHARACTER_VARIANTS)) {
  const scale = variant.height / MODEL_HEIGHT;
  assert.ok(
    variant.height >= 1.6 && variant.height <= 1.85,
    `la variante ${id} mide ${variant.height} m`,
  );
  // A 1,74 m de alto, el personaje mide 0,55 m de ancho en T: cabe en una acera de 2,2 m.
  assert.ok(
    scale * 1.7 < 0.9,
    `la variante ${id} sería demasiado ancha (${(scale * 1.7).toFixed(2)} m)`,
  );
}
assert.deepEqual([...CHARACTER_REGIONS], ['head', 'torso', 'legs']);
// Los edificios de relleno: entre 3 y 6 plantas de 2,9 m, y nunca por debajo de 2 plantas.
const fillers = fillerBuildings();
assert.ok(fillers.length > 10, 'debería haber edificios de relleno');
for (const building of fillers) {
  assert.ok(
    building.height >= 2.9 * 3 - 0.05 && building.height <= 2.9 * 6 + 0.05,
    `altura de edificio fuera de rango: ${building.height}`,
  );
  assert.ok(
    building.height / 2.9 >= 2.5,
    `el edificio de ${building.height} m no llega ni a tres plantas`,
  );
  assert.ok(building.width < 9.5 && building.depth < 9.5, 'huella de edificio demasiado grande');
  assert.ok(
    rectClearOfRoads({
      x0: building.x - building.width / 2,
      x1: building.x + building.width / 2,
      z0: building.z - building.depth / 2,
      z1: building.z + building.depth / 2,
    }),
    `edificio de relleno invade una calle: ${building.x}, ${building.z}`,
  );
}

// --- trazado de aceras: sin solapes, sin pisar la calzada y sin huecos -------------------
// (Antes cada acera era una caja continua de 220 m y se cruzaba con su perpendicular en cada
// cruce: 388 pares de losas solapadas a la misma altura, es decir z-fighting, y acera flotando
// sobre el asfalto. Y al cortarlas sin más, los cruces se quedaban sin acera.)
const layout = sidewalkLayout();
const walks = layout.filter((slab) => slab.kind === 'walk');
const curbs = layout.filter((slab) => slab.kind === 'curb');
assert.ok(walks.length > 100 && curbs.length > 100, 'el trazado de aceras está vacío');
for (let i = 0; i < walks.length; i += 1) {
  for (let j = i + 1; j < walks.length; j += 1) {
    const a = walks[i];
    const b = walks[j];
    const overlapX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const overlapZ = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
    assert.ok(
      !(overlapX > 0.01 && overlapZ > 0.01),
      `dos losas de acera se solapan en (${a.x0.toFixed(1)}, ${a.z0.toFixed(1)})`,
    );
  }
}
const covered = (x, z) =>
  walks.some(
    (slab) =>
      x >= slab.x0 - 1e-6 && x <= slab.x1 + 1e-6 && z >= slab.z0 - 1e-6 && z <= slab.z1 + 1e-6,
  );
// Toda la superficie de acera tiene que estar cubierta: el anillo de ROAD_HALF a la línea de
// fachada alrededor de cada calle, salvo la parte que es calzada de una calle transversal (los
// cruces). Antes las losas se cortaban en seco y los 20 cruces se quedaban con un hueco de
// acera de 7 m por el que se veía el vacío bajo el asfalto.
const nearest = (value) => Math.min(...ROAD_POSITIONS.map((road) => Math.abs(value - road)));
const onRoad = (x, z) => nearest(x) <= ROAD_HALF || nearest(z) <= ROAD_HALF;
const inWalkRing = (x, z) => nearest(x) <= BUILD_LINE || nearest(z) <= BUILD_LINE;
let checked = 0;
for (let x = -MAP_HALF + 0.25; x <= MAP_HALF; x += 0.5) {
  for (let z = -MAP_HALF + 0.25; z <= MAP_HALF; z += 0.5) {
    if (!inWalkRing(x, z) || onRoad(x, z)) continue;
    checked += 1;
    assert.ok(covered(x, z), `falta la acera en (${x.toFixed(1)}, ${z.toFixed(1)})`);
  }
}
assert.ok(checked > 2000, `la comprobación de cobertura no ha mirado nada (${checked})`);
console.log(`Aceras: ${walks.length} losas, ${checked} puntos de cobertura sin huecos.`);

// Ninguna losa de acera invade la calzada: el asfalto de cada calle ocupa una banda de
// ROAD_HALF a cada lado de su eje, así que una losa no puede solaparse con esa banda en su eje.
for (const slab of walks) {
  for (const road of ROAD_POSITIONS) {
    const overlapX = Math.min(slab.x1, road + ROAD_HALF) - Math.max(slab.x0, road - ROAD_HALF);
    const overlapZ = Math.min(slab.z1, road + ROAD_HALF) - Math.max(slab.z0, road - ROAD_HALF);
    assert.ok(
      overlapX <= 0.02 && overlapZ <= 0.02,
      `la losa en (${slab.x0.toFixed(1)}, ${slab.z0.toFixed(1)}) invade la calzada de ${road}`,
    );
  }
}
// La losa y el bordillo acaban a la misma cota: la acera es una superficie, no un escalón.
assert.equal(SIDEWALK_THICKNESS, 0.14, 'el grosor de la losa debe igualar la altura del bordillo');

// --- el conductor de un coche: ancla en el asiento y hueco bajo el techo ----------------
// El conductor es el personaje real con el clip `sit`. Su ancla existe desde que se construye el
// coche (aunque el modelo llegue después) y se apoya en la cadera, no en los pies: si se anclara
// en los pies, el cuerpo quedaría de pie a través del techo.
{
  const built = buildVehicle(VEHICLES[0], true);
  assert.ok(built.driver, 'el coche debe llevar conductor');
  assert.ok(built.driver.root.parent, 'el ancla del conductor debe colgar del coche');
  assert.equal(built.driver.character, null, 'el personaje llega después (carga en segundo plano)');
  // El ancla se apoya en la cadera (~1,14 m en el modelo a escala 1) y el asiento queda por
  // encima del suelo y por debajo del techo. Se comprueba contra la caja real del coche.
  const carBox = new THREE.Box3().setFromObject(built.group);
  const chest = built.driver.root.position.y + 1.14 * 0.5;
  assert.ok(chest > 0.5, `el pecho del conductor queda a ${chest.toFixed(2)} m`);
  assert.ok(
    chest < carBox.max.y + 0.4,
    `el conductor asoma por encima del techo (${chest.toFixed(2)} > ${carBox.max.y.toFixed(2)})`,
  );
  assert.ok(Math.abs(built.driver.root.position.x) < 0.5, 'el conductor debe ir centrado');
  // Sin conductor no hay ninguna malla nueva colgando del coche.
  let driverMeshes = 0;
  built.driver.root.traverse((object) => {
    if (object.isMesh) driverMeshes += 1;
  });
  assert.equal(driverMeshes, 0, 'el ancla vacía no debe traer mallas');
}

// --- fusión estática: menos llamadas de dibujo sin perder geometría ----------------------
// Un cubo compartido, varias mallas con el mismo material y una malla marcada como dinámica.
{
  const root = new THREE.Group();
  const shared = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0x6d6a63 });
  const vertex = [0, 1, 2];
  for (let index = 0; index < 12; index += 1) {
    const mesh = new THREE.Mesh(shared, material);
    mesh.position.set(index, 0, 0);
    root.add(mesh);
  }
  const animated = new THREE.Group();
  animated.userData.dynamic = true;
  const spinning = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  animated.add(spinning);
  root.add(animated);
  // Materiales con el mismo aspecto pero creados por separado también se funden.
  for (let index = 0; index < 6; index += 1) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xc94641 + index }),
    );
    mesh.position.set(0, 2, index);
    root.add(mesh);
  }
  const meshesBefore = (() => {
    let count = 0;
    root.traverse((object) => {
      if (object.isMesh) count += 1;
    });
    return count;
  })();
  assert.equal(meshesBefore, 19, 'escenario de prueba mal montado');
  const result = batchStaticMeshes(root);
  let meshesAfter = 0;
  let verticesAfter = 0;
  root.traverse((object) => {
    if (!object.isMesh) return;
    meshesAfter += 1;
    verticesAfter += object.geometry.attributes.position.count;
  });
  assert.ok(result.merged >= 12, `deberían fusionarse las 12 cajas iguales (${result.merged})`);
  assert.ok(meshesAfter < 6, `quedan demasiadas mallas tras fusionar: ${meshesAfter}`);
  // La malla dinámica sigue siendo suya y no se ha horneado.
  assert.equal(spinning.parent, animated, 'una malla dinámica no debe fusionarse');
  assert.ok(animated.children.includes(spinning));
  // No se pierde ni un vértice: cada caja aporta 24 vértices (indexada) o 36 sin índice.
  assert.ok(verticesAfter >= 8 * 24 + 6 * 24, `se han perdido vértices: ${verticesAfter}`);
  assert.ok(verticesAfter <= 19 * 36, `hay vértices de más: ${verticesAfter}`);
  root.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    object.material.dispose();
  });
  void vertex;
}

// --- horno de vehículos: un coche completo cabe en unas pocas llamadas --------------------
{
  const body = new THREE.Group();
  const surfaces = [
    new THREE.MeshPhysicalMaterial({
      color: 0xc83e3b,
      roughness: 0.3,
      metalness: 0.24,
      clearcoat: 0.82,
    }),
    new THREE.MeshPhysicalMaterial({
      color: 0x222222,
      roughness: 0.4,
      metalness: 0.2,
      clearcoat: 0.45,
    }),
    new THREE.MeshPhysicalMaterial({ color: 0xb9b9b1, roughness: 0.28, metalness: 0.76 }),
    new THREE.MeshPhysicalMaterial({ color: 0x202326, roughness: 0.76, metalness: 0.18 }),
  ];
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  for (const surface of surfaces) {
    for (let copy = 0; copy < 2; copy += 1) {
      const mesh = new THREE.Mesh(geometry, surface);
      mesh.position.set(copy, 0, 0);
      body.add(mesh);
    }
  }
  // Un material repintable en caliente (carrocería) no debe hornearse: `setPaint` espera poder
  // cambiar su color. El resto, sí.
  const repaintable = surfaces[0];
  const before = body.children.length;
  bakeVehicleMeshes(body, { preserve: [repaintable] });
  const meshes = body.children.filter((child) => child.isMesh);
  assert.ok(meshes.length < before, `el horno no ha reducido nada: ${meshes.length}/${before}`);
  for (const mesh of meshes) {
    if (mesh.material === repaintable) continue;
    assert.ok(mesh.material.vertexColors, 'el color debe quedar en los vértices');
    assert.ok(mesh.geometry.attributes.color, 'falta el atributo de color');
  }
  // La carrocería repintable sobrevive y sigue pudiendo cambiar de color.
  const paintMeshes = meshes.filter((mesh) => mesh.material === repaintable);
  assert.ok(paintMeshes.length > 0, 'la carrocería repintable ha desaparecido');
  repaintable.color.setHex(0x00ff00);
  assert.equal(paintMeshes[0].material.color.getHex(), 0x00ff00);
  body.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    object.material.dispose();
  });
  geometry.dispose();
  surfaces.forEach((surface) => surface.dispose());
}

// --- ninguna rotonda ajardinada conserva árbol poligonal: usan el modelo GLB -------------
// (Antes cada jardinera llevaba un cilindro + una copa icosaédrica hechos a mano.)
const roundaboutTrees = roundaboutTreeSpots();
void roundaboutTrees;
const gardenRoundabouts = ROUNDABOUTS.filter((roundabout) => roundabout.kind === 'garden');
assert.equal(
  roundaboutTrees.length,
  gardenRoundabouts.length,
  'cada rotonda ajardinada debe tener su árbol GLB',
);
for (const [index, roundabout] of gardenRoundabouts.entries()) {
  const spot = roundaboutTrees[index];
  assert.equal(spot.x, roundabout.x, 'el árbol debe estar en el centro de la isla');
  assert.equal(spot.z, roundabout.z, 'el árbol debe estar en el centro de la isla');
  assert.ok(spot.scale > 0.15 && spot.scale < 0.4, 'la escala debe ser la de la calle');
  assert.ok(new Set(roundaboutTrees.map((entry) => entry.yaw)).size > 1, 'giros distintos');
  // Y el reparto real del mundo debe incluir esos puntos: no basta con calcularlos.
  assert.ok(
    treeSpots.some((entry) => entry.x === roundabout.x && entry.z === roundabout.z),
    `la rotonda (${roundabout.x}, ${roundabout.z}) se ha quedado sin árbol`,
  );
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
assert.equal(
  new Set(CUBE_FACE_ORDER.map((face) => faceRect(face).x + ':' + faceRect(face).y)).size,
  6,
);
for (const face of CUBE_FACE_ORDER) {
  const rect = faceRect(face);
  assert.equal(rect.width, CUBE_FACE_SIZE);
  assert.equal(rect.height, CUBE_FACE_SIZE);
}
assert.deepEqual(validateAtlas(2048, 1536), [], 'el atlas original debe ser 2048x1536');
// El juego sirve una copia a la mitad: el mismo código de recorte debe servir para ella.
assert.deepEqual(validateAtlas(1024, 768), [], 'la copia servida (1024x768) también es válida');
assert.ok(validateAtlas(2048, 1024).length > 0, 'un atlas mal dimensionado debe avisar');
assert.ok(validateAtlas(1001, 750).length > 0, 'un atlas que no es rejilla entera debe avisar');
// Los recortes de la copia caen justo en la mitad de los del original.
for (const face of CUBE_FACE_ORDER) {
  const full = faceRect(face);
  const half = faceRect(face, 1024, 768);
  assert.equal(half.x, full.x / 2);
  assert.equal(half.y, full.y / 2);
  assert.equal(half.width, full.width / 2);
  assert.equal(half.height, full.height / 2);
}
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

  // El atlas se sirve a la mitad (1 024×768): el recorte debe usar el tamaño de la imagen
  // cargada, no el del original. Con el tamaño fijo de 2 048×1 536, cada cara se pedía a 512 px
  // desde una posición del doble de escala y se salía de la imagen.
  calls.length = 0;
  buildFaceCanvas({ width: 1024, height: 768 }, 1024, 768);
  const halfDraws = calls.filter((call) => call[0] === 'draw');
  assert.equal(halfDraws.length, 6);
  for (const [, sx, sy, sw, sh] of halfDraws) {
    assert.ok(sx >= 0 && sy >= 0 && sx + sw <= 1024 && sy + sh <= 768, 'recorte dentro del atlas');
    assert.equal(sw, 256, 'con el atlas a la mitad, cada tesela mide 256 px');
  }
  // Y las dos tablas (original y mitad) reparten las caras en las mismas celdas relativas.
  assert.equal(faceRect('px', 1024, 768).x / 1024, faceRect('px').x / 2048);
  delete globalThis.OffscreenCanvas;
}

// El modelo no seleccionado por el jugador encarna a Carmen (femenino) o a Lolo (masculino).
assert.deepEqual(
  companionNpcAssignment('madrileno'),
  { marker: 'neighbor', character: 'madrilena' },
  'si el jugador elige madrileño, la madrileña debe ir en Carmen (neighbor)',
);
assert.deepEqual(
  companionNpcAssignment('madrilena'),
  { marker: 'mechanic', character: 'madrileno' },
  'si el jugador elige madrileña, el madrileño debe ir en Lolo (mechanic)',
);
assert.deepEqual(world.companionNpc, { marker: 'neighbor', character: 'madrilena' });
for (const marker of ['neighbor', 'mechanic']) {
  const spot = SERVICE_POINTS[marker];
  assert.ok(spot, `falta SERVICE_POINTS.${marker}`);
  const groundY = sampleGroundHeight(spot.x, spot.z);
  assert.ok(
    Number.isFinite(groundY) && groundY >= GROUND_Y && groundY <= SIDEWALK_Y,
    `el punto de ${marker} debe apoyar sobre una superficie transitable (actual: ${groundY})`,
  );
  assert.equal(world.groundHeightAt(spot.x, spot.z), groundY);
  assert.equal(world.canMoveTo(spot.x, spot.z, 0.3), true, `${marker} no debe quedar dentro de un edificio`);
  const yaw = npcYaw(marker);
  assert.equal(
    world.canMoveTo(spot.x + Math.sin(yaw) * 0.9, spot.z + Math.cos(yaw) * 0.9, 0.25),
    true,
    `${marker} debe mirar hacia la calle, no hacia la fachada`,
  );
}

world.dispose();
// Ciclo menú → partida → menú → partida: el segundo mundo debe encontrar los assets vivos. El
// bug original soltaba la textura del personaje en el primer `dispose`, y el segundo mundo se
// quedaba con personajes sin textura (y un aviso de GL a mitad de partida).
assert.equal(characterAssetsInUse(), 0, 'el primer mundo suelta su retención al cerrarse');
{
  const second = new World(
    { ...DEFAULT_SETTINGS, trafficDensity: 0, pedestrianDensity: 0 },
    'madrilena',
  );
  assert.deepEqual(second.companionNpc, { marker: 'mechanic', character: 'madrileno' });
  assert.equal(characterAssetsInUse(), 1, 'el segundo mundo retiene los assets mientras vive');
  second.dispose();
  assert.equal(characterAssetsInUse(), 0, 'y los suelta al cerrarse');
}
driver.dispose();
testCar.dispose();
console.log(
  'Systems: save recovery, ordering, migration, economy, missions, fuel, map and interactions OK',
);

// --- Pantalla completa en horizontal ---------------------------------------------------------
// La opción vive en Ajustes (no en la barra del HUD, donde el pulgar pulsaba el joystick sin
// querer). Se prueba sin navegador: se simulan `document` y `screen` y se comprueba el contrato
// —pide pantalla completa, pide orientación, y si el bloqueo de orientación no existe no rompe—
{
  const calls = [];
  let active = null;
  let orientationAvailable = true;
  globalThis.document = {
    documentElement: {
      requestFullscreen: async () => {
        calls.push('request');
        active = globalThis.document.documentElement;
      },
    },
    exitFullscreen: async () => {
      calls.push('exit');
      active = null;
    },
    get fullscreenElement() {
      return active;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  // `screen` se reconstruye cuando cambia la disponibilidad: con el objeto de antes, el
  // `orientation` quedaba fijado al valor inicial y la segunda parte medía lo mismo que la primera.
  const screenWithOrientation = () => {
    globalThis.screen = {
      orientation: orientationAvailable
        ? {
            lock: async (value) => {
              calls.push(`lock:${value}`);
            },
            unlock: () => calls.push('unlock'),
          }
        : undefined,
    };
  };
  screenWithOrientation();

  assert.equal(isFullscreenSupported(), true, 'con requestFullscreen se ofrece la opción');
  assert.equal(isFullscreenActive(), false, 'al empezar no hay pantalla completa');

  assert.equal(await enterLandscapeFullscreen(), true, 'pide pantalla completa');
  assert.deepEqual(
    calls,
    ['request', 'lock:landscape'],
    'pide pantalla completa y gira a apaisado',
  );
  assert.equal(isFullscreenActive(), true, 'el navegador queda a pantalla completa');

  calls.length = 0;
  await exitFullscreen();
  assert.deepEqual(calls, ['unlock', 'exit'], 'sale y suelta la orientación');

  // Navegador sin bloqueo de orientación (iOS): la pantalla completa funciona igual.
  calls.length = 0;
  orientationAvailable = false;
  screenWithOrientation();
  assert.equal(await enterLandscapeFullscreen(), true, 'sin bloqueo de orientación sigue valiendo');
  assert.deepEqual(calls, ['request'], 'no intenta bloquear la orientación');
  await exitFullscreen();

  // Navegador sin pantalla completa: se esconde la opción y no se pide nada.
  delete globalThis.document.documentElement.requestFullscreen;
  assert.equal(isFullscreenSupported(), false, 'sin requestFullscreen no se ofrece la opción');
  assert.equal(await enterLandscapeFullscreen(), false, 'y pedirla no rompe');
  const unsubscribe = onFullscreenChange(() => undefined);
  unsubscribe();

  delete globalThis.document;
  delete globalThis.screen;
}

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
            loader: { '.png': 'dataurl', '.webp': 'dataurl' },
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

  const env = new SkyEnvironment(
    {},
    { decode, createPmrem, urlFor: (frame) => `cubemap-${frame}.png` },
  );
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

// --- Retención de los assets del personaje ---------------------------------------------------
// El `dispose` del mundo libera la escena; los assets del personaje (malla, esqueleto y textura)
// están en un caché de módulo y los comparten todos los mundos. Si el primero que se cierra los
// liberase, volver al menú y entrar otra vez dejaría a todos los personajes sin textura.
// Este test fija el contrato: solo el último mundo que se va los suelta.
assert.equal(characterAssetsInUse(), 0, 'sin mundos abiertos no hay retenciones');
acquireCharacterAssets();
acquireCharacterAssets();
assert.equal(characterAssetsInUse(), 2, 'dos mundos retienen los assets dos veces');
releaseCharacterAssets();
assert.equal(characterAssetsInUse(), 1, 'cerrar un mundo deja el otro como dueño');
releaseCharacterAssets();
assert.equal(characterAssetsInUse(), 0, 'al cerrar el último mundo la retención vuelve a cero');
// Un `release` de más no deja el contador en negativo (rompería todos los recuentos posteriores).
releaseCharacterAssets();
assert.equal(characterAssetsInUse(), 0, 'soltar de más no baja de cero');

// --- Multitud sobre la red de aceras ----------------------------------------------------------
// Dos requisitos del juego que este test fija para siempre:
//  1. La red tiene que estar **toda conectada**: si una acera queda suelta, los peatones de esa
//     zona se quedan encerrados y el jugador los ve parados.
//  2. Los peatones **no pueden pisar la calzada fuera de un paso de cebra**. Es la regla que pidió
//     el usuario: cruzan la calle por la cebra, nunca por mitad.
const sidewalkGraph = buildCrowdGraph();
assert.ok(sidewalkGraph.nodes.length > 100, 'la red de aceras debe tener nodos');
{
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length > 0) {
    const current = queue.pop();
    for (const link of sidewalkGraph.nodes[current].links) {
      if (!seen.has(link.to)) {
        seen.add(link.to);
        queue.push(link.to);
      }
    }
  }
  assert.equal(seen.size, sidewalkGraph.nodes.length, 'toda la red de aceras debe estar conectada');
  const crosswalks = sidewalkGraph.nodes.reduce(
    (sum, node) => sum + node.links.filter((link) => link.crosswalk).length,
    0,
  );
  assert.ok(crosswalks > 0, 'la red debe tener pasos de cebra');
}

globalThis.self ??= globalThis;
globalThis.window ??= globalThis;
const stubCanvas = () => ({
  width: 1,
  height: 1,
  addEventListener() {},
  removeEventListener() {},
  style: {},
  getContext: () => null,
  setAttribute() {},
});
globalThis.document ??= {
  createElementNS: stubCanvas,
  createElement: stubCanvas,
  getContext: () => null,
};
if (typeof TrafficSignalSystemForTest === 'function') {
  const testSignals = new TrafficSignalSystemForTest();
  const testCrowd = new CrowdSystemForTest(testSignals, sidewalkGraph);
  const onRoadway = (x, z) => sidewalkGraph.isRoad(x, z);
  let asphaltFrames = 0;
  const startPositions = testCrowd.agents.slice(0, 17).map((agent) => ({ x: agent.x, z: agent.z }));
  for (let frame = 0; frame < 60 * 60; frame += 1) {
    testSignals.update(1 / 60, 0.6);
    testCrowd.update(1 / 60);
    for (let index = 0; index < testCrowd.activeCount; index += 1) {
      const agent = testCrowd.agents[index];
      if (!onRoadway(agent.x, agent.z)) continue;
      // Sobre calzada solo vale si el tramo que está recorriendo es un paso de cebra.
      const from = testCrowd.agents[index].path[Math.max(0, agent.step - 1)];
      const crossing = sidewalkGraph.nodes[from]?.links.some(
        (link) => link.to === agent.path[agent.step] && link.crosswalk,
      );
      if (!crossing) asphaltFrames += 1;
    }
  }
  assert.equal(asphaltFrames, 0, 'ningún peatón puede pisar la calzada fuera de un paso de cebra');
  const walked = testCrowd.agents
    .slice(0, 17)
    .map((agent, index) =>
      Math.hypot(agent.x - startPositions[index].x, agent.z - startPositions[index].z),
    );
  assert.ok(
    walked.every((distance) => distance > 10),
    'en un minuto todos los peatones tienen que haberse movido (no vale quedarse quieto)',
  );
  console.log(
    `Multitud: red de ${sidewalkGraph.nodes.length} nodos conectada, peatones sin pisar calzada y en movimiento.`,
  );
}
if (
  typeof HistoricTrafficSystemForTest === 'function' &&
  typeof TrafficSignalSystemForTest === 'function'
) {
  const traffic = new HistoricTrafficSystemForTest(new TrafficSignalSystemForTest());
  traffic.setDensity(1);
  let minPairDist = Infinity;
  for (let frame = 0; frame < 3600; frame += 1) {
    traffic.update(1 / 60);
    if (frame % 30 !== 0) continue;
    const cars = traffic.root.children;
    for (let i = 0; i < cars.length; i += 1) {
      const vehicle = cars[i];
      assert.ok(
        isMadridRoad(vehicle.position.x, vehicle.position.z, 0.5) ||
          ROUNDABOUTS.some((roundabout) => {
            const radius = Math.hypot(
              vehicle.position.x - roundabout.x,
              vehicle.position.z - roundabout.z,
            );
            return radius >= RING.inner - 0.1 && radius <= RING.outer + 0.1;
          }),
        `vehículo fuera de calzada vectorial: ${vehicle.position.x.toFixed(2)}, ${vehicle.position.z.toFixed(2)}`,
      );
      for (let j = i + 1; j < cars.length; j += 1) {
        const d = Math.hypot(
          vehicle.position.x - cars[j].position.x,
          vehicle.position.z - cars[j].position.z,
        );
        if (d < minPairDist) minPairDist = d;
      }
    }
  }
  assert.ok(
    minPairDist >= 2.2,
    `vehículos de tráfico solapados durante la simulación (mín=${minPairDist.toFixed(2)} m)`,
  );
  // El descarte por distancia oculta el grupo lejano sin detener la simulación.
  const farOrigin = { x: 10000, z: 10000 };
  traffic.update(0.1, undefined, farOrigin, 120, 36);
  assert.ok(
    traffic.root.children.every((child) => !child.visible),
    'los coches lejanos deben ocultarse fuera de maxDistance',
  );
  // Llamar a setDensity con el mismo valor no debe volver a mostrar los coches descartados.
  traffic.setDensity(1);
  assert.ok(
    traffic.root.children.every((child) => !child.visible),
    'setDensity sin cambios no debe deshacer el descarte por distancia',
  );
  traffic.update(0.1, undefined, { x: 0, z: 0 }, 2000, 60);
  assert.ok(
    traffic.root.children.some((child) => child.visible),
    'los coches vuelven a mostrarse al entrar en maxDistance',
  );
  // Verificar ausencia total de colisiones OBB, orientación frontal (-Z), retención y robo (hijack).
  const firstAgent = traffic.agents[0];
  const prevX = firstAgent.x;
  const prevZ = firstAgent.z;
  traffic.update(1 / 60);
  const moveDx = firstAgent.x - prevX;
  const moveDz = firstAgent.z - prevZ;
  const yaw = firstAgent.group.rotation.y;
  const forwardDot = -Math.sin(yaw) * firstAgent.fx + -Math.cos(yaw) * firstAgent.fz;
  assert.ok(
    forwardDot > 0.999,
    `el morro (-Z) del coche de tráfico debe apuntar hacia delante, no marcha atrás (dot=${forwardDot.toFixed(3)})`,
  );
  if (Math.hypot(moveDx, moveDz) > 0.005) {
    const moveDot =
      (-Math.sin(yaw) * moveDx + -Math.cos(yaw) * moveDz) / Math.hypot(moveDx, moveDz);
    assert.ok(moveDot > 0.99, `el coche debe avanzar en la dirección de su morro (dot=${moveDot.toFixed(3)})`);
  }
  assert.ok(
    Math.abs(headingYaw(firstAgent.fx, firstAgent.fz) - yaw) < 1e-6,
    'headingYaw debe coincidir con group.rotation.y',
  );
  traffic.setHeld(firstAgent.id, true);
  const heldX = firstAgent.x;
  const heldZ = firstAgent.z;
  traffic.update(1 / 60);
  assert.equal(firstAgent.x, heldX, 'un coche retenido para forzarlo no debe moverse');
  assert.equal(firstAgent.z, heldZ, 'un coche retenido para forzarlo no debe moverse');
  const nearInfo = traffic.nearest(heldX + 1.5, heldZ, 4.6);
  assert.ok(nearInfo && nearInfo.id === firstAgent.id, 'nearest debe localizar el coche del tráfico');
  assert.ok(Math.abs(nearInfo.yaw - yaw) < 1e-6, 'nearest.yaw debe mirar hacia delante');
  const stolenInfo = traffic.hijack(firstAgent.id);
  assert.ok(stolenInfo && stolenInfo.id === firstAgent.id, 'hijack debe retirar el coche del tráfico');
  assert.ok(Math.abs(stolenInfo.yaw - yaw) < 1e-6, 'hijack.yaw debe mirar hacia delante');
  assert.equal(firstAgent.active, false, 'el agente robado queda inactivo hasta su reaparición');
  assert.equal(firstAgent.group.visible, false, 'el grupo del agente robado se oculta al instante');

  // Comprobar 0 colisiones OBB entre agentes activos con todos los coches en avenidas anchas.
  const freshTraffic = new HistoricTrafficSystemForTest(new TrafficSignalSystemForTest());
  freshTraffic.setDensity(1);
  assert.ok(freshTraffic.agents.every((a) => a.active), 'todos los agentes deben arrancar activos');
  for (let frame = 0; frame < 3600; frame += 1) {
    freshTraffic.update(1 / 60);
    for (let i = 0; i < freshTraffic.agents.length; i += 1) {
      const a = freshTraffic.agents[i];
      if (!a.active) continue;
      for (let j = i + 1; j < freshTraffic.agents.length; j += 1) {
        const b = freshTraffic.agents[j];
        if (!b.active) continue;
        if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 100) continue;
        const gap = obbGap(
          a.x,
          a.z,
          a.fx,
          a.fz,
          a.definition.length,
          a.definition.width,
          b.x,
          b.z,
          b.fx,
          b.fz,
          b.definition.length,
          b.definition.width,
        );
        assert.ok(gap > 0, `colisión OBB entre tráfico #${i} y #${j} en frame ${frame} (gap=${gap.toFixed(3)} m)`);
      }
    }
  }
  freshTraffic.dispose();
  traffic.dispose();
  console.log(
    `Tráfico: flota vectorial y rotondas probadas durante 60 s (separación mín ${minPairDist.toFixed(2)} m, 0 colisiones OBB).`,
  );
}

// Altura real del suelo: césped, asfalto, bordillo, acera, parking, rotonda y circuito de derrape.
assert.equal(sampleGroundHeight(108, 108), GROUND_Y, 'césped base en y = -0.08');
assert.equal(sampleGroundHeight(108, 108, true), DRIFT_TRACK_Y, 'circuito de derrape en y = 0.03');
assert.equal(sampleGroundHeight(-88, 84), PARKING_Y, 'parking vecinal en y = 0.08');
const sampleRb = ROUNDABOUTS[0];
assert.equal(sampleGroundHeight(sampleRb.x + RING.lane, sampleRb.z), ROUNDABOUT_ASPHALT_Y, 'anillo de rotonda en y = 0.09');
const fountainRb = ROUNDABOUTS.find((rb) => rb.kind !== 'garden') ?? sampleRb;
assert.equal(sampleGroundHeight(fountainRb.x, fountainRb.z), ROUNDABOUT_ISLAND_Y, 'isla central de rotonda en y = 0.16');
const sampleStreet = MADRID_STREETS[0];
const sA = streetJunction(sampleStreet.points[0]);
const sB = streetJunction(sampleStreet.points[1]);
const sLen = Math.hypot(sB.x - sA.x, sB.z - sA.z);
const sMx = (sA.x + sB.x) / 2;
const sMz = (sA.z + sB.z) / 2;
const sNx = -(sB.z - sA.z) / sLen;
const sNz = (sB.x - sA.x) / sLen;
assert.equal(sampleGroundHeight(sMx, sMz), ASPHALT_Y, 'calzada en y = 0.034');
assert.equal(sampleGroundHeight(sMx + sNx * (sampleStreet.width / 2 + 0.08), sMz + sNz * (sampleStreet.width / 2 + 0.08)), CURB_Y, 'bordillo en y = 0.072');
assert.equal(sampleGroundHeight(sMx + sNx * (sampleStreet.width / 2 + 1.2), sMz + sNz * (sampleStreet.width / 2 + 1.2)), SIDEWALK_Y, 'acera en y = 0.09');

// PlayerEntity apoya exactamente en la altura del suelo asignada.
const heightPlayer = new PlayerEntity({ x: 0, z: 0, yaw: 0 });
heightPlayer.setGroundHeight(SIDEWALK_Y, true);
assert.equal(heightPlayer.position.y, SIDEWALK_Y, 'jugador apoyado sobre la acera');
heightPlayer.setGroundHeight(GROUND_Y, true);
assert.equal(heightPlayer.position.y, GROUND_Y, 'jugador apoyado sobre el césped sin levitar');

// Flota aparcada: al menos 2 ejemplares de cada uno de los 6 modelos, bien repartidos y sin invadir avenidas.
assert.ok(PARKED_VEHICLE_LAYOUT.length >= VEHICLES.length * 2, 'debe haber al menos 2 coches de cada modelo');
assert.ok(PARKED_VEHICLE_LAYOUT.length <= 16, 'no debe haber un exceso de coches aparcados');
const parkedIds = new Set(PARKED_VEHICLE_LAYOUT.map((p) => p.id));
assert.equal(parkedIds.size, PARKED_VEHICLE_LAYOUT.length, 'cada coche aparcado debe tener un id único');
for (const model of VEHICLES) {
  const count = PARKED_VEHICLE_LAYOUT.filter((p) => p.modelId === model.id).length;
  assert.ok(count >= 2, `el modelo ${model.id} debe aparecer al menos 2 veces aparcado (actual: ${count})`);
}
const trafficAvenues = MADRID_STREETS.filter((s) => s.width >= TRAFFIC_MIN_STREET_WIDTH);
for (let i = 0; i < PARKED_VEHICLE_LAYOUT.length; i += 1) {
  const a = PARKED_VEHICLE_LAYOUT[i];
  for (let j = i + 1; j < PARKED_VEHICLE_LAYOUT.length; j += 1) {
    const b = PARKED_VEHICLE_LAYOUT[j];
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 4.5, `coches aparcados demasiado juntos: ${a.id} y ${b.id}`);
  }
  for (const rb of ROUNDABOUTS) {
    assert.ok(Math.hypot(a.x - rb.x, a.z - rb.z) > RING.outer + 3, `${a.id} invade una rotonda`);
  }
  for (const av of trafficAvenues) {
    for (let k = 1; k < av.points.length; k += 1) {
      const p0 = streetJunction(av.points[k - 1]);
      const p1 = streetJunction(av.points[k]);
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const t = Math.max(0, Math.min(1, ((a.x - p0.x) * dx + (a.z - p0.z) * dz) / (dx * dx + dz * dz)));
      const clearance = Math.hypot(a.x - p0.x - dx * t, a.z - p0.z - dz * t) - av.width / 2;
      assert.ok(clearance >= 3.5, `${a.id} demasiado cerca de la avenida de tráfico ${av.id} (${clearance.toFixed(1)} m)`);
    }
  }
}

// Instancias con sufijo (`#2`, `#t1`) se resuelven al modelo base y se pueden vender en el desguace.
assert.equal(baseVehicleId('madrid-1500#2'), 'madrid-1500');
assert.equal(baseVehicleId('rayo-gt#t7'), 'rayo-gt');
assert.equal(findVehicleDefinition('fenix-2000#t3')?.id, 'fenix-2000');
const hijackSave = createNewSave();
hijackSave.vehicleStatus['madrid-1500#t1'] = 'stolen';
hijackSave.activeVehicleId = 'madrid-1500#t1';
hijackSave.garage.push({ vehicleId: 'madrid-1500#t1', condition: 0.9 });
const hijackEcon = new EconomySystem(new ReputationSystem());
const hijackSale = hijackEcon.sellCurrentVehicle(hijackSave);
assert.equal(hijackSale.status, 'sold', 'un coche robado del tráfico debe poderse vender');
assert.equal(hijackSale.vehicleId, 'madrid-1500#t1');

// Carjacking en GameScene: al forzar un coche del tráfico se retiene, se retira, se expulsa al conductor y el jugador entra.
{
  const jScene = Object.create(GameScene.prototype);
  const jPlayer = new PlayerEntity({ x: 10, z: 10, yaw: 0 });
  jScene.player = jPlayer;
  jScene.character = 'madrileno';
  jScene.vehicles = [];
  jScene.activeVehicle = null;
  jScene.selectedVehicle = null;
  jScene.selectedTraffic = null;
  jScene.trafficStealSeq = 1;
  jScene.save = createNewSave();
  jScene.police = { reportCrime() {} };
  jScene.i18n = { t: (k) => k };
  jScene.input = { getBindings: () => ({ interact: 'KeyE', steal: 'KeyF' }) };
  jScene.crateHeld = false;
  jScene.crateBroken = false;
  jScene.crate = { position: new THREE.Vector3(999, 0, 999) };
  jScene.hud = {
    isModalOpen: false,
    activeModal: 'none',
    openHotwire() {
      this.isModalOpen = true;
      this.activeModal = 'hotwire';
    },
    closeModal() {
      this.isModalOpen = false;
      this.activeModal = 'none';
    },
    showToast() {},
  };
  jScene.persistQuick = async () => true;
  let heldId = null;
  let hijackedId = null;
  let ejected = null;
  const mockTrafficCar = { id: 3, definition: VEHICLES[1], x: 11.5, z: 10, yaw: 0, speed: 0, distance: 1.5 };
  jScene.world = {
    nearestMarker: () => null,
    nearestTrafficVehicle: () => (hijackedId === null ? mockTrafficCar : null),
    holdTrafficVehicle: (id, held) => {
      heldId = held ? id : null;
    },
    hijackTrafficVehicle: (id) => {
      hijackedId = id;
      return mockTrafficCar;
    },
    ejectTrafficDriver: (x, z, ax, az) => {
      ejected = { x, z, ax, az };
    },
    canMoveTo: () => true,
    vehicleCollision: () => false,
    groundHeightAt: () => ASPHALT_Y,
    add() {},
    crimeReported() {},
  };
  const prompt = jScene.getNearbyAction(jPlayer.position);
  assert.equal(prompt?.action, 'steal', 'acercarse a un coche del tráfico debe ofrecer forzarlo');
  jScene.beginHotwire();
  assert.equal(heldId, 3, 'al empezar a forzar debe detener al coche del tráfico');
  assert.equal(jScene.hud.activeModal, 'hotwire');
  jScene.hotwireInZone = true;
  jScene.tryHotwire();
  assert.equal(hijackedId, 3, 'al acertar el puente debe retirar el coche del tráfico');
  assert.ok(ejected, 'al robar el coche debe expulsar al conductor a pie');
  assert.ok(jScene.activeVehicle, 'el jugador debe quedar dentro del coche robado');
  assert.equal(jScene.activeVehicle.position.y, ASPHALT_Y, 'el coche robado apoya sobre la calzada');
  assert.equal(jScene.activeVehicle.definition.id, VEHICLES[1].id);
  assert.equal(jScene.save.vehicleStatus[jScene.activeVehicle.id], 'stolen');
  // Cancelar un puente sobre un coche del tráfico lo libera para que siga circulando.
  hijackedId = null;
  heldId = null;
  jScene.activeVehicle.dispose();
  jScene.activeVehicle = null;
  jScene.beginHotwire();
  assert.equal(heldId, 3);
  jScene.cancelHotwire();
  assert.equal(heldId, null, 'cancelar el puente debe soltar al coche del tráfico');

  // El peatón eyectado de un coche aparece en la calzada y corre hacia la acera sin aplastarse.
  const crowdGraph = buildCrowdGraph();
  const crowd = new CrowdSystemForTest(
    new TrafficSignalSystemForTest(),
    crowdGraph,
    (x, z) => sampleGroundHeight(x, z),
  );
  crowd.setDensity(0.5);
  crowd.spawnEjectedPedestrian(sMx, sMz, sMx + 1.5, sMz);
  const ejectedAgent = crowd.agents.find((agent) => agent.returningToSidewalk);
  assert.ok(ejectedAgent, 'el conductor sacado debe quedar marcado para huir a la acera');
  for (let step = 0; step < 30; step += 1) {
    crowd.update(1 / 30, { x: sMx + 1.5, z: sMz, radius: 1.15 });
  }
  assert.equal(ejectedAgent.dead, false, 'el conductor sacado no debe morir al bajar del coche');
  assert.ok(
    Math.hypot(ejectedAgent.x - (sMx + 1.5), ejectedAgent.z - sMz) > 1.8,
    'el conductor sacado debe alejarse del coche robado',
  );

  // Minijuego de puenteo: ventana jugable (>= 200 ms), arranca en 0, tolerancia de borde y gracia.
  assert.ok(HOTWIRE_ZONE_WIDTH >= 0.2, 'la franja verde de puenteo debe ser suficientemente amplia');
  assert.ok(HOTWIRE_NEEDLE_SPEED <= 2.2, 'la aguja de puenteo no debe cruzar demasiado rápido');
  assert.equal(hotwireNeedleValue(0), 0, 'la aguja debe arrancar en el extremo izquierdo');
  const hudProbe = Object.create(GameHud.prototype);
  hudProbe.hotwireTarget = 0.4;
  assert.equal(hudProbe.isHotwireNeedleInZone(0.52), true, 'centro de la zona verde');
  assert.equal(
    hudProbe.isHotwireNeedleInZone(0.4 - HOTWIRE_TOLERANCE * 0.5),
    true,
    'borde izquierdo dentro de la tolerancia',
  );
  assert.equal(hudProbe.isHotwireNeedleInZone(0.1), false, 'fuera de la zona verde');
  let insideMs = 0;
  for (let ms = 0; ms < 1600; ms += 1) {
    if (hudProbe.isHotwireNeedleInZone(hotwireNeedleValue(ms / 1000))) insideMs += 1;
  }
  assert.ok(insideMs >= 200, `la ventana real de acierto debe ser >= 200 ms (actual: ${insideMs} ms)`);

  // Ventana de gracia de `tryHotwire`: si la aguja salió hace <= 115 ms, aún acierta.
  jScene.hud.updateHotwireAttempt = () => {};
  jScene.hud.isHotwireNeedleInZone = () => false;
  jScene.beginHotwire();
  jScene.hotwireInZone = false;
  jScene.hotwireLastInZonePerfMs = performance.now() - 80;
  jScene.tryHotwire();
  assert.ok(jScene.activeVehicle, 'pulsar justo al salir de la franja verde (80 ms) debe acertar');
  jScene.activeVehicle.dispose();
  jScene.activeVehicle = null;
  hijackedId = null;
  heldId = null;
  jScene.beginHotwire();
  jScene.hotwireInZone = false;
  jScene.hotwireLastInZonePerfMs = performance.now() - 300;
  jScene.tryHotwire();
  jScene.tryHotwire();
  assert.equal(jScene.activeVehicle, null, 'pulsar 300 ms fuera de la franja verde debe fallar');
  assert.equal(jScene.hotwireAttempts, 2, 'el debounce debe evitar consumir dos intentos seguidos');
  jScene.cancelHotwire();

  // Texturas de `src/assets/texturas`: al menos 30 importadas, todas presentes y cubriendo las 13 carpetas.
  const texSource = readFileSync('src/core/procedural-textures.ts', 'utf8');
  const texMatches = [...texSource.matchAll(/from\s+'\.\.\/(assets\/texturas\/([^/]+)\/[^']+\.png)'/g)];
  const uniqueTextures = new Set(texMatches.map((m) => m[1]));
  const categories = new Set(texMatches.map((m) => m[2]));
  assert.ok(
    uniqueTextures.size >= 30,
    `se esperaban al menos 30 texturas de src/assets/texturas (actual: ${uniqueTextures.size})`,
  );
  assert.equal(
    categories.size,
    13,
    `deben estar representadas las 13 carpetas de texturas (actual: ${categories.size})`,
  );
  for (const rel of uniqueTextures) {
    assert.ok(existsSync(join('src', rel)), `textura inexistente: src/${rel}`);
  }

  // 1. Tráfico siempre por el carril derecho (España) y rotondas en sentido antihorario (+Y arriba).
  let checkedStraight = 0;
  let checkedRoundabout = 0;
  for (const street of MADRID_STREETS) {
    const lane = trafficLane(street);
    for (let i = 0; i < lane.lengths.length; i += 1) {
      const a = lane.points[i];
      const b = lane.points[i + 1];
      const len = lane.lengths[i];
      if (len < 0.2) continue;
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const fx = (b.x - a.x) / len;
      const fz = (b.z - a.z) / len;
      const rb = ROUNDABOUTS.find((r) => Math.hypot(mx - r.x, mz - r.z) < RING.outer);
      if (rb) {
        if (Math.abs(Math.hypot(mx - rb.x, mz - rb.z) - RING.lane) < 0.25 && len > 0.35) {
          // En XZ (+Y arriba), sentido antihorario cumple `(x - cx) * fz - (z - cz) * fx < 0`.
          const cross = (mx - rb.x) * fz - (mz - rb.z) * fx;
          assert.ok(
            cross < 0,
            `el carril de ${street.id} en la rotonda ${rb.id} debe girar en sentido antihorario (cross=${cross.toFixed(3)})`,
          );
          checkedRoundabout += 1;
        }
        continue;
      }
      if (len < 4) continue;
      // En un tramo recto de la propia calle, comprobar que el punto está a la derecha del eje.
      const rx = -fz;
      const rz = fx;
      let matchedAxis = false;
      for (let s = 1; s < street.points.length; s += 1) {
        const j0 = streetJunction(street.points[s - 1]);
        const j1 = streetJunction(street.points[s]);
        const sdx = j1.x - j0.x;
        const sdz = j1.z - j0.z;
        const slen = Math.hypot(sdx, sdz);
        if (slen < 1) continue;
        const align = Math.abs((sdx * fx + sdz * fz) / slen);
        if (align < 0.995) continue;
        const t = ((mx - j0.x) * sdx + (mz - j0.z) * sdz) / (slen * slen);
        if (t <= 0.1 || t >= 0.9) continue;
        const cx = j0.x + sdx * t;
        const cz = j0.z + sdz * t;
        if (Math.hypot(mx - cx, mz - cz) > street.width * 0.5) continue;
        const sideOffset = (mx - cx) * rx + (mz - cz) * rz;
        assert.ok(
          sideOffset > 0.5,
          `el carril de ${street.id} debe ir a la derecha del eje (offset=${sideOffset.toFixed(2)})`,
        );
        matchedAxis = true;
        checkedStraight += 1;
        break;
      }
      assert.ok(matchedAxis, `tramo largo de ${street.id} sin eje emparejado en (${mx.toFixed(1)}, ${mz.toFixed(1)})`);
    }
  }
  assert.ok(checkedStraight >= 20, `se esperaban >= 20 tramos rectos comprobados (${checkedStraight})`);
  assert.ok(checkedRoundabout >= 20, `se esperaban >= 20 tramos de rotonda comprobados (${checkedRoundabout})`);

  // 2. Colisión OBB precisa entre vehículos (morro/maletero, obstáculos OBB, rotación bloqueada y aparcados libres).
  const obbTraffic = new HistoricTrafficSystemForTest(new TrafficSignalSystemForTest());
  obbTraffic.setDensity(1);
  const probeCar = obbTraffic.agents.find((a) => a.active);
  assert.ok(probeCar, 'debe haber al menos un coche de tráfico activo');
  const noseX = probeCar.x + probeCar.fx * (probeCar.definition.length * 0.45);
  const noseZ = probeCar.z + probeCar.fz * (probeCar.definition.length * 0.45);
  const tailX = probeCar.x - probeCar.fx * (probeCar.definition.length * 0.45);
  const tailZ = probeCar.z - probeCar.fz * (probeCar.definition.length * 0.45);
  assert.equal(obbTraffic.collides(noseX, noseZ, 0.25), true, 'collides debe detectar el morro (OBB)');
  assert.equal(obbTraffic.collides(tailX, tailZ, 0.25), true, 'collides debe detectar la trasera (OBB)');
  assert.equal(
    obbTraffic.collides(noseX, noseZ, 0.25, 1.8),
    false,
    'collides debe permitir pasar por encima del vehículo cuando footY supera su carrocería',
  );
  const carSupport = obbTraffic.supportAt(probeCar.x, probeCar.z, 0.25, 1.8);
  assert.ok(carSupport && carSupport.y > 0.85, 'supportAt debe devolver la altura del techo/carrocería');
  const pushOut = circleObbPush(noseX, noseZ, 0.35, probeCar.x, probeCar.z, probeCar.fx, probeCar.fz, probeCar.definition.length, probeCar.definition.width);
  assert.ok(pushOut && Math.hypot(pushOut.x, pushOut.z) > 0, 'circleObbPush debe expulsar al jugador penetrando un coche');
  assert.ok(
    circleObbGap(noseX + pushOut.x, noseZ + pushOut.z, 0.35, probeCar.x, probeCar.z, probeCar.fx, probeCar.fz, probeCar.definition.length, probeCar.definition.width) >= 0,
    'tras aplicar circleObbPush el círculo debe quedar fuera de la OBB',
  );
  const probeYaw = headingYaw(probeCar.fx, probeCar.fz);
  assert.equal(
    obbTraffic.collidesObb(
      probeCar.x + probeCar.fx * (probeCar.definition.length * 0.5 + 1.0),
      probeCar.z + probeCar.fz * (probeCar.definition.length * 0.5 + 1.0),
      probeYaw + Math.PI / 2,
      4.4,
      2.0,
    ),
    true,
    'collidesObb debe detectar un coche perpendicular solapando el morro',
  );
  // Obstáculo OBB justo delante del coche: el tráfico debe detenerse sin penetrarlo.
  const blocker = {
    x: probeCar.x + probeCar.fx * (probeCar.definition.length + 1.8),
    z: probeCar.z + probeCar.fz * (probeCar.definition.length + 1.8),
    radius: 1.1,
    yaw: probeYaw,
    length: 4.4,
    width: 2.1,
  };
  probeCar.speed = 9;
  for (let f = 0; f < 180; f += 1) {
    obbTraffic.update(1 / 60, undefined, undefined, Infinity, Infinity, [blocker]);
    if (probeCar.active) {
      const gap = obbGap(
        probeCar.x,
        probeCar.z,
        probeCar.fx,
        probeCar.fz,
        probeCar.definition.length,
        probeCar.definition.width,
        blocker.x,
        blocker.z,
        -Math.sin(blocker.yaw),
        -Math.cos(blocker.yaw),
        blocker.length,
        blocker.width,
      );
      assert.ok(gap > -0.01, `el tráfico no debe atravesar un coche obstáculo OBB (gap=${gap.toFixed(3)})`);
    }
  }
  obbTraffic.dispose();

  // VehicleEntity.drive no debe girar el morro dentro de un obstáculo.
  const spinCar = new VehicleEntity(VEHICLES[0]);
  spinCar.speed = 10;
  const yawBeforeSpin = spinCar.yaw;
  spinCar.drive(0.05, 1, 1, false, (_x, _z, yaw = 0) => Math.abs(yaw - yawBeforeSpin) < 1e-4);
  assert.ok(
    Math.abs(spinCar.yaw - yawBeforeSpin) < 1e-4,
    'VehicleEntity.drive debe impedir girar dentro de un obstáculo',
  );
  spinCar.dispose();

  // 3. Aterrizaje y caída del jugador sobre plataformas (coches/bancos).
  const jumper = new PlayerEntity({ x: 0, z: 0, yaw: 0 });
  jumper.setGroundHeight(0.09, true);
  jumper.jump();
  let landedOnRoof = false;
  for (let i = 0; i < 90; i += 1) {
    jumper.move(1 / 60, { x: 0, z: 0 }, 0, false, () => true);
    const roof = jumper.feetY >= 0.85 ? 1.0 : 0.09;
    jumper.setGroundHeight(roof, false, 1 / 60);
    if (!jumper.isAirborne && Math.abs(jumper.position.y - 1.0) < 0.02) {
      landedOnRoof = true;
      break;
    }
  }
  assert.equal(landedOnRoof, true, 'el jugador debe poder saltar y aterrizar sobre un capó/banco de 1 m');
  // Al salir andando de la plataforma, debe caer con gravedad hasta 0.09.
  jumper.setGroundHeight(0.09, false, 1 / 60);
  assert.equal(jumper.isAirborne, true, 'al bajar andando de un coche debe iniciar caída');
  for (let i = 0; i < 90; i += 1) {
    jumper.move(1 / 60, { x: 0, z: 0 }, 0, false, () => true);
    jumper.setGroundHeight(0.09, false, 1 / 60);
  }
  assert.ok(Math.abs(jumper.position.y - 0.09) < 0.02, 'tras caer debe volver al suelo');
  jumper.dispose();

  // 4. Bancos alejados de la carretera, en parques, con colisión y soporte de salto; fuentes y Ayuntamiento.
  const worldCheck = new World(
    { ...DEFAULT_SETTINGS, trafficDensity: 0, pedestrianDensity: 0 },
    'madrileno',
  );
  const benches = worldCheck.benches;
  assert.ok(benches.some((b) => b.zone === 'park'), 'debe haber bancos en los parques/plaza');
  assert.ok(benches.some((b) => b.zone === 'sidewalk'), 'debe haber bancos en las aceras');
  for (const bench of benches) {
    assert.equal(
      isMadridRoad(bench.x, bench.z, BENCH_MIN_ROAD_CLEARANCE - 0.05),
      false,
      `banco demasiado cerca de la calzada en (${bench.x.toFixed(1)}, ${bench.z.toFixed(1)})`,
    );
    assert.equal(
      worldCheck.canMoveTo(bench.x, bench.z, 0.35, bench.y),
      false,
      'un banco debe bloquear al jugador al nivel del suelo',
    );
    assert.equal(
      worldCheck.canMoveTo(bench.x, bench.z, 0.35, bench.y + BENCH_SEAT_HEIGHT + 0.05),
      true,
      'el jugador debe poder saltar encima de un banco',
    );
    const seatSupport = worldCheck.supportHeightAt(bench.x, bench.z, 0.3, bench.y + BENCH_SEAT_HEIGHT + 0.05);
    assert.ok(
      Math.abs(seatSupport - (bench.y + BENCH_SEAT_HEIGHT)) < 0.02,
      'supportHeightAt debe devolver la altura del asiento del banco',
    );
  }
  // Los 12 vehículos aparcados deben caber con OBB sin chocar con bancos, fuentes ni edificios.
  for (const car of PARKED_VEHICLE_LAYOUT) {
    const def = findVehicleDefinition(car.modelId);
    assert.ok(def, `definición faltante para ${car.modelId}`);
    assert.equal(
      worldCheck.canVehicleMoveTo(car.x, car.z, car.yaw, def.length, def.width),
      true,
      `coche aparcado ${car.id} en (${car.x}, ${car.z}) solapa con el entorno (bancos/fuentes/muros)`,
    );
  }
  // Fuentes: 5 parques + Cibeles (circulares) + 1 rectangular en la Plaza del Ayuntamiento.
  let circularFountains = 0;
  let rectangularFountains = 0;
  worldCheck.scene.traverse((obj) => {
    if (obj.name === 'fountain') circularFountains += 1;
    if (obj.name === 'rectangular-fountain') {
      rectangularFountains += 1;
      assert.ok(
        Math.hypot(obj.position.x - TOWN_HALL_FOUNTAIN.x, obj.position.z - TOWN_HALL_FOUNTAIN.z) < 0.05,
        'la fuente rectangular debe ubicarse en la Plaza del Ayuntamiento',
      );
    }
  });
  assert.ok(circularFountains >= PARK_PLAZAS.length + 1, `esperadas >= ${PARK_PLAZAS.length + 1} fuentes circulares (${circularFountains})`);
  assert.equal(rectangularFountains, 1, 'debe existir la fuente rectangular de la Plaza del Ayuntamiento');
  for (const park of PARK_PLAZAS) {
    assert.equal(sampleGroundHeight(park.x, park.z), PLAZA_Y, `plazoleta de ${park.id} debe estar en PLAZA_Y`);
  }
  assert.equal(sampleGroundHeight(TOWN_HALL_PLAZA.x, TOWN_HALL_PLAZA.z), PLAZA_Y, 'la Plaza del Ayuntamiento debe estar en PLAZA_Y');
  for (const fc of EXTERIOR_FOUNTAIN_COLLIDERS) {
    assert.equal(worldCheck.canMoveTo(fc.x, fc.z, 0.35, PLAZA_Y), false, 'las fuentes deben bloquear al nivel del suelo');
    assert.equal(worldCheck.canMoveTo(fc.x, fc.z, 0.35, fc.topY + 0.05), true, 'se puede saltar al brocal de las fuentes');
  }
  // Marcador del Ayuntamiento caminable y traducido en los 4 idiomas.
  const thMarker = WORLD_MARKERS.find((m) => m.id === 'townhall');
  assert.ok(thMarker, 'el Ayuntamiento debe figurar en WORLD_MARKERS');
  assert.equal(worldCheck.canMoveTo(TOWN_HALL_MARKER.x, TOWN_HALL_MARKER.z, 0.45, PLAZA_Y), true, 'el marcador del Ayuntamiento debe ser accesible');
  for (const loc of ['es', 'en', 'fr', 'pt']) {
    const dict = JSON.parse(readFileSync(`src/data/translations/${loc}.json`, 'utf8'));
    assert.ok(dict['npc.townhall'], `falta npc.townhall en ${loc}.json`);
    assert.ok(dict['townhall.info'], `falta townhall.info en ${loc}.json`);
  }
  assert.ok(vehicleSurfaceHeight(VEHICLES[0], -2) < vehicleSurfaceHeight(VEHICLES[0], 0), 'el capó debe ser más bajo que el techo');
  worldCheck.dispose();
  assert.equal(characterAssetsInUse(), 0, 'worldCheck debe liberar los assets del personaje');
  console.log(
    `Turn 8 OK: carril derecho (${checkedStraight} rectas, ${checkedRoundabout} rotondas), OBB vehículos, ${benches.length} bancos (${benches.filter((b) => b.zone === 'park').length} parque / ${benches.filter((b) => b.zone === 'sidewalk').length} acera), ${circularFountains} fuentes circulares + ${rectangularFountains} rectangular.`,
  );
}

// ============================================================================
// Turn 9: faldones bajo aceras/bordillos/calzada y pantalla arcade Madrid 1985
// ============================================================================
{
  const skirtsByName = new Map();
  for (const child of historicSurfaces.children) {
    if (child.name) skirtsByName.set(child.name, child);
  }
  const sidewalkSkirt = skirtsByName.get('sidewalk-skirt');
  const curbSkirt = skirtsByName.get('curb-skirt');
  const asphaltSkirt = skirtsByName.get('asphalt-skirt');
  assert.ok(sidewalkSkirt && curbSkirt && asphaltSkirt, 'faltan los 3 faldones perimetrales');
  for (const skirt of [sidewalkSkirt, curbSkirt, asphaltSkirt]) {
    assert.equal(skirt.userData.streetSurface, true, `${skirt.name} debe marcar streetSurface`);
    assert.ok(skirt.geometry.index, `${skirt.name} debe estar indexado`);
  }
  const swBox = new THREE.Box3().setFromObject(sidewalkSkirt);
  assert.ok(swBox.max.y >= 0.089, 'el faldón de acera debe llegar hasta la cota de la acera');
  assert.ok(swBox.min.y <= -0.11, 'el faldón de acera debe enterrarse bajo GROUND_Y (-0.08)');
  const asBox = new THREE.Box3().setFromObject(asphaltSkirt);
  assert.ok(asBox.min.y <= -0.11, 'el faldón de asfalto debe enterrarse bajo GROUND_Y (-0.08)');

  // Raycast horizontal `FrontSide` desde el interior de un parque rodeado de calles a cota y = 0.01:
  // confirma que la cara visible del faldón mira hacia el jugador en el parque (no invertida).
  const ray = new THREE.Raycaster();
  const parkHits = [];
  for (const park of PARK_PLAZAS) {
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      ray.set(new THREE.Vector3(park.x, 0.01, park.z), new THREE.Vector3(dx, 0, dz));
      const hits = ray.intersectObject(sidewalkSkirt, false);
      if (hits.length > 0 && hits[0].distance < 60) parkHits.push(hits[0]);
    }
  }
  assert.ok(
    parkHits.length >= PARK_PLAZAS.length * 2,
    `el faldón de acera debe tapar de frente desde los parques (impactos: ${parkHits.length})`,
  );

  // Encuadre de la máquina recreativa en PC, móvil vertical y móvil apaisado.
  const menuBuild = await build({
    entryPoints: ['src/scenes/menu-scene.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    loader: { '.jpg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.css': 'empty' },
  });
  const menuMod = await import(
    `data:text/javascript;base64,${Buffer.from(menuBuild.outputFiles[0].text).toString('base64')}`
  );
  const focus = { top: 128, width: 440, height: 448 };
  const screen = { top: 148, width: 364, height: 264 };
  for (const [label, vw, vh] of [
    ['PC', 1366, 768],
    ['mobile-portrait', 390, 664],
    ['mobile-landscape', 844, 320],
  ]) {
    const attract = menuMod.computeArcadeCamera('attract', vw, vh, 440, 820, focus, screen);
    const menu = menuMod.computeArcadeCamera('menu', vw, vh, 440, 820, focus, screen);
    const launch = menuMod.computeArcadeCamera('launching', vw, vh, 440, 820, focus, screen);
    assert.ok(
      440 * attract.scale <= vw && 820 * attract.scale <= vh,
      `${label}: la máquina entera debe caber en attract`,
    );
    assert.ok(menu.scale > attract.scale, `${label}: menu debe acercar más que attract`);
    assert.ok(
      focus.width * menu.scale <= vw && focus.height * menu.scale <= vh,
      `${label}: pantalla + joysticks deben caber en menu`,
    );
    assert.ok(
      screen.width * launch.scale >= vw && screen.height * launch.scale >= vh,
      `${label}: launching debe cubrir todo el viewport con la pantalla`,
    );
  }
  const arcadeCss = readFileSync('src/ui/arcade-menu.css', 'utf8');
  assert.match(
    arcadeCss,
    /\[data-arcade-stage='launching'\]\s*\.arcade-crt-fx\s*\{[^}]*opacity:\s*0/,
    'el efecto retro CRT debe desvanecerse a opacity: 0 al lanzar la partida',
  );
  for (const loc of ['es', 'en', 'fr', 'pt']) {
    const dict = JSON.parse(readFileSync(`src/data/translations/${loc}.json`, 'utf8'));
    assert.equal(dict['arcade.marqueeTitle'], 'MADRID 1985', `marquesina en ${loc}.json`);
    assert.ok(dict['arcade.tapToPlay'], `falta arcade.tapToPlay en ${loc}.json`);
  }
  console.log(
    `Turn 9 OK: 3 faldones de calle (${parkHits.length} impactos frontales desde parques), cámara arcade y efecto CRT verificados.`,
  );
}
