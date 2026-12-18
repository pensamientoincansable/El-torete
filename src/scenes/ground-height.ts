import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { RING, ROUNDABOUTS } from './city-layout';
import { isOnPlaza, PLAZA_Y } from './park-layout';
import { PARKING_LOTS } from './parking-lots';

/** Elevaciones exactas de cada superficie horizontal del mundo (fuente única de verdad). */
export const GROUND_Y = -0.08;
export const DRIFT_TRACK_Y = 0.03;
export const ASPHALT_Y = 0.034;
export const PITCH_Y = 0.035;
export const CURB_Y = 0.072;
export const PARKING_Y = 0.08;
export const SIDEWALK_Y = 0.09;
export const ROUNDABOUT_ASPHALT_Y = 0.09;
export const ROUNDABOUT_ISLAND_Y = 0.16;
export const ROUNDABOUT_BED_Y = 0.21;

const CURB_EXTRA = 0.16;
const SIDEWALK_EXTRA = 2.64;
const PARKING_HALF_W = 7.5;
const PARKING_HALF_D = 4.5;
const PITCH_BOUNDS = { x0: -26.5, x1: -9.5, z0: 80.5, z1: 97.5 } as const;

interface RoadSegment {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  lenSq: number;
  halfWidth: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const ROAD_SEGMENTS: RoadSegment[] = [];
for (const route of MADRID_STREETS) {
  const halfWidth = route.width / 2;
  const pad = halfWidth + SIDEWALK_EXTRA;
  for (let index = 1; index < route.points.length; index += 1) {
    const a = streetJunction(route.points[index - 1]);
    const b = streetJunction(route.points[index]);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq === 0) continue;
    ROAD_SEGMENTS.push({
      ax: a.x,
      az: a.z,
      dx,
      dz,
      lenSq,
      halfWidth,
      minX: Math.min(a.x, b.x) - pad,
      maxX: Math.max(a.x, b.x) + pad,
      minZ: Math.min(a.z, b.z) - pad,
      maxZ: Math.max(a.z, b.z) + pad,
    });
  }
}

export type GroundHeightSampler = (x: number, z: number) => number;

/**
 * Devuelve la elevación exacta (en metros) de la superficie visible en `(x, z)` para que los
 * pies del jugador, los NPCs, los peatones y las ruedas de los vehículos apoyen a ras de suelo
 * sin hundirse en las aceras ni flotar sobre el césped.
 */
export function sampleGroundHeight(x: number, z: number, onDriftTrack = false): number {
  for (let index = 0; index < ROUNDABOUTS.length; index += 1) {
    const rb = ROUNDABOUTS[index];
    const dist = Math.hypot(x - rb.x, z - rb.z);
    if (dist <= RING.outer + 0.12) {
      if (dist < RING.inner - 0.05) {
        return rb.kind === 'garden' && dist < 2.15 ? ROUNDABOUT_BED_Y : ROUNDABOUT_ISLAND_Y;
      }
      return ROUNDABOUT_ASPHALT_Y;
    }
  }

  let minClearance = Infinity;
  for (let index = 0; index < ROAD_SEGMENTS.length; index += 1) {
    const seg = ROAD_SEGMENTS[index];
    if (x < seg.minX || x > seg.maxX || z < seg.minZ || z > seg.maxZ) continue;
    const t = Math.max(0, Math.min(1, ((x - seg.ax) * seg.dx + (z - seg.az) * seg.dz) / seg.lenSq));
    const clearance = Math.hypot(x - seg.ax - seg.dx * t, z - seg.az - seg.dz * t) - seg.halfWidth;
    if (clearance < minClearance) minClearance = clearance;
  }
  if (minClearance <= 0) return ASPHALT_Y;
  if (minClearance <= CURB_EXTRA) return CURB_Y;
  if (minClearance <= SIDEWALK_EXTRA) return SIDEWALK_Y;

  for (let index = 0; index < PARKING_LOTS.length; index += 1) {
    const lot = PARKING_LOTS[index];
    if (Math.abs(x - lot.x) <= PARKING_HALF_W && Math.abs(z - lot.z) <= PARKING_HALF_D) {
      return PARKING_Y;
    }
  }

  if (
    x >= PITCH_BOUNDS.x0 &&
    x <= PITCH_BOUNDS.x1 &&
    z >= PITCH_BOUNDS.z0 &&
    z <= PITCH_BOUNDS.z1
  ) {
    return PITCH_Y;
  }

  if (isOnPlaza(x, z)) return PLAZA_Y;

  if (onDriftTrack) return DRIFT_TRACK_Y;

  return GROUND_Y;
}
