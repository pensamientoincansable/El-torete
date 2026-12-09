/**
 * Geometría compartida de la ciudad: calles, carriles, rotondas y fases de semáforo.
 * Todo el tráfico, los peatones y el mundo leen estas constantes para mantenerse coherentes.
 */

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

/** Cinco rotondas: las cuatro esquinas del mapa y el centro. */
export const ROUNDABOUTS: readonly RoundaboutDefinition[] = [
  { x: 0, z: 0, kind: 'fountain' },
  { x: -72, z: -72, kind: 'garden' },
  { x: 72, z: -72, kind: 'garden' },
  { x: -72, z: 72, kind: 'garden' },
  { x: 72, z: 72, kind: 'garden' },
];

export const SIGNAL_CYCLE = 24;
export type SignalPhase = 'green' | 'yellow' | 'red';
export type Axis = 'x' | 'z';

export function isRoundabout(x: number, z: number): boolean {
  return ROUNDABOUTS.some((roundabout) => roundabout.x === x && roundabout.z === z);
}

/** Indica si un punto cae dentro del radio de alguna rotonda (para evitar mobiliario y peatones). */
export function nearRoundabout(x: number, z: number, radius: number = ROUNDABOUT_BLOCK): boolean {
  return ROUNDABOUTS.some((roundabout) => Math.hypot(x - roundabout.x, z - roundabout.z) < radius);
}

/**
 * Fase del semáforo para los vehículos que circulan en un eje.
 * Eje X (calles en sentido X): verde 0–9 s, ámbar 9–11 s, rojo el resto.
 * Eje Z: rojo 0–12 s, verde 12–21 s, ámbar 21–23 s, rojo 23–24 s.
 * El instante 11–12 s y 23–24 s son despejes con todo en rojo.
 */
export function signalPhase(axis: Axis, time: number): SignalPhase {
  const t = ((time % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  if (axis === 'x') {
    if (t < 9) return 'green';
    if (t < 11) return 'yellow';
    return 'red';
  }
  if (t < 12) return 'red';
  if (t < 21) return 'green';
  if (t < 23) return 'yellow';
  return 'red';
}

/** Coordenada del punto del carril a lo largo del eje (lane = lado derecho respecto al sentido). */
export function laneOffsetFor(axis: Axis, dir: 1 | -1): { x: number; z: number } {
  // Vector derecho respecto al sentido de marcha f = (fx, fz): r = (-fz, fx).
  if (axis === 'x') return { x: 0, z: LANE_OFFSET * dir };
  return { x: -LANE_OFFSET * dir, z: 0 };
}
