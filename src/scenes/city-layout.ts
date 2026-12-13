/**
 * Geometría compartida de la ciudad: calles, carriles, rotondas y fases de semáforo.
 * Todo el tráfico, los peatones y el mundo leen estas constantes para mantenerse coherentes.
 */

import { MADRID_JUNCTIONS } from '../data/madrid-street-plan';

export const ROAD_POSITIONS = [-72, -36, 0, 36, 72] as const;
export const ROAD_WIDTH = 9.5;
export const ROAD_HALF = ROAD_WIDTH / 2;
/** Distancia del centro de la calle al carril de cada sentido (circulación por la derecha). */
export const LANE_OFFSET = 2.2;
/** Distancia del centro del cruce a la línea de detención de los vehículos. */
export const STOP_LINE = 6.6;
/** Distancia del centro del cruce a las bandas de paso de peatones. */
export const CROSSWALK_OFFSET = 5.5;

/** Anillo de las rotondas: isla interior, carril central y bordillo exterior. */
export const RING = { inner: 3.6, outer: 7.6, lane: 5.6 } as const;
/** Radio libre que dejan las rotondas a los peatones (no cruzan el anillo). */
export const ROUNDABOUT_BLOCK = 8.2;

export interface RoundaboutDefinition {
  x: number;
  z: number;
  kind: 'fountain' | 'garden';
}

/** Plazas ajardinadas y glorietas situadas en intersecciones nombradas del plan vectorial. */
const roundaboutJunctions = [
  { id: 'cibeles', kind: 'fountain' },
  { id: 'sol', kind: 'garden' },
  { id: 'plaza-mayor', kind: 'garden' },
  { id: 'plaza-villa', kind: 'garden' },
  { id: 'cortes', kind: 'garden' },
] as const;
export const ROUNDABOUTS: readonly RoundaboutDefinition[] = roundaboutJunctions.map(
  ({ id, kind }) => {
    const junction = MADRID_JUNCTIONS.find((candidate) => candidate.id === id);
    if (!junction) throw new Error(`Glorieta sin intersección en el plan: ${id}`);
    return { x: junction.x, z: junction.z, kind };
  },
);

/** Cruces con semáforo: solo 4 de los 20 cruces posibles, en el anillo interior de la ciudad. */
export const SIGNAL_INTERSECTIONS: ReadonlyArray<{ x: number; z: number }> =
  MADRID_JUNCTIONS.filter((junction) => junction.signal).map(({ x, z }) => ({ x, z }));

/** Regla de tiempos: 20 s en verde para un eje, 3 s en rojo de despeje, después el otro eje. */
export const GREEN_SECONDS = 20;
export const CLEAR_SECONDS = 3;
/** Tiempo que espera un peatón junto al semáforo antes de que se ponga en rojo para cruzar. */
export const PEDESTRIAN_WAIT_SECONDS = 3;

export type SignalPhase = 'green' | 'red' | 'none';
export type Axis = 'x' | 'z';

export function isRoundabout(x: number, z: number): boolean {
  return ROUNDABOUTS.some((roundabout) => roundabout.x === x && roundabout.z === z);
}

/** Indica si un punto cae dentro del radio de alguna rotonda (para evitar mobiliario y peatones). */
export function nearRoundabout(x: number, z: number, radius: number = ROUNDABOUT_BLOCK): boolean {
  return ROUNDABOUTS.some((roundabout) => Math.hypot(x - roundabout.x, z - roundabout.z) < radius);
}

/** Coordenada del punto del carril a lo largo del eje (lane = lado derecho respecto al sentido). */
export function laneOffsetFor(axis: Axis, dir: 1 | -1): { x: number; z: number } {
  // Vector derecho respecto al sentido de marcha f = (fx, fz): r = (-fz, fx).
  if (axis === 'x') return { x: 0, z: LANE_OFFSET * dir };
  return { x: -LANE_OFFSET * dir, z: 0 };
}
