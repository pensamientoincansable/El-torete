import * as THREE from 'three';
import {
  makeConcreteTexture,
  makeStoneTexture,
  type TextureQuality,
} from '../core/procedural-textures';

/** Cuatro parkings vecinales de cuatro plazas: quedan siempre 2–3 plazas vacías por recinto. */
export const PARKING_LOTS = [
  { x: -88, z: 84, yaw: 0 },
  { x: 88, z: 84, yaw: 0 },
  { x: -88, z: -84, yaw: 0 },
  { x: 88, z: -84, yaw: 0 },
] as const;
export const PARKING_SPOTS = PARKING_LOTS.flatMap((lot) =>
  [-4.5, -1.5, 1.5, 4.5].map((offset) => ({
    x: lot.x + offset,
    z: lot.z,
    yaw: lot.yaw,
  })),
);

export interface ParkedVehiclePlacement {
  /** Identificador único de instancia (`madrid-1500` para la base, `madrid-1500#2` para la copia). */
  id: string;
  /** Identificador de catálogo en `VEHICLES`. */
  modelId: string;
  x: number;
  z: number;
  yaw: number;
  /** Solo el ejemplar reservado al circuito de derrape regresa a su marca al bajarse. */
  driftHome?: boolean;
}

/**
 * Distribución inicial de vehículos aparcados: exactamente 2 ejemplares de cada uno de los 6
 * modelos (12 en total), repartidos entre los 4 parkings vecinales, el circuito de derrape y
 * calles secundarias céntricas alejadas de las avenidas de tráfico.
 */
export const PARKED_VEHICLE_LAYOUT: readonly ParkedVehiclePlacement[] = [
  // 6 ejemplares base (conservan los IDs originales para compatibilidad con partidas guardadas).
  { id: 'personal-car', modelId: 'personal-car', x: -46.9, z: -22.2, yaw: -1.62 },
  {
    id: 'madrid-1500',
    modelId: 'madrid-1500',
    x: PARKING_SPOTS[0].x,
    z: PARKING_SPOTS[0].z,
    yaw: 0,
  },
  { id: 'rayo-gt', modelId: 'rayo-gt', x: 88, z: -72, yaw: 0, driftHome: true },
  {
    id: 'tormenta-xr',
    modelId: 'tormenta-xr',
    x: PARKING_SPOTS[4].x,
    z: PARKING_SPOTS[4].z,
    yaw: 0,
  },
  { id: 'fenix-2000', modelId: 'fenix-2000', x: PARKING_SPOTS[8].x, z: PARKING_SPOTS[8].z, yaw: 0 },
  {
    id: 'avispa-125',
    modelId: 'avispa-125',
    x: PARKING_SPOTS[12].x,
    z: PARKING_SPOTS[12].z,
    yaw: 0,
  },
  // 6 ejemplares adicionales (1 más de cada modelo).
  {
    id: 'personal-car#2',
    modelId: 'personal-car',
    x: PARKING_SPOTS[3].x,
    z: PARKING_SPOTS[3].z,
    yaw: 0,
  },
  { id: 'madrid-1500#2', modelId: 'madrid-1500', x: 2.9, z: -34.5, yaw: -2.14 },
  { id: 'rayo-gt#2', modelId: 'rayo-gt', x: 71.7, z: -44.5, yaw: 2.94 },
  { id: 'tormenta-xr#2', modelId: 'tormenta-xr', x: -9.0, z: 14.7, yaw: 2.52 },
  { id: 'fenix-2000#2', modelId: 'fenix-2000', x: 21.7, z: 10.2, yaw: -2.91 },
  { id: 'avispa-125#2', modelId: 'avispa-125', x: -4.9, z: -54.8, yaw: 2.75 },
];

export function buildParkingLots(quality: TextureQuality = 'low'): THREE.Group {
  const group = new THREE.Group();
  group.name = 'neighborhood-parking-lots';
  const asphalt = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeConcreteTexture(quality, 'dark', 5, 3),
    roughness: 0.96,
  });
  const marking = new THREE.MeshStandardMaterial({ color: 0xe0d6b9, roughness: 0.9 });
  const curb = new THREE.MeshStandardMaterial({
    color: 0xbab6ac,
    map: makeStoneTexture('granite', 6, 1),
    roughness: 0.95,
  });
  for (const lot of PARKING_LOTS) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(15, 0.2, 9), asphalt);
    pad.position.set(lot.x, -0.02, lot.z);
    pad.receiveShadow = true;
    group.add(pad);
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(15, 0.13, 9)),
      new THREE.LineBasicMaterial({ color: 0x8b877d }),
    );
    border.position.set(lot.x, 0.09, lot.z);
    group.add(border);
    // Cuatro plazas centradas en el recinto. Las líneas terminan 40 cm antes del borde para no
    // sobresalir sobre la calzada contigua; antes se dibujaban desde ±3,15 hasta el mismo borde.
    for (const boundary of [-6, -3, 0, 3, 6]) {
      for (const zOffset of [-3, 3]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 2.2), marking);
        stripe.position.set(lot.x + boundary, 0.09, lot.z + zOffset);
        group.add(stripe);
      }
    }
    // Topes al fondo de cada fila, nunca en el eje central que hace de acceso al aparcamiento.
    for (const center of [-4.5, -1.5, 1.5, 4.5]) {
      for (const zOffset of [-4.05, 4.05]) {
        const stop = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.018, 0.07), marking);
        stop.position.set(lot.x + center, 0.09, lot.z + zOffset);
        group.add(stop);
      }
    }
    // Bordillo bajo y rebajado visualmente en el acceso central.
    for (const side of [-1, 1]) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(15, 0.26, 0.18), curb);
      edge.position.set(lot.x, 0.03, lot.z + side * 4.5);
      group.add(edge);
    }
  }
  return group;
}
