export interface VehicleDefinition {
  id: string;
  nameKey: string;
  typeKey: string;
  paint: number;
  roof: number;
  baseValue: number;
  rarity: number;
  length: number;
  width: number;
  maxSpeed: number;
  acceleration: number;
  bodyStyle:
    'sedan' | 'coupe' | 'offroad' | 'sport' | 'super' | 'motorcycle' | 'van' | 'pickup' | 'utility';
  spawn: { x: number; z: number; yaw: number };
  modelUrl?: string;
  /**
   * Rotación Y del GLB que deja la parte delantera mirando a -Z (sentido de marcha del juego).
   * Por defecto π: los modelos con el frente en +Z. Shelby y Vespa tienen el frente en +X.
   */
  modelYaw?: number;
  /**
   * Coche de derrape: el sentido de marcha sigue al morro con retardo (menos agarre)
   * y el freno de mano frena menos. Sin este campo el coche no desliza.
   */
  drift?: { grip: number; handbrakeDecel: number };
  /** Coche sin techo: el conductor puede sobresalir de la carrocería. */
  driverOpen?: boolean;
  /** Configuración del conductor para este vehículo. */
  driver?: DriverConfig;
}

export interface DriverConfig {
  /** Posición lateral del asiento respecto al eje del vehículo en metros (`-X` izquierda, `+X` derecha). */
  seatX?: number;
  /** Altura de la superficie del cojín o sillín sobre el suelo (metros). */
  seatY?: number;
  /** Posición longitudinal de la cadera (`-Z` frente, `+Z` trasera). */
  seatZ?: number;
  /** Escala base del conductor (1 = altura real del protagonista). */
  scale?: number;
  /**
   * Altura del techo justo sobre la cabeza del conductor (metros). En modelos con antena
   * (como `madrid-1500`) evita leer la punta de la antena en el `Box3` global.
   */
  roofY?: number;
  /** Espacio libre mínimo entre la coronilla del conductor y el techo (por defecto 0.09 m). */
  headroomClearance?: number;
  /** Inclinación adicional del torso hacia atrás (radianes positivos reclinan hacia `+Z`). */
  recline?: number;
  /** Variante de personaje para el conductor de tráfico (por defecto 'driver'). */
  variantId?: string;
  /** Clip de animación para la pose del conductor (por defecto 'sit'). */
  poseClip?: string;
}

const VEHICLE_CATALOG: VehicleDefinition[] = [
  {
    id: 'personal-car',
    nameKey: 'vehicle.sedan',
    typeKey: 'vehicle.type.sedan',
    paint: 0xc83e3b,
    roof: 0x222222,
    baseValue: 1200,
    rarity: 1.0,
    // Dimensionado para que ambos protagonistas entren a escala natural sin tocar el techo (1,35 m).
    length: 4.8,
    width: 2.24,
    maxSpeed: 26,
    acceleration: 12,
    bodyStyle: 'sport',
    spawn: { x: -4, z: 4, yaw: 0 },
    modelUrl: 'models/personal-car.glb',
    driver: {
      seatX: -0.34,
      seatY: 0.38,
      seatZ: 0.22,
      scale: 1,
      roofY: 1.34,
      headroomClearance: 0.08,
      recline: 0.06,
    },
  },
  {
    id: 'madrid-1500',
    nameKey: 'vehicle.sedan',
    typeKey: 'vehicle.type.sedan',
    paint: 0xb7a88a,
    roof: 0x36343b,
    baseValue: 520,
    rarity: 0.9,
    length: 4.35,
    width: 1.93,
    maxSpeed: 20,
    acceleration: 9,
    bodyStyle: 'sedan',
    spawn: { x: -13, z: 3, yaw: Math.PI / 2 },
    modelUrl: 'models/1992_volkswagen_golf_gti_mk2.glb',
    modelYaw: Math.PI,
    driver: {
      seatX: -0.36,
      seatY: 0.5,
      seatZ: 0.18,
      scale: 1,
      // El techo real mide ~1,54 m; la antena trasera llega a 1,92 m y se ignora.
      roofY: 1.53,
      headroomClearance: 0.1,
    },
  },
  {
    id: 'rayo-gt',
    nameKey: 'vehicle.coupe',
    typeKey: 'vehicle.type.coupe',
    paint: 0x9d342f,
    roof: 0x312c32,
    baseValue: 870,
    rarity: 1.1,
    length: 4.75,
    width: 1.85,
    maxSpeed: 24,
    acceleration: 11,
    bodyStyle: 'coupe',
    spawn: { x: 88, z: -72, yaw: -Math.PI / 2 },
    drift: { grip: 4.2, handbrakeDecel: 2.6 },
    modelUrl: 'models/1972_nissan_fairlady_240zg_s30.glb',
    modelYaw: Math.PI,
    driver: {
      // Fairlady 240ZG tiene volante a la derecha (+X).
      seatX: 0.32,
      seatY: 0.38,
      seatZ: 0.4,
      scale: 1,
      roofY: 1.36,
      headroomClearance: 0.08,
      recline: 0.06,
    },
  },
  {
    id: 'mastin-4x4',
    nameKey: 'vehicle.offroad',
    typeKey: 'vehicle.type.offroad',
    paint: 0x46634b,
    roof: 0xd1c5a1,
    baseValue: 1100,
    rarity: 1.18,
    length: 4.8,
    width: 2.24,
    maxSpeed: 19,
    acceleration: 8.5,
    bodyStyle: 'offroad',
    spawn: { x: -47, z: 2, yaw: Math.PI / 2 },
    modelUrl: 'models/personal-car.glb',
  },
  {
    id: 'tormenta-xr',
    nameKey: 'vehicle.sport',
    typeKey: 'vehicle.type.sport',
    paint: 0xe1a23e,
    roof: 0x292a32,
    baseValue: 1640,
    rarity: 1.3,
    length: 3.95,
    width: 1.97,
    maxSpeed: 27,
    acceleration: 13,
    bodyStyle: 'sport',
    spawn: { x: 48, z: -4, yaw: -Math.PI / 2 },
    modelUrl: 'models/hotrod_texture_baked.glb',
    modelYaw: -Math.PI / 2,
    driverOpen: true,
    driver: {
      seatX: -0.37,
      seatY: 0.65,
      seatZ: 0.38,
      scale: 1,
    },
  },
  {
    id: 'fenix-2000',
    nameKey: 'vehicle.super',
    typeKey: 'vehicle.type.super',
    paint: 0x3f7892,
    roof: 0x252d35,
    baseValue: 3100,
    rarity: 1.65,
    length: 4.3,
    width: 1.82,
    maxSpeed: 31,
    acceleration: 15,
    bodyStyle: 'super',
    spawn: { x: 72, z: 39, yaw: Math.PI },
    modelUrl: 'models/shelby_cobra__www.vecarz.com.glb',
    // Con -π/2 el capó y los faros apuntan a -Z (avance) y el volante queda a la izquierda (-X).
    modelYaw: -Math.PI / 2,
    driverOpen: true,
    driver: {
      seatX: -0.35,
      seatY: 0.42,
      seatZ: 0.58,
      scale: 1,
      recline: 0.06,
    },
  },
  {
    id: 'avispa-125',
    nameKey: 'vehicle.motorcycle',
    typeKey: 'vehicle.type.motorcycle',
    paint: 0xe6cc47,
    roof: 0x312b34,
    baseValue: 330,
    rarity: 1.08,
    // Proporción real de una Vespa (~1,78 m de largo, sillín a ~0,84 m).
    length: 1.78,
    width: 0.64,
    maxSpeed: 24,
    acceleration: 14,
    bodyStyle: 'motorcycle',
    spawn: { x: -1, z: -15, yaw: Math.PI },
    modelUrl: 'models/vespa.glb',
    modelYaw: Math.PI / 2,
    driverOpen: true,
    driver: {
      seatX: 0,
      seatY: 0.8,
      seatZ: 0.14,
      scale: 1,
      recline: -0.06,
    },
  },
  {
    id: 'cartero',
    nameKey: 'vehicle.van',
    typeKey: 'vehicle.type.van',
    paint: 0xddd3bf,
    roof: 0x456c67,
    baseValue: 760,
    rarity: 1.05,
    length: 4.25,
    width: 1.82,
    maxSpeed: 18,
    acceleration: 7.5,
    bodyStyle: 'van',
    spawn: { x: 30, z: -31, yaw: 0 },
  },
  {
    id: 'volquete',
    nameKey: 'vehicle.pickup',
    typeKey: 'vehicle.type.pickup',
    paint: 0x879650,
    roof: 0x51443a,
    baseValue: 1080,
    rarity: 1.16,
    length: 4.25,
    width: 1.82,
    maxSpeed: 20,
    acceleration: 8,
    bodyStyle: 'pickup',
    spawn: { x: -50, z: -35, yaw: -Math.PI / 2 },
    modelUrl: 'models/personal-car.glb',
  },
  {
    id: 'chispa-600',
    nameKey: 'vehicle.utility',
    typeKey: 'vehicle.type.utility',
    paint: 0xc96b4d,
    roof: 0xd8c4a0,
    baseValue: 390,
    rarity: 1.02,
    length: 4.25,
    width: 1.82,
    maxSpeed: 17,
    acceleration: 8.7,
    bodyStyle: 'utility',
    spawn: { x: 4, z: 39, yaw: Math.PI },
    modelUrl: 'models/personal-car.glb',
  },
];

// Solo vehículos con modelo texturizado realmente versionado en el repositorio. Si una clase
// todavía no tiene GLB propio, se añadirá aquí cuando se incorpore su asset (no usar siluetas).
const supportedModels = new Set([
  'models/personal-car.glb',
  'models/1992_volkswagen_golf_gti_mk2.glb',
  'models/1972_nissan_fairlady_240zg_s30.glb',
  'models/hotrod_texture_baked.glb',
  'models/shelby_cobra__www.vecarz.com.glb',
  'models/vespa.glb',
]);
export const VEHICLES = VEHICLE_CATALOG.filter(
  (vehicle, index) =>
    vehicle.modelUrl &&
    supportedModels.has(vehicle.modelUrl) &&
    (vehicle.modelUrl !== 'models/personal-car.glb' || index === 0),
);

/**
 * Extrae el identificador de catálogo de una instancia de vehículo (por ejemplo, `'madrid-1500#2'`
 * o `'madrid-1500#t3'` → `'madrid-1500'`). Los identificadores antiguos sin sufijo se devuelven
 * tal cual para mantener compatibilidad con partidas guardadas.
 */
export function baseVehicleId(id: string): string {
  const hash = id.indexOf('#');
  return hash === -1 ? id : id.slice(0, hash);
}

/** Busca la definición de catálogo correspondiente a un vehículo (o a una copia/instancia). */
export function findVehicleDefinition(id: string): VehicleDefinition | undefined {
  const base = baseVehicleId(id);
  return VEHICLES.find((vehicle) => vehicle.id === base);
}

export function vehicleValue(
  vehicle: VehicleDefinition,
  condition: number,
  heat: number,
  chapter: number,
): number {
  const conditionFactor = 0.35 + Math.max(0.15, Math.min(1, condition)) * 0.65;
  const heatFactor = Math.max(0.62, 1 - heat * 0.055);
  const demandFactor = 1 + Math.min(0.18, Math.max(0, chapter - 1) * 0.035);
  return Math.round(
    vehicle.baseValue * vehicle.rarity * conditionFactor * heatFactor * demandFactor,
  );
}

/**
 * Altura aproximada de la carrocería sobre el suelo (en metros) en la coordenada longitudinal
 * local `localZ` (`-length/2` = morro, `+length/2` = trasera). Permite que el jugador choque
 * lateralmente contra cualquier vehículo y pueda saltar primero al capó/maletero y luego al techo.
 */
export function vehicleSurfaceHeight(vehicle: VehicleDefinition, localZ = 0): number {
  if (vehicle.bodyStyle === 'motorcycle') return 0.92;
  const id = baseVehicleId(vehicle.id);
  if (id === 'tormenta-xr') return Math.abs(localZ) < 0.7 ? 1.06 : 0.92;
  if (id === 'fenix-2000') return Math.abs(localZ) < 0.85 ? 1.12 : 0.94;
  if (id === 'personal-car') {
    if (localZ < -0.75) return 0.92;
    if (localZ > 1.25) return 0.96;
    return 1.34;
  }
  if (id === 'madrid-1500') {
    if (localZ < -0.85) return 0.98;
    if (localZ > 1.35) return 1.02;
    return 1.52;
  }
  if (id === 'rayo-gt') {
    if (localZ < -0.6) return 0.92;
    if (localZ > 1.3) return 0.98;
    return 1.36;
  }
  const roof = vehicle.driver?.roofY ?? (vehicle.driverOpen ? 1.06 : 1.38);
  const deck = Math.min(0.98, roof * 0.72);
  const half = vehicle.length * 0.5;
  if (localZ < -half * 0.35 || localZ > half * 0.55) return deck;
  return roof;
}
