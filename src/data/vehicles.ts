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
  /** Variante de personaje para el conductor (por defecto 'driver'). */
  variantId?: string;
  /** Altura de la cadera del modelo del reparto (por defecto 1.14); el aventurero usa 0.754. */
  hipHeight?: number;
  /** Escala mínima del personaje (por defecto 0.38). */
  scaleMin?: number;
  /** Escala máxima del personaje (por defecto 0.58). */
  scaleMax?: number;
  /**
   * Escala explícita del personaje. Si no se establece, se usa la escala basada en el
   * espacio libre entre el techo y el asiento (lo que asegura que la cabeza no sobresale).
   */
  characterScale?: number;
  /** Espacio libre entre la cabeza del conductor y el techo (por defecto 0.12). */
  headroomClearance?: number;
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
    length: 4.3,
    width: 1.85,
    maxSpeed: 26,
    acceleration: 12,
    bodyStyle: 'sport',
    spawn: { x: -4, z: 4, yaw: 0 },
    modelUrl: 'models/personal-car.glb',
  },
  {
    id: 'madrid-1500',
    nameKey: 'vehicle.sedan',
    typeKey: 'vehicle.type.sedan',
    paint: 0xb7a88a,
    roof: 0x36343b,
    baseValue: 520,
    rarity: 0.9,
    length: 4.25,
    width: 1.82,
    maxSpeed: 20,
    acceleration: 9,
    bodyStyle: 'sedan',
    spawn: { x: -13, z: 3, yaw: Math.PI / 2 },
    modelUrl: 'models/1992_volkswagen_golf_gti_mk2.glb',
    modelYaw: Math.PI,
  },
  {
    id: 'rayo-gt',
    nameKey: 'vehicle.coupe',
    typeKey: 'vehicle.type.coupe',
    paint: 0x9d342f,
    roof: 0x312c32,
    baseValue: 870,
    rarity: 1.1,
    length: 4.25,
    width: 1.82,
    maxSpeed: 24,
    acceleration: 11,
    bodyStyle: 'coupe',
    spawn: { x: 88, z: -72, yaw: -Math.PI / 2 },
    drift: { grip: 4.2, handbrakeDecel: 2.6 },
    modelUrl: 'models/1972_nissan_fairlady_240zg_s30.glb',
    modelYaw: Math.PI,
  },
  {
    id: 'mastin-4x4',
    nameKey: 'vehicle.offroad',
    typeKey: 'vehicle.type.offroad',
    paint: 0x46634b,
    roof: 0xd1c5a1,
    baseValue: 1100,
    rarity: 1.18,
    length: 4.25,
    width: 1.82,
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
    length: 4.25,
    width: 1.82,
    maxSpeed: 27,
    acceleration: 13,
    bodyStyle: 'sport',
    spawn: { x: 48, z: -4, yaw: -Math.PI / 2 },
    modelUrl: 'models/hotrod_texture_baked.glb',
    modelYaw: -Math.PI / 2,
    driverOpen: true,
  },
  {
    id: 'fenix-2000',
    nameKey: 'vehicle.super',
    typeKey: 'vehicle.type.super',
    paint: 0x3f7892,
    roof: 0x252d35,
    baseValue: 3100,
    rarity: 1.65,
    length: 4.25,
    width: 1.82,
    maxSpeed: 31,
    acceleration: 15,
    bodyStyle: 'super',
    spawn: { x: 72, z: 39, yaw: Math.PI },
    modelUrl: 'models/shelby_cobra__www.vecarz.com.glb',
    modelYaw: Math.PI / 2,
    driverOpen: true,
  },
  {
    id: 'avispa-125',
    nameKey: 'vehicle.motorcycle',
    typeKey: 'vehicle.type.motorcycle',
    paint: 0xe6cc47,
    roof: 0x312b34,
    baseValue: 330,
    rarity: 1.08,
    length: 2.1,
    width: 0.75,
    maxSpeed: 24,
    acceleration: 14,
    bodyStyle: 'motorcycle',
    spawn: { x: -1, z: -15, yaw: Math.PI },
    modelUrl: 'models/vespa.glb',
    modelYaw: Math.PI / 2,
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
