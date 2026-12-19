import * as THREE from 'three';
import { logger } from '../core/logger';
import { isMobileDevice } from '../core/quality';
import { DEFAULT_CHARACTER, type GraphicsSettings, type PlayableCharacter } from '../core/types';
import {
  makeAsphaltTexture,
  makeBrickWallTexture,
  makeCobbleTexture,
  makeConcreteTexture,
  makeFacadeTexture,
  makeGroundTexture,
  makeRoofTexture,
  makeSidewalkTexture,
  makeSmoothConcreteTexture,
  makeStoneTexture,
  makeTileSidewalkTexture,
  makeMetalTexture,
  makeBenchWoodTexture,
  makeBenchStoneTexture,
  resetTextureTracker,
  whenTexturesReady,
} from '../core/procedural-textures';
import { WORLD_MARKERS, type WorldMarkerDefinition } from '../data/missions';
import { MADRID_LANDMARKS, type LandmarkDefinition } from '../data/landmarks';
import {
  circleObbGap,
  circleObbPush,
  obbAabbGap,
  obbGap,
  vehicleForward,
  vehicleLocalZ,
  type PushVector2D,
} from '../core/collision-2d';
import { vehicleSurfaceHeight, VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { CrowdSystem } from '../entities/crowd';
import { buildSidewalkGraph } from '../entities/sidewalk-graph';
import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { PolicePursuitSystem } from '../entities/police-pursuit';
import {
  CHARACTER_VARIANTS,
  acquireCharacterAssets,
  createCharacter,
  createProtagonistModel,
  loadCharacterAssets,
  loadProtagonistAssets,
  releaseCharacterAssets,
  type CharacterModel,
} from '../entities/character-model';
import {
  HistoricTrafficSystem as TrafficSystem,
  type TrafficObstacle,
  type TrafficVehicleInfo,
} from '../entities/historic-traffic';
import { sampleGroundHeight } from './ground-height';
import { TrafficSignalSystem } from './traffic-signals';
import { buildRoundabouts, roundaboutMaterials } from './roundabouts';
import { buildHistoricStreetSurfaces } from './street-geometry';
import { buildParkingLots } from './parking-lots';
import { buildBuildingDetails, type BuildingDetails } from './facades';
import {
  ROUNDABOUT_BLOCK,
  ROUNDABOUTS,
  RING,
  SIGNAL_INTERSECTIONS,
  nearRoundabout,
} from './city-layout';
import { ExhaustSmokeSystem, type ExhaustEmitterState } from '../entities/exhaust-smoke';
import { createTrafficCar } from '../entities/vehicle';
import { DriftTrack, buildDriftTrack, buildEastFence } from './drift-track';
import { SERVICE_POINTS, fillerBuildings, npcYaw, type BuildingRecord } from './city-plan';
import { buildBusinesses, type SolidBox } from './city-businesses';
import { buildCivicBuildings, type CivicBuildResult } from './civic-buildings';
import { SkyDome } from './sky-dome';
import { SkyEnvironment } from './sky-environment';
import { planTreeSpots } from './tree-plan';
import { lampFootprints, planLampSpots } from './street-lamps';
import {
  BENCH_BACK_HEIGHT,
  BENCH_DEPTH,
  BENCH_LENGTH,
  BENCH_SEAT_HEIGHT,
  benchFootprints,
  buildBenches,
  planBenchSpots,
  type BenchMaterials,
  type BenchSpot,
} from './benches';
import type { AnimatedFountain } from './fountain';
import { EXTERIOR_FOUNTAIN_COLLIDERS, plazaClearanceRects } from './park-layout';
import { buildParksAndTownHallPlaza } from './parks';
import { PARKED_VEHICLE_LAYOUT } from './parking-lots';
import { loadTreeTemplate, plantTrees, treeTrunkRadius, type PlantedTrees } from './trees';
import { batchStaticMeshes } from './static-batch';

/** Velocidad del reloj: 1 = tiempo real; 360 = 1 minuto real son 6 horas de juego. */
export const TIME_SCALE_MIN = 1;
export const TIME_SCALE_MAX = 360;
export const TIME_SCALE_DEFAULT = 60;
/** Hora de inicio de cada partida. */
const START_HOUR = 16;

interface MarkerVisual {
  definition: WorldMarkerDefinition;
  root: THREE.Group;
  ring: THREE.Mesh;
  beamMaterial: THREE.MeshBasicMaterial;
}

interface PoliceCar {
  root: THREE.Group;
  red: THREE.Mesh;
  blue: THREE.Mesh;
  phase: number;
  definition: VehicleDefinition;
  exhaust: ExhaustEmitterState;
}

interface RainData {
  lines: THREE.LineSegments;
  positions: Float32Array;
  lengths: Float32Array;
  elapsed: number;
}

const CITY_LIMIT = 105;
/** Borde este de la ciudad: más allá solo se puede circular por el circuito de derrape. */
const CITY_EAST_EDGE = 84;
/**
 * Zona céntrica del casco histórico (cuadrado alrededor de Puerta del Sol). Las aceras de esta zona
 * llevan baldosas; fuera de ella, las aceras de edificio llevan hormigón liso.
 */
const CENTRAL_ZONE = 30;
/** True si un punto cae en la zona céntrica (acera con baldosas). */
function isCentralZone(x: number, z: number): boolean {
  return Math.abs(x) <= CENTRAL_ZONE && Math.abs(z) <= CENTRAL_ZONE;
}

function standard(color: number, roughness = 0.92): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

function basic(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
  });
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  color: number | THREE.Material,
  position: [number, number, number],
  options: { castShadow?: boolean; receiveShadow?: boolean; rotationY?: number } = {},
): THREE.Mesh {
  const material = typeof color === 'number' ? standard(color) : color;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (options.rotationY !== undefined) mesh.rotation.y = options.rotationY;
  mesh.castShadow = options.castShadow ?? false;
  mesh.receiveShadow = options.receiveShadow ?? true;
  mesh.frustumCulled = true;
  parent.add(mesh);
  return mesh;
}

export interface CompanionNpcAssignment {
  marker: 'neighbor' | 'mechanic';
  character: PlayableCharacter;
}

const CAST_NPC_MARKERS = ['courier', 'neighbor'] as const;

/**
 * Asigna el modelo jugable no seleccionado por el jugador al PNJ que corresponde a su sexo:
 * si se juega con `madrileño`, la `madrileña` encarna a Carmen (`neighbor`); si se juega con
 * `madrileña`, el `madrileño` encarna a Lolo (`mechanic`, misiones principales).
 */
export function companionNpcAssignment(playerCharacter: PlayableCharacter): CompanionNpcAssignment {
  return playerCharacter === 'madrileno'
    ? { marker: 'neighbor', character: 'madrilena' }
    : { marker: 'mechanic', character: 'madrileno' };
}

/** Copa de árbol con irregularidad orgánica: esfera icosaédrica con ruido radial estable. */
export class World {
  readonly scene = new THREE.Scene();
  readonly crowd: CrowdSystem;
  readonly traffic: TrafficSystem;
  private readonly signals: TrafficSignalSystem;
  readonly driftTrack = new DriftTrack();
  private facadeDetails: BuildingDetails | null = null;
  readonly exhaust = new ExhaustSmokeSystem();
  private readonly pursuit: PolicePursuitSystem;
  private readonly buildingBounds: BuildingRecord[] = [];
  /** Vallas y obstáculos sin fachada: solo colisionan, no tienen ventanas ni tejado. */
  private readonly solidBounds: SolidBox[] = [];
  private readonly treeBounds: Array<{ x: number; z: number; radius: number }> = [];
  private readonly markerVisuals = new Map<string, MarkerVisual>();
  private readonly landmarkSprites = new Map<string, THREE.Sprite>();
  private readonly policeCars: PoliceCar[] = [];
  private readonly rain: RainData;
  private readonly sun: THREE.DirectionalLight;
  private readonly ambient: THREE.HemisphereLight;
  /** Luz de relleno de las farolas: una sola direccional ámbar que ilumina la calle de noche. */
  private readonly streetLight: THREE.DirectionalLight;
  private readonly worldRoot = new THREE.Group();
  private readonly clockLabel = { hours: 16, minutes: 0 };
  private elapsed = 0;
  private settings: GraphicsSettings;
  private activeMarker = 'mechanic';
  private readonly sky = new SkyDome();
  /**
   * Entorno IBL del cielo. Se crea en `attachRenderer` (necesita el contexto WebGL) y hasta
   * que llega la primera cubemap la escena usa el entorno de estudio de reserva.
   */
  private skyEnvironment: SkyEnvironment | null = null;
  private environmentApplied = false;
  private plantedTrees: PlantedTrees | null = null;
  private treesDisposed = false;
  private gameSeconds = START_HOUR * 3600;
  private timeScale = TIME_SCALE_DEFAULT;
  private readonly dayFog = new THREE.Color(0xb6c3b3);
  private readonly nightFog = new THREE.Color(0x27263a);
  private buildingMaterials: THREE.MeshStandardMaterial[] = [];
  private lampMaterial: THREE.MeshStandardMaterial | null = null;
  /** Material del charco de luz de las farolas (aditivo, se enciende de noche). */
  private lampGlowMaterial: THREE.MeshBasicMaterial | null = null;
  /** Posiciones de las farolas, para que los peatones no las atraviesen. */
  private lampSpots: Array<{ x: number; z: number }> = [];
  private lampBounds: Array<{ x: number; z: number; width: number; depth: number }> = [];
  private civicBuildings: CivicBuildResult | null = null;
  /**
   * Las farolas indexadas en una rejilla de 8 m: comprobar la colisión contra 120 mástiles en
   * cada fotograma sería un desperdicio, y así solo se mira la celda en la que está el jugador.
   */
  private readonly lampGrid = new Map<string, Array<{ x: number; z: number }>>();
  /** Fuentes animadas (agua dinámica y chorrero): se actualizan cada fotograma. */
  private readonly fountains: AnimatedFountain[] = [];
  /** Vector reutilizado para leer la posición mundial de cada fuente sin asignar memoria. */
  private readonly tmpFountainPos = new THREE.Vector3();
  /** Rectángulos de los bancos, para que los árboles no los solapen. */
  private readonly benchBounds: Array<{ x: number; z: number; width: number; depth: number }> = [];
  /** Bancos colocados (colisión, soporte de salto y obstáculos de peatones). */
  private benchSpots: BenchSpot[] = [];
  /**
   * Promesa que se resuelve cuando terminan de cargar los recursos asíncronos del mundo (texturas
   * superpuestas, árboles GLB y personaje). La pantalla de carga de la escena del juego la espera.
   */
  private readonly readyPromise: Promise<void>;
  /** Carga del árbol GLB, para incluirla en `readyPromise`. */
  private treeLoadPromise: Promise<void> | null = null;
  /** Carga del PNJ que usa el modelo jugable no seleccionado, para incluirla en `readyPromise`. */
  private companionNpcLoadPromise: Promise<void> | null = null;
  /** Asignación activa del modelo jugable no seleccionado (`neighbor` o `mechanic`). */
  readonly companionNpc: CompanionNpcAssignment;
  private readonly follow = new THREE.Vector3();
  /** Posición de la cámara del juego, actualizada desde la escena (para la cúpula del cielo). */
  private readonly viewPosition = new THREE.Vector3();
  private nightness = 0;
  /** 0 a 1: cuánto pesa la luna en la iluminación. Sube al caer la noche y baja al amanecer. */
  private moonlight = 0;
  private batchStats = { merged: 0, meshes: 0 };
  /** Vecinos del reparto: modelo propio con paleta, animados en el bucle del mundo. */
  private readonly npcs: CharacterModel[] = [];
  private readonly sunOffset = new THREE.Vector3(-40, 62, 26);

  constructor(settings: GraphicsSettings, playerCharacter: PlayableCharacter = DEFAULT_CHARACTER) {
    this.settings = settings;
    this.companionNpc = companionNpcAssignment(playerCharacter);
    // El sistema de semáforos lleva el metal estructural con la calidad de texturas del jugador.
    this.signals = new TrafficSignalSystem(settings.textureQuality);
    // Este mundo va a usar malla, textura y clips del personaje: los retiene hasta su `dispose`.
    acquireCharacterAssets();
    this.scene.background = null;
    this.scene.add(this.sky.mesh);
    this.scene.fog = new THREE.Fog(this.dayFog.clone(), 28, settings.drawDistance);
    this.scene.add(this.worldRoot);

    this.ambient = new THREE.HemisphereLight(0xd5e4df, 0x67533e, 1.05);
    this.scene.add(this.ambient);
    // Luz de las farolas: cálida y desde arriba, sin sombras (una sola luz para toda la escena).
    this.streetLight = new THREE.DirectionalLight(0xffc989, 0);
    this.streetLight.position.set(0, 9, 0);
    this.scene.add(this.streetLight);
    this.scene.add(this.streetLight.target);
    this.sun = new THREE.DirectionalLight(0xffdfad, 2.15);
    this.scene.environmentIntensity = 0.72;
    this.sun.position.set(-40, 62, 26);
    this.sun.castShadow = settings.shadows !== 'off';
    this.applyShadowSettings(settings);
    // Cámara de sombra de rango corto que sigue al jugador: sombras nítidas donde se mira.
    this.sun.shadow.camera.left = -46;
    this.sun.shadow.camera.right = 46;
    this.sun.shadow.camera.top = 46;
    this.sun.shadow.camera.bottom = -46;
    this.sun.shadow.camera.near = 8;
    this.sun.shadow.camera.far = 170;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.buildGroundAndRoads();
    this.buildCityBlocks();
    this.buildLandmarks();
    this.buildVegetation();
    // Se captura la carga del árbol GLB para que la pantalla de carga la espere (antes era
    // `void`, fire-and-forget).
    this.treeLoadPromise = this.loadTrees().catch(() => undefined);
    this.buildStreetFurniture();
    this.buildMarkers();
    // Última pasada: funde los cientos de cajas estáticas en una malla por material y celda.
    // Se hace después de construir la ciudad y antes de los sistemas animados (tráfico,
    // peatones, policía), que se marcan como dinámicos y quedan fuera.
    this.batchStaticGeometry();

    this.scene.add(this.signals.root);
    this.traffic = new TrafficSystem(this.signals, this.groundHeightAt);
    this.scene.add(this.traffic.root);
    this.scene.add(this.exhaust.points);
    this.pursuit = new PolicePursuitSystem();
    this.scene.add(this.pursuit.root);
    this.crowd = new CrowdSystem(this.signals, buildSidewalkGraph(), this.groundHeightAt);
    this.scene.add(this.crowd.root);
    // Las farolas ya están colocadas antes que la multitud, así que se le pasan ahora.
    this.refreshCrowdObstacles();
    this.setSettings(settings);
    this.sky.preload(START_HOUR);
    this.rain = this.createRain();
    this.scene.add(this.rain.lines);
    this.createPoliceCars();

    // Los recursos asíncronos del mundo: texturas superpuestas, árbol GLB y personaje. La pantalla
    // de carga de la escena del juego espera a este conjunto antes de desaparecer. Los `catch`
    // aseguran que una carga que falla no deje la promesa colgada: el juego sigue sin esa recurso.
    this.readyPromise = Promise.all([
      whenTexturesReady(),
      this.treeLoadPromise ?? Promise.resolve(),
      loadCharacterAssets().catch(() => undefined),
      this.companionNpcLoadPromise ?? Promise.resolve(),
    ]).then(() => undefined);
  }

  /**
   * Se resuelve cuando terminan de cargar los recursos asíncronos del mundo (texturas, árboles y
   * personaje). La pantalla de carga de la escena del juego la usa para saber cuándo retirarse.
   */
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  /**
   * Funde la geometría estática de la ciudad (ver `batchStaticMeshes`). Los objetos que se mueven
   * o cambian en cada fotograma se marcan con `userData.dynamic` (el aparejo de los polígonos de
   * servicio) y el batcheo los deja intactos; tráfico, peatones y policía viven en grupos aparte.
   */
  private batchStaticGeometry(): void {
    const result = batchStaticMeshes(this.worldRoot);
    this.batchStats = result;
    logger.info(
      `Geometría estática fusionada: ${result.merged} mallas → ${result.meshes} (una por material y celda).`,
    );
  }

  /** Resumen de la fusión para la HUD de depuración y las pruebas. */
  get batching(): { merged: number; meshes: number } {
    return this.batchStats;
  }

  /** Velocidad del reloj de juego (1 = tiempo real, hasta 360 = 6 h de juego por minuto real). */
  setTimeScale(scale: number): void {
    this.timeScale = THREE.MathUtils.clamp(scale, TIME_SCALE_MIN, TIME_SCALE_MAX);
  }

  get currentTimeScale(): number {
    return this.timeScale;
  }

  get timeLabel(): string {
    return `${String(this.clockLabel.hours).padStart(2, '0')}:${String(this.clockLabel.minutes).padStart(2, '0')}`;
  }

  get isNight(): boolean {
    return this.clockLabel.hours >= 21 || this.clockLabel.hours < 7;
  }

  get weather(): 'clear' | 'rain' | 'night' {
    if (this.elapsed % 105 > 72) return 'rain';
    return this.isNight ? 'night' : 'clear';
  }

  setSettings(settings: GraphicsSettings): void {
    const previousTextureQuality = this.settings.textureQuality;
    this.settings = { ...settings };
    if (previousTextureQuality !== settings.textureQuality && this.buildingMaterials.length) {
      this.replaceFacadeTextures(settings.textureQuality);
    }
    this.traffic.setDensity(settings.trafficDensity);
    this.crowd.setDensity(settings.pedestrianDensity);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.far = settings.drawDistance;
    this.sun.castShadow = settings.shadows !== 'off';
    this.applyShadowSettings(settings);
  }

  private applyShadowSettings(settings: GraphicsSettings): void {
    const size = settings.shadows === 'pcf' ? 2048 : settings.shadows === 'basic' ? 1024 : 512;
    if (this.sun.shadow.map && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.shadow.mapSize.set(size, size);
  }

  /** Iluminación actual para la capa de post-proceso (dirección hacia el sol, color, noche). */
  get atmosphere(): {
    sunDirection: THREE.Vector3;
    sunColor: THREE.Color;
    fogColor: THREE.Color;
    nightness: number;
  } {
    return {
      sunDirection: this.sunOffset.clone(),
      sunColor: this.sun.color,
      fogColor: this.scene.fog instanceof THREE.Fog ? this.scene.fog.color : this.dayFog,
      nightness: this.nightness,
    };
  }

  /** La escena informa de la posición de la cámara para centrar la cúpula del cielo. */
  setViewPosition(position: THREE.Vector3): void {
    this.viewPosition.copy(position);
  }

  /**
   * Enlaza el renderer para construir el IBL del cielo (las cubemaps se suben a GPU y se
   * prefiltrtan). Se llama una sola vez desde `GameScene`, que es quien tiene el contexto.
   */
  attachRenderer(renderer: THREE.WebGLRenderer): void {
    if (this.skyEnvironment) return;
    this.skyEnvironment = new SkyEnvironment(renderer);
  }

  add(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  /** Elevación exacta de la superficie visible en `(x, z)` (incluyendo el circuito de derrape). */
  readonly groundHeightAt = (x: number, z: number): number =>
    sampleGroundHeight(x, z, this.driftTrack.contains(x, z, 0));

  nearestTrafficVehicle(position: THREE.Vector3, maxDistance: number): TrafficVehicleInfo | null {
    return this.traffic.nearest(position.x, position.z, maxDistance);
  }

  holdTrafficVehicle(id: number, held: boolean): void {
    this.traffic.setHeld(id, held);
  }

  hijackTrafficVehicle(id: number): TrafficVehicleInfo | null {
    return this.traffic.hijack(id);
  }

  ejectTrafficDriver(x: number, z: number, awayFromX: number, awayFromZ: number): void {
    this.crowd.spawnEjectedPedestrian(x, z, awayFromX, awayFromZ);
  }

  update(
    delta: number,
    playerPosition: THREE.Vector3,
    heat: number,
    options?: {
      colliderRadius?: number;
      onPedestrianKilled?: () => void;
      trafficObstacles?: readonly TrafficObstacle[];
    },
  ): void {
    this.elapsed += delta;
    this.follow.set(playerPosition.x, 0, playerPosition.z);
    this.sun.target.position.copy(this.follow);
    const drawDistance = this.settings.drawDistance;
    const mobile = isMobileDevice();
    this.traffic.setDensity(this.settings.trafficDensity * (this.isNight ? 0.45 : 1));
    const pedestrianObstacles = this.crowd.trafficObstacles();
    const trafficObstacles = options?.trafficObstacles?.length
      ? [...options.trafficObstacles, ...pedestrianObstacles]
      : pedestrianObstacles;
    this.traffic.update(
      delta,
      this.exhaust,
      playerPosition,
      drawDistance + 12,
      mobile ? 36 : 60,
      trafficObstacles,
    );
    // La multitud navega por su propia red de aceras: no pisa la calzada salvo por los pasos de
    // cebra. El aviso de atropello se engancha con un setter, no por argumento.
    this.crowd.setOnPedestrianKilled(options?.onPedestrianKilled ?? null);
    this.crowd.update(delta, {
      x: playerPosition.x,
      z: playerPosition.z,
      radius: options?.colliderRadius,
    });
    this.updateClockAndLighting(delta);
    this.plantedTrees?.update(playerPosition, drawDistance);
    this.updateMarkers();
    this.updateRain(delta, playerPosition);
    this.updatePolice(delta, playerPosition, heat, options?.trafficObstacles);
    this.pursuit.update(delta, playerPosition, heat);
    const propRangeSq = (drawDistance + 10) * (drawDistance + 10);
    for (const npc of this.npcs) {
      const dx = npc.root.position.x - playerPosition.x;
      const dz = npc.root.position.z - playerPosition.z;
      const visible = dx * dx + dz * dz <= propRangeSq;
      if (npc.root.visible !== visible) npc.root.visible = visible;
      if (visible) npc.update(delta);
    }
    this.exhaust.update(delta);
    // Fuentes: agua dinámica y chorrero solo se animan dentro de la distancia de visión real.
    for (const fountain of this.fountains) {
      fountain.root.getWorldPosition(this.tmpFountainPos);
      const dx = this.tmpFountainPos.x - playerPosition.x;
      const dz = this.tmpFountainPos.z - playerPosition.z;
      const visible = dx * dx + dz * dz <= propRangeSq;
      if (fountain.root.visible !== visible) fountain.root.visible = visible;
      if (visible) fountain.update(delta);
    }
  }

  setActiveMarker(markerId: string): void {
    this.activeMarker = markerId;
    for (const [id, visual] of this.markerVisuals) {
      const isActive = id === markerId;
      visual.beamMaterial.opacity = isActive ? 0.2 : 0.065;
      visual.ring.scale.setScalar(isActive ? 1.15 : 0.82);
    }
  }

  markerPosition(markerId: string): THREE.Vector3 | null {
    const visual = this.markerVisuals.get(markerId);
    return visual ? new THREE.Vector3(visual.definition.x, 0, visual.definition.z) : null;
  }

  nearestMarker(
    position: THREE.Vector3,
  ): { marker: WorldMarkerDefinition; distance: number } | null {
    let nearest: { marker: WorldMarkerDefinition; distance: number } | null = null;
    for (const marker of WORLD_MARKERS) {
      const distance = Math.hypot(marker.x - position.x, marker.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { marker, distance };
    }
    return nearest;
  }

  nearestLandmark(
    position: THREE.Vector3,
  ): { landmark: LandmarkDefinition; distance: number } | null {
    let nearest: { landmark: LandmarkDefinition; distance: number } | null = null;
    for (const landmark of MADRID_LANDMARKS) {
      const distance = Math.hypot(landmark.x - position.x, landmark.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { landmark, distance };
    }
    return nearest;
  }

  /** Bancos colocados en el mundo (solo lectura). */
  get benches(): readonly BenchSpot[] {
    return this.benchSpots;
  }

  /** Los peatones no pisan el anillo ni los bordillos de las rotondas. */
  canWalkTo(x: number, z: number): boolean {
    return this.canMoveTo(x, z, 0.3) && !nearRoundabout(x, z, ROUNDABOUT_BLOCK);
  }

  canMoveTo(x: number, z: number, radius = 0.52, footY = -Infinity): boolean {
    if (x < -CITY_LIMIT || z > CITY_LIMIT || z < -100) return false;
    // Al este de la ciudad solo hay calzada del circuito de derrape.
    if (x > CITY_EAST_EDGE && !this.driftTrack.contains(x, z, radius)) return false;
    // La isla central es sólida; el anillo sigue siendo calzada para el jugador.
    for (const roundabout of ROUNDABOUTS) {
      if (Math.hypot(x - roundabout.x, z - roundabout.z) < RING.inner + radius) return false;
    }
    for (const building of this.buildingBounds) {
      const nearestX = Math.max(
        building.x - building.width / 2,
        Math.min(x, building.x + building.width / 2),
      );
      const nearestZ = Math.max(
        building.z - building.depth / 2,
        Math.min(z, building.z + building.depth / 2),
      );
      if (Math.hypot(x - nearestX, z - nearestZ) < radius) return false;
    }
    for (const solid of this.solidBounds) {
      const nearestX = Math.max(solid.x - solid.width / 2, Math.min(x, solid.x + solid.width / 2));
      const nearestZ = Math.max(solid.z - solid.depth / 2, Math.min(z, solid.z + solid.depth / 2));
      if (Math.hypot(x - nearestX, z - nearestZ) < radius) return false;
    }
    for (const tree of this.treeBounds) {
      if (Math.hypot(x - tree.x, z - tree.z) < radius + tree.radius) return false;
    }
    const stepClearance = 0.26;
    // Fuentes de parques y fuente rectangular de la Plaza del Ayuntamiento (se puede saltar al brocal).
    for (const fountain of EXTERIOR_FOUNTAIN_COLLIDERS) {
      const hits =
        fountain.kind === 'circle'
          ? Math.hypot(x - fountain.x, z - fountain.z) < fountain.radius + radius
          : (() => {
              const nx = Math.max(
                fountain.x - fountain.width * 0.5,
                Math.min(x, fountain.x + fountain.width * 0.5),
              );
              const nz = Math.max(
                fountain.z - fountain.depth * 0.5,
                Math.min(z, fountain.z + fountain.depth * 0.5),
              );
              return Math.hypot(x - nx, z - nz) < radius;
            })();
      if (hits && fountain.topY > footY + stepClearance) return false;
    }
    // Bancos orientados (`+Z` frente): bloquean lateralmente, permiten saltar sobre el asiento.
    for (const bench of this.benchSpots) {
      if ((bench.x - x) ** 2 + (bench.z - z) ** 2 > (1.2 + radius) ** 2) continue;
      const fx = Math.sin(bench.yaw);
      const fz = Math.cos(bench.yaw);
      if (circleObbGap(x, z, radius, bench.x, bench.z, fx, fz, BENCH_DEPTH, BENCH_LENGTH) >= 0) {
        continue;
      }
      if (bench.y + BENCH_SEAT_HEIGHT > footY + stepClearance) return false;
    }
    // Los mástiles de las farolas también son sólidos, pero solo se miran las de la celda.
    const cellX = Math.floor(x / LAMP_CELL);
    const cellZ = Math.floor(z / LAMP_CELL);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const nearby = this.lampGrid.get(`${cellX + dx},${cellZ + dz}`);
        if (!nearby) continue;
        for (const lamp of nearby) {
          if (Math.hypot(x - lamp.x, z - lamp.z) < radius + 0.16) return false;
        }
      }
    }
    return true;
  }

  /**
   * Comprueba si un vehículo orientado (OBB) cabe sin chocar con edificios, vallas, rotondas,
   * árboles, farolas, bancos ni fuentes.
   */
  canVehicleMoveTo(x: number, z: number, yaw: number, length: number, width: number): boolean {
    const { fx, fz } = vehicleForward(yaw);
    const wallLen = length * 0.94;
    const wallWid = width * 0.94;
    const extent = Math.hypot(wallLen, wallWid) * 0.5;
    if (x < -CITY_LIMIT + extent || z > CITY_LIMIT - extent || z < -100 + extent) return false;
    if (x > CITY_EAST_EDGE && !this.driftTrack.contains(x, z, wallWid * 0.45)) return false;

    for (const roundabout of ROUNDABOUTS) {
      if ((roundabout.x - x) ** 2 + (roundabout.z - z) ** 2 > (RING.inner + extent) ** 2) continue;
      if (
        circleObbGap(roundabout.x, roundabout.z, RING.inner, x, z, fx, fz, wallLen, wallWid) < 0
      ) {
        return false;
      }
    }
    for (const building of this.buildingBounds) {
      const reach = Math.max(building.width, building.depth) * 0.5 + extent;
      if (Math.abs(building.x - x) > reach || Math.abs(building.z - z) > reach) continue;
      if (
        obbAabbGap(
          x,
          z,
          fx,
          fz,
          wallLen,
          wallWid,
          building.x,
          building.z,
          building.width,
          building.depth,
        ) < 0
      ) {
        return false;
      }
    }
    for (const solid of this.solidBounds) {
      const reach = Math.max(solid.width, solid.depth) * 0.5 + extent;
      if (Math.abs(solid.x - x) > reach || Math.abs(solid.z - z) > reach) continue;
      if (
        obbAabbGap(x, z, fx, fz, wallLen, wallWid, solid.x, solid.z, solid.width, solid.depth) < 0
      ) {
        return false;
      }
    }
    for (const tree of this.treeBounds) {
      const reach = tree.radius + extent;
      if ((tree.x - x) ** 2 + (tree.z - z) ** 2 > reach * reach) continue;
      if (circleObbGap(tree.x, tree.z, tree.radius, x, z, fx, fz, wallLen, wallWid) < 0)
        return false;
    }
    for (const fountain of EXTERIOR_FOUNTAIN_COLLIDERS) {
      if (fountain.kind === 'circle') {
        const reach = fountain.radius + extent;
        if ((fountain.x - x) ** 2 + (fountain.z - z) ** 2 > reach * reach) continue;
        if (
          circleObbGap(fountain.x, fountain.z, fountain.radius, x, z, fx, fz, length, width) < 0
        ) {
          return false;
        }
      } else {
        const reach = Math.max(fountain.width, fountain.depth) * 0.5 + extent;
        if (Math.abs(fountain.x - x) > reach || Math.abs(fountain.z - z) > reach) continue;
        if (
          obbAabbGap(
            x,
            z,
            fx,
            fz,
            length,
            width,
            fountain.x,
            fountain.z,
            fountain.width,
            fountain.depth,
          ) < 0
        ) {
          return false;
        }
      }
    }
    for (const bench of this.benchSpots) {
      if ((bench.x - x) ** 2 + (bench.z - z) ** 2 > (1.2 + extent) ** 2) continue;
      const bfx = Math.sin(bench.yaw);
      const bfz = Math.cos(bench.yaw);
      if (
        obbGap(
          x,
          z,
          fx,
          fz,
          wallLen,
          wallWid,
          bench.x,
          bench.z,
          bfx,
          bfz,
          BENCH_DEPTH,
          BENCH_LENGTH,
        ) < 0
      ) {
        return false;
      }
    }
    const cellX = Math.floor(x / LAMP_CELL);
    const cellZ = Math.floor(z / LAMP_CELL);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const nearby = this.lampGrid.get(`${cellX + dx},${cellZ + dz}`);
        if (!nearby) continue;
        for (const lamp of nearby) {
          if (circleObbGap(lamp.x, lamp.z, 0.16, x, z, fx, fz, wallLen, wallWid) < 0) return false;
        }
      }
    }
    return true;
  }

  vehicleCollision(x: number, z: number, radius: number, footY = -Infinity): boolean {
    if (this.traffic.collides(x, z, radius, footY)) return true;
    const stepClearance = 0.26;
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      const px = police.root.position.x;
      const pz = police.root.position.z;
      const { fx, fz } = vehicleForward(police.root.rotation.y);
      if (
        circleObbGap(
          x,
          z,
          radius,
          px,
          pz,
          fx,
          fz,
          police.definition.length,
          police.definition.width,
        ) >= 0
      ) {
        continue;
      }
      if (footY > -Infinity) {
        const topY =
          police.root.position.y +
          vehicleSurfaceHeight(
            police.definition,
            vehicleLocalZ(x, z, px, pz, police.root.rotation.y),
          );
        if (topY <= footY + stepClearance) continue;
      }
      return true;
    }
    return false;
  }

  /** Comprobación OBB exacta (SAT 2D) contra coches de tráfico y patrullas visibles. */
  vehicleObbCollision(
    x: number,
    z: number,
    yaw: number,
    length: number,
    width: number,
    excludePoliceIndex = -1,
  ): boolean {
    if (this.traffic.collidesObb(x, z, yaw, length, width)) return true;
    const { fx, fz } = vehicleForward(yaw);
    for (let i = 0; i < this.policeCars.length; i += 1) {
      if (i === excludePoliceIndex) continue;
      const police = this.policeCars[i];
      if (!police.root.visible) continue;
      const { fx: pfx, fz: pfz } = vehicleForward(police.root.rotation.y);
      if (
        obbGap(
          x,
          z,
          fx,
          fz,
          length,
          width,
          police.root.position.x,
          police.root.position.z,
          pfx,
          pfz,
          police.definition.length,
          police.definition.width,
        ) < 0
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Cota más alta de superficie pisable del mundo (bancos, brocales de fuente y patrullas) bajo
   * `(x, z)` alcanzable desde `footY`. Devuelve `-Infinity` si no hay ninguna plataforma encima.
   */
  supportHeightAt(x: number, z: number, radius: number, footY: number): number {
    const stepClearance = 0.26;
    let best = -Infinity;
    for (const bench of this.benchSpots) {
      if ((bench.x - x) ** 2 + (bench.z - z) ** 2 > (1.2 + radius) ** 2) continue;
      const fx = Math.sin(bench.yaw);
      const fz = Math.cos(bench.yaw);
      if (circleObbGap(x, z, radius, bench.x, bench.z, fx, fz, BENCH_DEPTH, BENCH_LENGTH) >= 0) {
        continue;
      }
      const localF = (x - bench.x) * fx + (z - bench.z) * fz;
      const backTop = bench.y + BENCH_BACK_HEIGHT;
      const seatTop = bench.y + BENCH_SEAT_HEIGHT;
      const top = localF < -0.14 && backTop <= footY + stepClearance ? backTop : seatTop;
      if (top <= footY + stepClearance && top > best) best = top;
    }
    for (const fountain of EXTERIOR_FOUNTAIN_COLLIDERS) {
      if (fountain.topY > footY + stepClearance || fountain.topY <= best) continue;
      const hits =
        fountain.kind === 'circle'
          ? Math.hypot(x - fountain.x, z - fountain.z) < fountain.radius + radius
          : (() => {
              const nx = Math.max(
                fountain.x - fountain.width * 0.5,
                Math.min(x, fountain.x + fountain.width * 0.5),
              );
              const nz = Math.max(
                fountain.z - fountain.depth * 0.5,
                Math.min(z, fountain.z + fountain.depth * 0.5),
              );
              return Math.hypot(x - nx, z - nz) < radius;
            })();
      if (hits) best = fountain.topY;
    }
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      const px = police.root.position.x;
      const pz = police.root.position.z;
      const { fx, fz } = vehicleForward(police.root.rotation.y);
      if (
        circleObbGap(
          x,
          z,
          radius,
          px,
          pz,
          fx,
          fz,
          police.definition.length,
          police.definition.width,
        ) >= 0
      ) {
        continue;
      }
      const top =
        police.root.position.y +
        vehicleSurfaceHeight(
          police.definition,
          vehicleLocalZ(x, z, px, pz, police.root.rotation.y),
        );
      if (top <= footY + stepClearance && top > best) best = top;
    }
    return best;
  }

  /** Expulsa suavemente al jugador si un coche de tráfico o policía lo invade lateralmente. */
  pushCircleOutOfVehicles(
    x: number,
    z: number,
    radius: number,
    footY: number,
  ): PushVector2D | null {
    const stepClearance = 0.26;
    const trafficPush = this.traffic.pushCircleOut(x, z, radius, footY, stepClearance);
    let px = trafficPush ? trafficPush.x : 0;
    let pz = trafficPush ? trafficPush.z : 0;
    let hit = Boolean(trafficPush);
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      const cx = police.root.position.x;
      const cz = police.root.position.z;
      const { fx, fz } = vehicleForward(police.root.rotation.y);
      const push = circleObbPush(
        x + px,
        z + pz,
        radius,
        cx,
        cz,
        fx,
        fz,
        police.definition.length,
        police.definition.width,
      );
      if (!push) continue;
      const top =
        police.root.position.y +
        vehicleSurfaceHeight(
          police.definition,
          vehicleLocalZ(x + px, z + pz, cx, cz, police.root.rotation.y),
        );
      if (top <= footY + stepClearance) continue;
      px += push.x;
      pz += push.z;
      hit = true;
    }
    return hit ? { x: px, z: pz } : null;
  }

  nearestPoliceDistance(position: THREE.Vector3): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      nearest = Math.min(nearest, police.root.position.distanceTo(position));
    }
    return nearest;
  }

  policePositions(): Array<{ x: number; z: number }> {
    return this.policeCars
      .filter((police) => police.root.visible)
      .map((police) => ({ x: police.root.position.x, z: police.root.position.z }));
  }

  scarePedestrians(x: number, z: number): boolean {
    return this.crowd.scareNear(x, z);
  }

  crimeReported(position: THREE.Vector3): void {
    this.policeCars.forEach((police, index) => {
      police.root.visible = true;
      const px = position.x + (index ? -26 : 24);
      const pz = position.z + (index ? 22 : -24);
      police.root.position.set(px, this.groundHeightAt(px, pz), pz);
      police.phase = index * 1.7;
    });
  }

  dispose(): void {
    this.treesDisposed = true;
    // No dejar cargas de texturas colgadas entre partidas: si el mundo se libera a mitad de carga,
    // el contador se reinicia para que la siguiente pantalla de carga no espera a cargas fantasma.
    resetTextureTracker();
    for (const npc of this.npcs) {
      npc.root.removeFromParent();
      npc.dispose();
    }
    this.npcs.length = 0;
    // Suelta la referencia de módulo: si este era el último mundo, libera malla y textura.
    releaseCharacterAssets();
    this.sky.dispose();
    this.skyEnvironment?.dispose();
    this.skyEnvironment = null;
    this.plantedTrees?.dispose();
    this.plantedTrees = null;
    for (const fountain of this.fountains) {
      fountain.root.removeFromParent();
      fountain.dispose();
    }
    this.fountains.length = 0;
    this.civicBuildings?.dispose();
    this.civicBuildings = null;
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      if (!(
        object instanceof THREE.Mesh ||
        object instanceof THREE.Points ||
        object instanceof THREE.LineSegments
      )) {
        return;
      }
      // La malla del personaje es **compartida** entre instancias y sobrevive al mundo (vive en
      // el caché de `character-model`): liberarla aquí dejaría a los personajes del siguiente
      // mundo sin geometría. Su dueño es ese caché, no la escena.
      if (object.userData.sharedGeometry) return;
      geometries.add(object.geometry);
      const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
      objectMaterials.forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    const textures = new Set<THREE.Texture>();
    materials.forEach((material) => {
      const mapped = material as THREE.MeshStandardMaterial;
      // `color.webp` es compartida por todos los personajes y vive en el caché: no se libera aquí.
      if (mapped.map && !mapped.userData.sharedTexture) textures.add(mapped.map);
      if (mapped.bumpMap) textures.add(mapped.bumpMap);
      if (mapped.emissiveMap) textures.add(mapped.emissiveMap);
      material.dispose();
    });
    textures.forEach((texture) => texture.dispose());
    this.exhaust.dispose();
    this.sun.shadow.map?.dispose();
  }

  private buildGroundAndRoads(): void {
    const groundMaterial = standard(0xffffff);
    groundMaterial.map = makeGroundTexture(this.settings.textureQuality);
    groundMaterial.roughness = 1;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(232, 232), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.08, 0);
    ground.receiveShadow = true;
    this.worldRoot.add(ground);
    // Ampliación del terreno hacia el este para el circuito de derrape (x 116 a 160).
    const eastGround = new THREE.Mesh(new THREE.PlaneGeometry(44, 232), groundMaterial);
    eastGround.rotation.x = -Math.PI / 2;
    eastGround.position.set(138, -0.08, 0);
    eastGround.receiveShadow = true;
    this.worldRoot.add(eastGround);
    this.worldRoot.add(buildDriftTrack(this.driftTrack, this.settings.textureQuality));
    this.worldRoot.add(buildParkingLots(this.settings.textureQuality));
    this.worldRoot.add(buildEastFence(CITY_EAST_EDGE));

    const asphaltMaterial = standard(0xffffff);
    asphaltMaterial.map = makeAsphaltTexture(this.settings.textureQuality, true);
    asphaltMaterial.roughness = 0.96;
    // Aceras variadas por zona: baldosas y adoquín hexagonal en el centro, hormigón liso y
    // pavimento de arena en los barrios exteriores. El trazado de calles es único.
    const concreteSidewalk = standard(0xffffff);
    concreteSidewalk.map = makeSmoothConcreteTexture(this.settings.textureQuality);
    concreteSidewalk.roughness = 0.95;
    const pavedSidewalk = standard(0xffffff);
    pavedSidewalk.map = makeSidewalkTexture(this.settings.textureQuality);
    pavedSidewalk.roughness = 0.94;
    const tileSidewalk = standard(0xffffff);
    tileSidewalk.map = makeTileSidewalkTexture(this.settings.textureQuality);
    tileSidewalk.roughness = 0.9;
    const hexSidewalk = standard(0xffffff);
    hexSidewalk.map = makeCobbleTexture(this.settings.textureQuality, 'hex', 0.42, 0.42);
    hexSidewalk.roughness = 0.92;
    const curbMaterial = standard(0xcbc6bc);
    curbMaterial.map = makeStoneTexture('granite', 0.35, 0.35);
    curbMaterial.roughness = 0.92;
    this.worldRoot.add(
      buildHistoricStreetSurfaces({
        asphalt: asphaltMaterial,
        sidewalk: (x, z) => {
          const checker = (Math.floor(x / 32) + Math.floor(z / 32)) % 2 === 0;
          if (isCentralZone(x, z)) return checker ? tileSidewalk : hexSidewalk;
          return checker ? concreteSidewalk : pavedSidewalk;
        },
        curb: curbMaterial,
      }),
    );

    // Un único paso de cebra perpendicular por cada brazo entrante de un cruce semaforizado real
    // (grado >= 2): evita bandas en fondos de saco y cruces solapados con z-fighting.
    const crosswalkCenters: Array<{ x: number; z: number }> = [];
    const crosswalkBars: Array<{ x: number; z: number; yaw: number }> = [];
    for (const signal of SIGNAL_INTERSECTIONS) {
      const arms: Array<{ tx: number; tz: number; width: number; length: number }> = [];
      for (const route of MADRID_STREETS) {
        for (let i = 0; i < route.points.length; i += 1) {
          const current = streetJunction(route.points[i]);
          if (Math.hypot(current.x - signal.x, current.z - signal.z) > 0.5) continue;
          for (const neighborIndex of [i - 1, i + 1]) {
            if (neighborIndex < 0 || neighborIndex >= route.points.length) continue;
            const neighbor = streetJunction(route.points[neighborIndex]);
            const dx = neighbor.x - current.x;
            const dz = neighbor.z - current.z;
            const length = Math.hypot(dx, dz);
            if (length < 10) continue;
            const tx = dx / length;
            const tz = dz / length;
            // Descarta brazos duplicados o casi colineales en la misma dirección (< 28°).
            if (arms.some((arm) => arm.tx * tx + arm.tz * tz > 0.88)) continue;
            arms.push({ tx, tz, width: route.width, length });
          }
        }
      }
      if (arms.length < 2) continue;
      for (const arm of arms) {
        let placed: { x: number; z: number } | null = null;
        for (let step = 0; step < 5; step += 1) {
          const setback = Math.max(6.8, arm.width * 0.78) + step * 1.1;
          if (setback > arm.length - 5) break;
          const cx = signal.x + arm.tx * setback;
          const cz = signal.z + arm.tz * setback;
          if (!isMadridRoad(cx, cz)) continue;
          if (nearRoundabout(cx, cz, ROUNDABOUT_BLOCK)) continue;
          if (crosswalkCenters.some((other) => Math.hypot(other.x - cx, other.z - cz) < 4.2)) {
            continue;
          }
          placed = { x: cx, z: cz };
          break;
        }
        if (!placed) continue;
        crosswalkCenters.push(placed);
        const yaw = Math.atan2(-arm.tz, arm.tx);
        const nx = -arm.tz;
        const nz = arm.tx;
        const span = Math.max(3.4, arm.width - 1.8);
        const count = Math.max(4, Math.floor(span / 0.68));
        for (let stripe = 0; stripe < count; stripe += 1) {
          const offset = (stripe - (count - 1) / 2) * (span / Math.max(1, count - 1));
          crosswalkBars.push({
            x: placed.x + nx * offset,
            z: placed.z + nz * offset,
            yaw,
          });
        }
      }
    }

    // Pasos secundarios sin semáforo en cruces residenciales. Se colocan retirados del centro de
    // la intersección, uno por brazo, y se deduplican con los ya creados en los cruces principales.
    // Así la pintura coincide con la red peatonal: nunca se invita a cruzar en mitad de una manzana.
    const junctionUse = new Map<string, number>();
    for (const route of MADRID_STREETS) {
      for (const id of route.points) junctionUse.set(id, (junctionUse.get(id) ?? 0) + 1);
    }
    for (const route of MADRID_STREETS) {
      for (let index = 0; index < route.points.length; index += 1) {
        const id = route.points[index];
        if ((junctionUse.get(id) ?? 0) < 2) continue;
        const junction = streetJunction(id);
        for (const neighborIndex of [index - 1, index + 1]) {
          if (neighborIndex < 0 || neighborIndex >= route.points.length) continue;
          const neighbor = streetJunction(route.points[neighborIndex]);
          const dx = neighbor.x - junction.x;
          const dz = neighbor.z - junction.z;
          const length = Math.hypot(dx, dz);
          if (length < 14) continue;
          const tx = dx / length;
          const tz = dz / length;
          const setback = Math.max(6.2, route.width * 0.72);
          const cx = junction.x + tx * setback;
          const cz = junction.z + tz * setback;
          if (!isMadridRoad(cx, cz) || nearRoundabout(cx, cz, ROUNDABOUT_BLOCK)) continue;
          if (crosswalkCenters.some((other) => Math.hypot(other.x - cx, other.z - cz) < 4.2)) {
            continue;
          }
          crosswalkCenters.push({ x: cx, z: cz });
          const yaw = Math.atan2(-tz, tx);
          const nx = -tz;
          const nz = tx;
          const span = Math.max(3.4, route.width - 1.8);
          const count = Math.max(4, Math.floor(span / 0.68));
          for (let stripe = 0; stripe < count; stripe += 1) {
            const offset = (stripe - (count - 1) / 2) * (span / Math.max(1, count - 1));
            crosswalkBars.push({ x: cx + nx * offset, z: cz + nz * offset, yaw });
          }
        }
      }
    }

    // Marcas de carril muestreadas a lo largo de las polilíneas históricas, sin pisar cebras ni rotondas.
    const dashes: Array<{ x: number; z: number; yaw: number }> = [];
    for (const route of MADRID_STREETS) {
      for (let segment = 1; segment < route.points.length; segment += 1) {
        const a = streetJunction(route.points[segment - 1]);
        const b = streetJunction(route.points[segment]);
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        const yaw = Math.atan2(-dz, dx);
        for (let distance = 8; distance < length - 8; distance += 8) {
          const t = distance / length;
          const x = a.x + dx * t;
          const z = a.z + dz * t;
          if (nearRoundabout(x, z, ROUNDABOUT_BLOCK)) continue;
          if (crosswalkCenters.some((cw) => Math.hypot(cw.x - x, cw.z - z) < 2.9)) continue;
          dashes.push({ x, z, yaw });
        }
      }
    }
    const dashObject = new THREE.Object3D();
    if (dashes.length) {
      const dashMaterial = standard(0xd8cda9);
      dashMaterial.polygonOffset = true;
      dashMaterial.polygonOffsetFactor = -1;
      dashMaterial.polygonOffsetUnits = -1;
      const dashMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(2.8, 0.008, 0.12),
        dashMaterial,
        dashes.length,
      );
      dashes.forEach((dash, index) => {
        dashObject.position.set(dash.x, 0.045, dash.z);
        dashObject.rotation.y = dash.yaw;
        dashObject.updateMatrix();
        dashMesh.setMatrixAt(index, dashObject.matrix);
      });
      dashMesh.receiveShadow = true;
      this.worldRoot.add(dashMesh);
    }

    if (crosswalkBars.length) {
      const crosswalkMaterial = standard(0xdcd8c6);
      crosswalkMaterial.polygonOffset = true;
      crosswalkMaterial.polygonOffsetFactor = -2;
      crosswalkMaterial.polygonOffsetUnits = -2;
      const crosswalks = new THREE.InstancedMesh(
        new THREE.BoxGeometry(2.5, 0.008, 0.34),
        crosswalkMaterial,
        crosswalkBars.length,
      );
      crosswalkBars.forEach((entry, index) => {
        dashObject.position.set(entry.x, 0.046, entry.z);
        dashObject.rotation.y = entry.yaw;
        dashObject.updateMatrix();
        crosswalks.setMatrixAt(index, dashObject.matrix);
      });
      crosswalks.receiveShadow = true;
      this.worldRoot.add(crosswalks);
    }

    const rbMaterials = roundaboutMaterials(
      { asphalt: asphaltMaterial, stone: standard(0xdcd7cc) },
      this.settings.textureQuality,
    );
    const { fountains } = buildRoundabouts(this.worldRoot, rbMaterials);
    this.fountains.push(...fountains);
    const parkFountains = buildParksAndTownHallPlaza(
      this.worldRoot,
      rbMaterials,
      this.settings.textureQuality,
    );
    this.fountains.push(...parkFountains);

    addBox(this.worldRoot, [13, 0.18, 40], asphaltMaterial, [0, -0.04, -89]);
    for (let x = -5; x <= 5; x += 2) {
      addBox(this.worldRoot, [0.15, 0.035, 3], standard(0xd6c278), [x, 0.08, -75]);
    }
  }

  private buildCityBlocks(): void {
    const records = fillerBuildings();
    this.buildingBounds.push(...records);
    if (!records.length) return;

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const variantCount = 7;
    this.buildingMaterials = Array.from({ length: variantCount }, (_, variant) => {
      const facade = makeFacadeTexture(this.settings.textureQuality, variant);
      return new THREE.MeshStandardMaterial({
        map: facade,
        emissive: 0xffb866,
        emissiveIntensity: 0,
        roughness: 0.9,
        metalness: 0.01,
      });
    });
    const roofMaterials = [0, 1, 2].map((roofVariant) => {
      const mat = standard(0xffffff);
      mat.map = makeRoofTexture(this.settings.textureQuality, roofVariant);
      mat.roughness = 0.96;
      return mat;
    });
    const object = new THREE.Object3D();
    for (let variant = 0; variant < variantCount; variant += 1) {
      const subset = records
        .map((record, index) => ({ record, index }))
        .filter(({ index }) => index % variantCount === variant);
      if (!subset.length) continue;
      const facade = this.buildingMaterials[variant];
      const roofMaterial = roofMaterials[variant % roofMaterials.length];
      const buildings = new THREE.InstancedMesh(
        cube,
        [facade, facade, roofMaterial, roofMaterial, facade, facade],
        subset.length,
      );
      buildings.castShadow = true;
      buildings.receiveShadow = true;
      subset.forEach(({ record }, index) => {
        object.position.set(record.x, record.height / 2, record.z);
        object.scale.set(record.width, record.height, record.depth);
        object.rotation.set(0, 0, 0);
        object.updateMatrix();
        buildings.setMatrixAt(index, object.matrix);
      });
      buildings.instanceMatrix.needsUpdate = true;
      buildings.frustumCulled = true;
      this.worldRoot.add(buildings);
    }

    this.facadeDetails = buildBuildingDetails(
      this.worldRoot,
      records.map((record) => ({ ...record, mode: 'full' as const })),
    );

    const rooftopConcrete = standard(0xd2cdc2);
    rooftopConcrete.map = makeConcreteTexture('low', 'light', 2, 1);
    const rooftopBlock = standard(0xc4c0b6);
    rooftopBlock.map = makeBrickWallTexture('low', 'block', 2, 1);
    const rooftopMetal = standard(0xbec2c4);
    rooftopMetal.map = makeMetalTexture('low', 0);
    rooftopMetal.metalness = 0.55;
    rooftopMetal.roughness = 0.5;
    const rooftop = new THREE.Group();
    for (const [index, building] of records.entries()) {
      if (index % 4 !== 0) continue;
      addBox(
        rooftop,
        [building.width * 0.5, 1.2, building.depth * 0.28],
        index % 2 ? rooftopConcrete : rooftopBlock,
        [building.x + 0.7, building.height + 0.6, building.z],
      );
      addBox(rooftop, [0.12, 1.8, 0.12], rooftopMetal, [
        building.x - building.width * 0.25,
        building.height + 0.9,
        building.z,
      ]);
    }
    this.worldRoot.add(rooftop);
  }

  private buildLandmarks(): void {
    // Negocios, desguace, fábrica y naves exteriores: todo sale del plano de parcelas.
    const businesses = buildBusinesses(this.worldRoot, this.settings.textureQuality);
    this.buildingBounds.push(...businesses.records);
    this.solidBounds.push(...businesses.solids);
    const civic = buildCivicBuildings(this.worldRoot, this.settings.textureQuality);
    this.civicBuildings = civic;
    this.buildingBounds.push(...civic.records);
  }

  /**
   * Recalcula lo que los peatones tienen que esquivar en la acera: farolas y troncos de árbol.
   * Se llama al colocar cada grupo, porque las farolas están desde el principio pero los árboles
   * llegan por red y pueden aparecer más tarde.
   */
  private refreshCrowdObstacles(): void {
    const fountainObstacles: Array<{ x: number; z: number; radius: number }> = [];
    for (const f of EXTERIOR_FOUNTAIN_COLLIDERS) {
      if (f.kind === 'circle') {
        fountainObstacles.push({ x: f.x, z: f.z, radius: f.radius + 0.15 });
      } else {
        // Dos/tres discos cubriendo el pilón rectangular para que los peatones lo rodeen.
        const r = Math.min(f.width, f.depth) * 0.55;
        fountainObstacles.push(
          { x: f.x, z: f.z - f.depth * 0.28, radius: r },
          { x: f.x, z: f.z, radius: r },
          { x: f.x, z: f.z + f.depth * 0.28, radius: r },
        );
      }
    }
    this.crowd?.setObstacles([
      ...this.lampSpots.map((spot) => ({ x: spot.x, z: spot.z, radius: 0.2 })),
      ...this.benchSpots.map((spot) => ({ x: spot.x, z: spot.z, radius: 0.72 })),
      ...this.treeBounds.map((tree) => ({ x: tree.x, z: tree.z, radius: tree.radius })),
      ...fountainObstacles,
    ]);
  }

  /**
   * Carga el modelo de árbol y planta las copias instanciadas. Si el GLB no se puede cargar
   * (por ejemplo, sin red), la ciudad sigue funcionando sin vegetación.
   */
  private async loadTrees(): Promise<void> {
    try {
      const template = await loadTreeTemplate();
      if (this.treesDisposed) return;
      const spots = planTreeSpots({
        // Las farolas y los bancos también bloquean: sin esto, 40 de las 120 farolas salían dentro
        // de un árbol y los bancos quedarían bajo una copa.
        blocked: [
          ...this.buildingBounds,
          ...this.solidBounds,
          ...this.lampBounds,
          ...this.benchBounds,
          ...plazaClearanceRects(true),
        ],
        driftContains: (x, z, radius) => this.driftTrack.contains(x, z, radius),
      });
      this.treeBounds.length = 0;
      for (const spot of spots) {
        this.treeBounds.push({
          x: spot.x,
          z: spot.z,
          radius: treeTrunkRadius(spot, template),
        });
      }
      // Los árboles llegan por red después que la multitud: cuando están, se le pasan como
      // obstáculos para que los peatones los rodeen en vez de pasar por dentro del tronco.
      this.refreshCrowdObstacles();
      this.plantedTrees = plantTrees(this.worldRoot, template, spots);
      this.plantedTrees.update(this.follow, this.settings.drawDistance);
    } catch (error) {
      logger.warn('No se pudieron cargar los árboles; se continúa sin vegetación.', error);
    }
  }

  private buildVegetation(): void {
    // La malla se crea a partir del GLB en cuanto llega (ver loadTrees); aquí solo se
    // reservan los huecos de las aceras que no pueden ocupar otros elementos.
  }

  private buildStreetFurniture(): void {
    /**
     * Farolas de barrio ochentero: mástil esbelto, brazo curvo que vuela sobre la calzada y una
     * luminaria de sodio colgando de su punta, con pantalla de chapa y luz anaranjada. Es la
     * silueta de las calles de los 80, no las columnas rectas de antes.
     *
     * Van a los dos lados de cada calle y **mucho más juntas** que antes (cada 18 m en vez de
     * cada 28): la calle tiene que verse iluminada de forma continua, sin tramos negros entre
     * farola y farola.
     */
    const plazaBlocks = plazaClearanceRects(true);
    const lampSpots = planLampSpots([...this.buildingBounds, ...this.solidBounds, ...plazaBlocks]);
    this.lampSpots = lampSpots.map((spot) => ({ x: spot.x, z: spot.z }));
    this.lampBounds = lampFootprints(lampSpots);
    this.lampGrid.clear();
    for (const lamp of this.lampSpots) {
      const cell = `${Math.floor(lamp.x / LAMP_CELL)},${Math.floor(lamp.z / LAMP_CELL)}`;
      const bucket = this.lampGrid.get(cell);
      if (bucket) bucket.push(lamp);
      else this.lampGrid.set(cell, [lamp]);
    }
    this.refreshCrowdObstacles();
    // Mástil, brazo y pantalla de chapa llevan la textura de metal (sin tapar la luminaria, que es
    // la luz y sigue con su material emisivo). El metal es el de las farolas (variante 0).
    const lampMetalMap = makeMetalTexture(this.settings.textureQuality, 0);
    const poleMaterial = new THREE.MeshStandardMaterial({
      map: lampMetalMap,
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.6,
    });
    const MAST = 5.2;
    const poles = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.06, 0.13, MAST, 7),
      poleMaterial,
      lampSpots.length,
    );
    // Brazo: tubo horizontal que sale del mástil hacia la calzada. Se inclina un poco hacia
    // arriba, como los brazos de fundición de la época.
    const arms = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.045, 0.055, 1.35, 6),
      poleMaterial,
      lampSpots.length,
    );
    // Luminaria: caja alargada con la pantalla encima, colgada del extremo del brazo.
    this.lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xe8d6ad,
      emissive: 0xffb45d,
      emissiveIntensity: 0,
      roughness: 0.45,
    });
    const lamps = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.42, 0.16, 0.26),
      this.lampMaterial,
      lampSpots.length,
    );
    // Pantalla de chapa sobre la luminaria: evita el deslumbramiento y da la silueta de la época.
    // Es metal igual que el mástil; la luminaria de abajo (la luz) sigue emisiva.
    const shades = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.3, 0.36, 0.12, 8),
      poleMaterial,
      lampSpots.length,
    );
    const object = new THREE.Object3D();
    lampSpots.forEach((spot, index) => {
      const toward = new THREE.Vector3(Math.sin(spot.yaw), 0, Math.cos(spot.yaw));
      // Mástil.
      object.position.set(spot.x, MAST / 2, spot.z);
      object.rotation.set(0, 0, 0);
      object.scale.set(1, 1, 1);
      object.updateMatrix();
      poles.setMatrixAt(index, object.matrix);
      // Brazo: del mástil hacia la calzada, tumbado en el plano horizontal.
      const armCenter = new THREE.Vector3(spot.x, MAST - 0.08, spot.z).addScaledVector(
        toward,
        0.62,
      );
      object.position.copy(armCenter);
      object.rotation.set(Math.PI / 2 - 0.12, Math.atan2(toward.x, toward.z), 0, 'YXZ');
      object.updateMatrix();
      arms.setMatrixAt(index, object.matrix);
      // Luminaria colgando del extremo del brazo, un poco por encima de la altura de un coche.
      const head = new THREE.Vector3(spot.x, MAST - 0.18, spot.z).addScaledVector(toward, 1.22);
      object.position.copy(head);
      object.rotation.set(0, spot.yaw, 0);
      object.updateMatrix();
      lamps.setMatrixAt(index, object.matrix);
      object.position.copy(head).setY(head.y + 0.13);
      object.updateMatrix();
      shades.setMatrixAt(index, object.matrix);
    });
    poles.castShadow = true;
    arms.castShadow = true;
    this.worldRoot.add(poles, arms, shades, lamps);

    /**
     * Charcos de luz: un disco aditivo en el suelo bajo cada luminaria. Las farolas iluminan
     * "ampliamente" porque el charco es ancho (5,5 m) y se funde con el de la farola de al lado,
     * así que la calle queda bañada en ámbar sin coste de luces reales.
     */
    const glowTexture = radialTexture(96, 2.4);
    const glows = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: glowTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      lampSpots.length,
    );
    glows.renderOrder = 2;
    lampSpots.forEach((spot, index) => {
      const toward = new THREE.Vector3(Math.sin(spot.yaw), 0, Math.cos(spot.yaw));
      const head = new THREE.Vector3(spot.x, 0.075, spot.z).addScaledVector(toward, 1.22);
      object.position.copy(head);
      object.rotation.set(-Math.PI / 2, 0, 0);
      object.scale.set(7.2, 7.2, 1);
      object.updateMatrix();
      glows.setMatrixAt(index, object.matrix);
    });
    this.lampGlowMaterial = glows.material as THREE.MeshBasicMaterial;
    this.worldRoot.add(glows);

    /**
     * Bancos de barrio: asiento de tablones de madera y soportes de piedra o metal. Se plantan en
     * la acera, alejados de edificios, farolas y otras estructuras. El metal de los soportes es el
     * mismo de las farolas, para que todo el metal urbano sea coherente.
     */
    const serviceBlocks = Object.values(SERVICE_POINTS).map((sp) => ({
      x: sp.x,
      z: sp.z,
      width: 4.8,
      depth: 4.8,
    }));
    const parkedBlocks = PARKED_VEHICLE_LAYOUT.map((car) => ({
      x: car.x,
      z: car.z,
      width: 5.6,
      depth: 5.6,
    }));
    const benchSpots = planBenchSpots(
      [
        ...this.buildingBounds,
        ...this.solidBounds,
        ...this.lampBounds,
        ...plazaBlocks,
        ...serviceBlocks,
        ...parkedBlocks,
      ],
      [
        ...this.buildingBounds,
        ...this.solidBounds,
        ...plazaClearanceRects(false),
        ...serviceBlocks,
      ],
    );
    this.benchSpots = benchSpots;
    this.benchBounds.push(...benchFootprints(benchSpots));
    const benchMaterials: BenchMaterials = {
      wood: new THREE.MeshStandardMaterial({
        map: makeBenchWoodTexture(this.settings.textureQuality),
        roughness: 0.7,
        metalness: 0,
      }),
      stone: new THREE.MeshStandardMaterial({
        map: makeBenchStoneTexture(),
        roughness: 0.95,
        metalness: 0,
      }),
      metal: new THREE.MeshStandardMaterial({
        map: lampMetalMap,
        color: 0xffffff,
        roughness: 0.45,
        metalness: 0.6,
      }),
    };
    buildBenches(this.worldRoot, benchMaterials, benchSpots);
    this.refreshCrowdObstacles();
  }

  private buildMarkers(): void {
    const mountNpc = (id: 'courier' | 'neighbor' | 'mechanic', npc: CharacterModel): void => {
      const spot = SERVICE_POINTS[id];
      if (!spot) {
        npc.dispose();
        return;
      }
      npc.root.userData.dynamic = true;
      npc.root.userData.npcId = id;
      // Conserva el ajuste vertical que trae el modelo (p. ej. `groundOffset` del aventurero)
      // para que las suelas apoyen exactamente sobre la acera.
      const footOffset = npc.root.position.y;
      npc.root.position.set(spot.x, this.groundHeightAt(spot.x, spot.z) + footOffset, spot.z);
      // De cara a la calle, desde la puerta de su negocio (no mirando a la pared).
      npc.root.rotation.y = npcYaw(id);
      npc.play('talk');
      this.npcs.push(npc);
      this.worldRoot.add(npc.root);
    };

    // Vecinos del reparto que esperan en la acera de su negocio (salvo el marcador ocupado por el
    // modelo jugable no seleccionado, para no duplicarlo).
    const castIds = CAST_NPC_MARKERS.filter((id) => id !== this.companionNpc.marker);
    void loadCharacterAssets()
      .then((assets) => {
        if (this.treesDisposed) return;
        for (const id of castIds) {
          if (!SERVICE_POINTS[id]) continue;
          const npc = createCharacter(
            { ...CHARACTER_VARIANTS[id], id: `${CHARACTER_VARIANTS[id].id}-npc` },
            assets,
          );
          mountNpc(id, npc);
        }
      })
      .catch(() => {
        // Sin modelo, la ciudad sigue: los marcadores se ven igual.
      });

    // El modelo jugable no seleccionado encarna a Carmen (`neighbor`) si es femenino o a Lolo
    // (`mechanic`, misiones principales) si es masculino.
    const { marker: companionMarker, character: companionCharacter } = this.companionNpc;
    this.companionNpcLoadPromise = SERVICE_POINTS[companionMarker]
      ? loadProtagonistAssets(companionCharacter)
          .then((assets) => {
            if (this.treesDisposed) return;
            const npc = createProtagonistModel(companionCharacter, assets);
            npc.root.name = `${companionMarker}-npc-${companionCharacter}`;
            npc.root.userData.character = companionCharacter;
            mountNpc(companionMarker, npc);
          })
          .catch(() => {
            // Sin modelo, el marcador sigue activo y jugable.
          })
      : Promise.resolve();
    for (const definition of WORLD_MARKERS) {
      const root = new THREE.Group();
      // El haz, el anillo y el cono del marcador se animan cada fotograma: fuera del batcheo.
      root.userData.dynamic = true;
      root.position.set(
        definition.x,
        this.groundHeightAt(definition.x, definition.z),
        definition.z,
      );
      const beamMaterial = new THREE.MeshBasicMaterial({
        color: definition.color,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.75, 4.8, 7, 1, true),
        beamMaterial,
      );
      beam.position.y = 2.45;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(definition.radius * 0.46, 0.065, 6, 28),
        new THREE.MeshBasicMaterial({ color: definition.color, transparent: true, opacity: 0.85 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.16;
      const inner = new THREE.Mesh(
        new THREE.ConeGeometry(0.48, 0.8, 5),
        basic(definition.color, 0.9),
      );
      inner.position.y = 4.65;
      root.add(beam, ring, inner);
      this.worldRoot.add(root);
      this.markerVisuals.set(definition.id, { definition, root, ring, beamMaterial });
    }
    for (const landmark of MADRID_LANDMARKS) {
      // Headless layout tests provide only a small canvas shim, not the full DOM/SVG API.
      if (typeof document.createElementNS !== 'function') continue;
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const context = canvas.getContext('2d');
      if (context) {
        context.fillStyle = 'rgba(28, 32, 35, 0.92)';
        context.beginPath();
        context.arc(64, 64, 48, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = '#f2d49b';
        context.lineWidth = 7;
        context.stroke();
        context.fillStyle = '#f2d49b';
        context.font = 'bold 76px Georgia, serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText('i', 64, 63);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
      sprite.position.set(landmark.x, 3.4, landmark.z);
      sprite.scale.set(1.7, 1.7, 1);
      sprite.renderOrder = 10;
      this.worldRoot.add(sprite);
      this.landmarkSprites.set(landmark.id, sprite);
    }
    this.setActiveMarker(this.activeMarker);
  }

  private replaceFacadeTextures(quality: 'low' | 'high'): void {
    this.buildingMaterials.forEach((buildingMaterial, variant) => {
      buildingMaterial.map?.dispose();
      buildingMaterial.map = makeFacadeTexture(quality, variant);
      buildingMaterial.needsUpdate = true;
    });
  }

  private createRain(): RainData {
    // Trazos finos en vez de `Points` (que en WebGL se ven como cuadrados pixelados).
    const count = 360;
    const positions = new Float32Array(count * 6);
    const lengths = new Float32Array(count);
    for (let index = 0; index < count; index += 1) {
      const x = (Math.random() - 0.5) * 38;
      const y = Math.random() * 24;
      const z = (Math.random() - 0.5) * 38;
      const len = 0.55 + Math.random() * 0.35;
      lengths[index] = len;
      const base = index * 6;
      positions[base] = x;
      positions[base + 1] = y;
      positions[base + 2] = z;
      positions[base + 3] = x + 0.08;
      positions[base + 4] = y + len;
      positions[base + 5] = z + 0.04;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const lines = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: 0xbcd8e6,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    lines.visible = false;
    lines.frustumCulled = false;
    return { lines, positions, lengths, elapsed: 0 };
  }

  private updateRain(delta: number, playerPosition: THREE.Vector3): void {
    this.rain.elapsed += delta;
    this.rain.lines.position.set(playerPosition.x, 0, playerPosition.z);
    this.rain.lines.visible = this.weather === 'rain';
    if (!this.rain.lines.visible) return;
    const { positions, lengths } = this.rain;
    const fall = delta * 22;
    for (let index = 0; index < lengths.length; index += 1) {
      const base = index * 6;
      const nextY = positions[base + 1] - fall;
      if (nextY < -lengths[index]) {
        const x = (Math.random() - 0.5) * 38;
        const y = 16 + Math.random() * 8;
        const z = (Math.random() - 0.5) * 38;
        positions[base] = x;
        positions[base + 1] = y;
        positions[base + 2] = z;
        positions[base + 3] = x + 0.08;
        positions[base + 4] = y + lengths[index];
        positions[base + 5] = z + 0.04;
      } else {
        positions[base + 1] = nextY;
        positions[base + 4] = nextY + lengths[index];
      }
    }
    (this.rain.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateClockAndLighting(delta: number): void {
    // El reloj avanza a la velocidad elegida en pausa (ver setTimeScale).
    this.gameSeconds = (this.gameSeconds + delta * this.timeScale) % 86400;
    const totalSeconds = this.gameSeconds;
    this.clockLabel.hours = Math.floor(totalSeconds / 3600);
    this.clockLabel.minutes = Math.floor((totalSeconds % 3600) / 60);
    const angle = ((this.clockLabel.hours + this.clockLabel.minutes / 60 - 6) / 24) * Math.PI * 2;
    const daylight = THREE.MathUtils.clamp((Math.sin(angle) + 1) / 2, 0, 1);
    const light = Math.max(0.14, daylight * 1.2);
    // Ajuste de brillo del jugador (Ajustes › Gráficos). Se aplica a todas las luces a la vez para
    // que la escena suba o baje entera, sin dejar zonas descompensadas.
    const brightness = this.settings.brightness;
    this.sun.intensity = light * brightness;
    this.sun.color.set(daylight > 0.45 ? 0xffe0b0 : 0x909ac7);
    this.sunOffset.set(-40, 22 + daylight * 48, 30);
    this.sun.position.set(
      this.follow.x + this.sunOffset.x,
      this.sunOffset.y,
      this.follow.z + this.sunOffset.z,
    );
    /**
     * Luna: las panorámicas con luna (las horas 23:00–04:00) traen el cielo más claro, y la escena
     * tiene que acompañarlas. Antes la calle se quedaba a oscuras aunque arriba hubiera una luna
     * enorme. `moonlight` sube el ambiente y el entorno en esas horas: un 45 % más de luz de fondo,
     * con un tono azulado, que es como se ve un barrio bajo la luna.
     */
    const hour = this.clockLabel.hours;
    const hasMoon = hour >= 23 || hour < 5;
    const moonlight = hasMoon ? 1 : 0;
    // El suavizado es para que el cambio de luz no dé un salto al ver la escena. Pero con el reloj
    // acelerado (hasta 360×) el reloj pasa de hora más rápido que este filtro, y la luna se
    // encendía con retraso. Si la diferencia es grande (o el salto de tiempo es brutal), se aplica
    // de golpe: es lo que corresponde, porque el jugador ha saltado a otra hora.
    const jump = Math.abs(moonlight - this.moonlight);
    const smoothing = jump > 0.6 || delta * this.timeScale > 120 ? 1 : Math.min(1, delta * 0.6);
    this.moonlight = this.moonlight + (moonlight - this.moonlight) * smoothing;
    const moonBoost = 1 + this.moonlight * 0.45;
    this.ambient.intensity = (0.3 + daylight * 0.82) * brightness * moonBoost;
    this.ambient.color.setHex(hasMoon ? 0xb9c9e8 : 0xd5e4df);
    this.scene.environmentIntensity = (0.28 + daylight * 0.5) * brightness * moonBoost;
    // IBL: en cuanto hay cubemap de la hora, el entorno del cielo sustituye al de estudio.
    // Se pide el de la panorámica que se está viendo para que reflejos y fondo coincidan.
    const env = this.skyEnvironment;
    if (env) {
      env.setFrame(this.sky.currentFrame);
      const texture = env.texture;
      if (texture && (!this.environmentApplied || this.scene.environment !== texture)) {
        this.scene.environment = texture;
        this.environmentApplied = true;
      }
    }
    // Anochecer: las ventanas y farolas se encienden de forma gradual.
    this.nightness = THREE.MathUtils.clamp(1 - daylight * 1.6, 0, 1);
    this.facadeDetails?.update(
      this.nightness * (this.weather === 'rain' ? 1.15 : 1),
      this.settings.brightness,
    );
    this.signals.update(delta, this.nightness, brightness);
    if (this.lampMaterial) {
      this.lampMaterial.emissiveIntensity = THREE.MathUtils.clamp(
        (1.15 - daylight * 1.7) * brightness,
        0,
        1.6,
      );
      this.lampMaterial.color.set(daylight < 0.3 ? 0xffd594 : 0xe6d4a7);
    }
    // Las farolas iluminan de verdad la calle por la noche: la luz de relleno se enciende al caer
    // el sol y sube con el brillo del jugador. Es una sola luz direccional (barata) que tiñe el
    // asfalto de ámbar, más las lentes emisivas de abajo.
    this.streetLight.intensity = this.nightness * 0.55 * brightness * moonBoost;
    this.streetLight.position.set(this.follow.x, 9, this.follow.z);
    this.streetLight.target.position.copy(this.follow);
    // Charcos de luz de las farolas: aparecen al encenderse las lentes, y nunca ciegan de día.
    if (this.lampGlowMaterial) {
      // En blending aditivo `opacity` no modula nada: lo que suma es el color. Se escala el ámbar
      // por la noche y el brillo, así que de día el charco no existe (antes se dibujaba siempre,
      // también a mediodía, porque la opacidad no tenía efecto).
      const glow = THREE.MathUtils.clamp(this.nightness * 0.85 * brightness, 0, 1.1);
      this.lampGlowMaterial.color.setRGB(1 * glow, 0.72 * glow, 0.42 * glow);
    }
    // Cielo de 360º: 25 panorámicas repartidas en el día. El brillo solo baja hasta el 68 %
    // (las imágenes 11–15 ya son nocturnas), así que el fondo nunca se ve negro.
    // La cúpula sigue a la cámara (no al jugador): así el horizonte siempre queda a la vista
    // aunque la cámara esté elevada en vista de coche.
    this.sky.update(
      totalSeconds / 3600,
      0.68 + daylight * 0.32,
      this.viewPosition,
      delta,
      this.timeScale,
    );
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.nightFog).lerp(this.dayFog, daylight);
      this.scene.fog.far = this.settings.drawDistance;
    }
  }

  private updateMarkers(): void {
    for (const [id, visual] of this.markerVisuals) {
      const wave = Math.sin(this.elapsed * 2.5 + visual.definition.x) * 0.07;
      visual.root.position.y = wave;
      visual.ring.rotation.z = this.elapsed * (id === this.activeMarker ? 0.12 : 0.04);
      if (id === this.activeMarker) {
        visual.ring.scale.setScalar(1.12 + Math.sin(this.elapsed * 3.5) * 0.08);
      }
    }
  }

  private createPoliceCars(): void {
    for (let index = 0; index < 2; index += 1) {
      const policeDefinition = {
        ...VEHICLES[0],
        id: `police-${index}`,
        paint: 0x252a30,
        roof: 0xd9d8cd,
        bodyStyle: 'sedan' as const,
      };
      const root = createTrafficCar(policeDefinition);
      const red = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.14, 0.22),
        new THREE.MeshBasicMaterial({ color: 0xf04155 }),
      );
      const blue = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.14, 0.22),
        new THREE.MeshBasicMaterial({ color: 0x48b8ff }),
      );
      red.position.set(-0.2, 1.82, -0.04);
      blue.position.set(0.2, 1.82, -0.04);
      root.add(red, blue);
      root.visible = false;
      this.scene.add(root);
      this.policeCars.push({
        root,
        red,
        blue,
        phase: index,
        definition: policeDefinition,
        exhaust: { accumulator: 0 },
      });
    }
  }

  private updatePolice(
    delta: number,
    playerPosition: THREE.Vector3,
    heat: number,
    obstacles?: readonly TrafficObstacle[],
  ): void {
    this.policeCars.forEach((police, index) => {
      const visible = heat > 0 && (index === 0 || this.isNight || heat >= 3);
      police.root.visible = visible;
      if (!visible) return;
      police.phase += delta * 8;
      police.red.visible = Math.sin(police.phase) > 0;
      police.blue.visible = !police.red.visible;
      const targetX = playerPosition.x + (index === 0 ? 5 : -5);
      const targetZ = playerPosition.z + 9;
      const dx = targetX - police.root.position.x;
      const dz = targetZ - police.root.position.z;
      const distance = Math.hypot(dx, dz);
      let speed = 0;
      if (distance > 4) {
        const desiredSpeed = 3.4 + heat * 0.75 + (this.isNight ? 1.2 : 0);
        const step = Math.min(distance, desiredSpeed * delta);
        const nextYaw = Math.atan2(-dx, -dz);
        const len = police.definition.length;
        const wid = police.definition.width;
        const canPlace = (nx: number, nz: number, yaw: number): boolean => {
          if (!this.canVehicleMoveTo(nx, nz, yaw, len, wid)) return false;
          if (this.vehicleObbCollision(nx, nz, yaw, len, wid, index)) return false;
          if (obstacles) {
            const { fx, fz } = vehicleForward(yaw);
            for (const obs of obstacles) {
              if (obs.yaw === undefined || obs.length === undefined || obs.width === undefined) {
                continue;
              }
              const { fx: ofx, fz: ofz } = vehicleForward(obs.yaw);
              if (
                obbGap(nx, nz, fx, fz, len, wid, obs.x, obs.z, ofx, ofz, obs.length, obs.width) < 0
              ) {
                return false;
              }
            }
          }
          return true;
        };
        const curX = police.root.position.x;
        const curZ = police.root.position.z;
        const curYaw = police.root.rotation.y;
        const mx = (dx / distance) * step;
        const mz = (dz / distance) * step;
        if (canPlace(curX + mx, curZ + mz, nextYaw)) {
          police.root.position.x = curX + mx;
          police.root.position.z = curZ + mz;
          police.root.rotation.y = nextYaw;
          speed = desiredSpeed;
        } else if (canPlace(curX + mx, curZ, curYaw)) {
          police.root.position.x = curX + mx;
          speed = desiredSpeed * Math.abs(mx / step);
        } else if (canPlace(curX, curZ + mz, curYaw)) {
          police.root.position.z = curZ + mz;
          speed = desiredSpeed * Math.abs(mz / step);
        }
      }
      police.root.position.y = this.groundHeightAt(police.root.position.x, police.root.position.z);
      this.exhaust.emitVehicle(
        police.definition,
        police.root.position.x,
        police.root.position.z,
        police.root.rotation.y,
        speed > 0 ? 0.7 : 0.05,
        speed,
        delta,
        police.exhaust,
      );
    });
  }
}

/**
 * Textura radial con caída suave (para los charcos de luz de las farolas). El degradado es una
 * potencia de `1 - d`, y con `power` alto el borde se difumina mucho antes de llegar al borde.
 */
function radialTexture(size = 64, power = 2.2): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const d = Math.min(1, Math.hypot(dx, dy) * 2);
      const value = Math.round(Math.pow(1 - d, power) * 255);
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Lado de la celda de la rejilla con la que se buscan farolas cercanas. */
const LAMP_CELL = 8;
