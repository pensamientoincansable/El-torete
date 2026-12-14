/**
 * Plano de parcelas de la ciudad: manzanas, lotes, franjas exteriores y negocios.
 *
 * Todo lo que se construye sobre el suelo (edificios, rótulos, puertas, vallas y puntos de
 * servicio) sale de aquí. Así ningún edificio invade la calzada ni la acera, y cada negocio
 * queda en su parcela, con la puerta mirando a la calle y el rótulo sobre esa puerta.
 *
 * Geometría de referencia (metros, respecto al eje de cada calle):
 * - calzada: ±4.75; acera: 4.95 a 7.15 (2,2 m de ancho, centro 6.05); edificación desde 7.15.
 * - El ancho de acera es el real de un barrio: una base lisa, sin franjas ni junquillos.
 * - cada manzana libre ocupa ±10.35 alrededor de su centro (ver BLOCK_CENTERS).
 */

import { ROAD_HALF, ROAD_POSITIONS, RING, ROUNDABOUTS } from './city-layout';
import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { DriftTrack, DRIFT_TRACK_WIDTH } from './drift-track';

/** Distancia del eje de una calle al límite de edificación (calzada + acera). */
export const BUILD_LINE = 7.15;
/**
 * Calzada + acera = límite de edificación (4,75 + 2,4 = 7,15). Se deriva del ancho de calzada
 * para que no puedan desincronizarse: la acera es la franja que queda hasta la fachada.
 */
/** Centro de la acera respecto al eje de la calle (mitad de la losa). */
export const SIDEWALK_CENTER = ROAD_HALF + (BUILD_LINE - ROAD_HALF) / 2;
/** Ancho de la acera: una base lisa de dos metros y pico, como una acera de barrio. */
export const SIDEWALK_WIDTH = BUILD_LINE - ROAD_HALF;
/** Centros de las manzanas: cada una queda entre dos calles consecutivas (±18 y ±54). */
export const BLOCK_CENTERS = [-54, -18, 18, 54] as const;
/** Semianchura de una manzana libre desde su centro. */
export const BLOCK_HALF = 10.35;
/** Separación del centro de la manzana al centro de cada parcela. */
export const LOT_OFFSET = 5.1;
/** Semianchura de la huella de un edificio (deja 0.4 m entre parcelas vecinas). */
export const LOT_HALF = 4.75;
/** Hueco entre el frente de un edificio y el borde de la acera (un palmo, sin retranqueo). */
export const FRONT_GAP = 0.2;
/** Distancia del frente de un edificio al centro de la acera (puerta → punto de servicio). */
export const SIDEWALK_REACH = FRONT_GAP + (BUILD_LINE - SIDEWALK_CENTER);

/** Límite norte/sur/oeste del mapa edificable (la franja exterior llega hasta aquí). */
export const EXTERIOR_LIMIT = 99;

export type Side = 'N' | 'S' | 'E' | 'W';

/** Vector hacia fuera de la fachada: N = -Z, S = +Z, E = +X, W = -X. */
export const SIDE_DIRECTION: Record<Side, { x: number; z: number }> = {
  N: { x: 0, z: -1 },
  S: { x: 0, z: 1 },
  E: { x: 1, z: 0 },
  W: { x: -1, z: 0 },
};

export interface Lot {
  key: string;
  x: number;
  z: number;
  blockX: number;
  blockZ: number;
}

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Claves estables para negocios/misiones; las coordenadas físicas se asignan al trazado vectorial. */
const GRID_LOTS: readonly Lot[] = BLOCK_CENTERS.flatMap((blockX) =>
  BLOCK_CENTERS.flatMap((blockZ) =>
    ([-1, 1] as const).flatMap((sx) =>
      ([-1, 1] as const).map((sz) => ({
        key: `${blockX}:${blockZ}:${sz < 0 ? 'N' : 'S'}${sx < 0 ? 'W' : 'E'}`,
        x: blockX + sx * LOT_OFFSET,
        z: blockZ + sz * LOT_OFFSET,
        blockX,
        blockZ,
      })),
    ),
  ),
);

const OUTERMOST_ROAD = Math.max(...ROAD_POSITIONS);
export const YARD_BLOCK = { x: 35, z: -80 };
const circuit = new DriftTrack();

/**
 * Situación física de cada parcela sobre el trazado actual de calles.
 *
 * Las claves son las mismas manzanas de siempre (estables para negocios y misiones), pero
 * las coordenadas ya no salen de una cuadrícula fija: se reparten por los huecos libres
 * del plano vectorial, con las fachadas orientadas a la calle siempre que sea posible.
 * Ninguna huella pisa calzada, acera, rotonda, circuito, aparcamiento, desguace ni nave.
 */
const LOT_SITES: Readonly<Record<string, { x: number; z: number }>> = {
  '-54:-54:NW': { x: -82.61, z: 48.94 },
  '-54:-54:NE': { x: -47.32, z: -60.99 },
  '-54:-54:SW': { x: -60.73, z: -49.29 },
  '-54:-54:SE': { x: -79.87, z: -16.26 },
  '-54:-18:NW': { x: -75.36, z: 38.79 },
  '-54:-18:NE': { x: -72.94, z: 75.92 },
  '-54:-18:SW': { x: -72.07, z: -38.43 },
  '-54:-18:SE': { x: -77.26, z: -6.11 },
  '-54:18:NW': { x: -62.79, z: 77.95 },
  '-54:18:NE': { x: -35.03, z: 13.07 },
  '-54:18:SW': { x: 65.02, z: -78.34 },
  '-54:18:SE': { x: -69.97, z: 28.0 },
  '-54:54:NW': { x: 65.75, z: 59.17 },
  '-54:54:NE': { x: 73.84, z: -10.46 },
  '-54:54:SW': { x: 76.96, z: 1.81 },
  '-54:54:SE': { x: 77.97, z: -22.12 },
  '-18:-54:NW': { x: 80.05, z: -32.27 },
  '-18:-54:NE': { x: 84.2, z: -52.57 },
  '-18:-54:SW': { x: -84.8, z: 6.65 },
  '-18:-54:SE': { x: -33.33, z: -54.6 },
  '-18:-18:NW': { x: -80.12, z: 17.85 },
  '-18:-18:NE': { x: -46.16, z: -50.84 },
  '-18:-18:SW': { x: -74.65, z: 4.04 },
  '-18:-18:SE': { x: -80.12, z: 28.0 },
  '-18:18:NW': { x: -74.97, z: 86.07 },
  '-18:18:NE': { x: 1.21, z: 22.01 },
  '-18:18:SW': { x: -64.82, z: 88.1 },
  '-18:18:SE': { x: -51.35, z: 82.98 },
  '-18:54:NW': { x: 10.25, z: -70.73 },
  '-18:54:NE': { x: -6.8, z: 40.63 },
  '-18:54:SW': { x: -35.34, z: 82.71 },
  '-18:54:SE': { x: 12.0, z: 70.2 },
  '18:-54:NW': { x: 45.95, z: 70.33 },
  '18:-54:NE': { x: 66.25, z: 69.32 },
  '18:-54:SW': { x: 9.24, z: -47.99 },
  '18:-54:SE': { x: -78.16, z: -66.85 },
  '18:-18:NW': { x: -58.74, z: -59.39 },
  '18:-18:NE': { x: -48.48, z: -71.14 },
  '18:-18:SW': { x: 15.5, z: -58.9 },
  '18:-18:SE': { x: -38.33, z: -72.3 },
  '18:18:NW': { x: 11.91, z: 85.23 },
  '18:18:NE': { x: 22.06, z: 83.36 },
  '18:18:SW': { x: 36.31, z: 80.99 },
  '18:18:SE': { x: 11.63, z: 26.74 },
  '18:54:NW': { x: 3.35, z: 38.76 },
  '18:54:NE': { x: 35.9, z: 63.5 },
  '18:54:SW': { x: 46.46, z: 80.48 },
  '18:54:SE': { x: 22.2, z: 67.0 },
  '54:-54:NW': { x: 66.76, z: 79.47 },
  '54:-54:NE': { x: 54.87, z: -71.42 },
  '54:-54:SW': { x: -80.42, z: -48.67 },
  '54:-54:SE': { x: 82.13, z: -42.42 },
  '54:-18:NW': { x: -49.64, z: -81.29 },
  '54:-18:NE': { x: -39.49, z: -82.45 },
  '54:-18:SW': { x: 19.18, z: -82.04 },
  '54:-18:SE': { x: -84.75, z: 65.25 },
  '54:18:NW': { x: -83.0, z: -38.5 },
  '54:18:NE': { x: -83.0, z: -28.3 },
  '54:18:SW': { x: 37.65, z: 14.25 },
  '54:18:SE': { x: -62.6, z: -82.8 },
  '54:54:NW': { x: 49.6, z: 60.0 },
  '54:54:NE': { x: -62.6, z: -72.6 },
  '54:54:SW': { x: 1.8, z: 87.4 },
  '54:54:SE': { x: 52.8, z: -82.8 },
};

export const LOTS: readonly Lot[] = GRID_LOTS.map((lot) => ({
  ...lot,
  ...(LOT_SITES[lot.key] ?? { x: lot.x, z: lot.z }),
}));

export function lotByKey(key: string): Lot {
  const lot = LOTS.find((candidate) => candidate.key === key);
  if (!lot) throw new Error(`Parcela desconocida: ${key}`);
  return lot;
}

/** Huella de un edificio que ocupa la parcela completa (con su hueco de 0.4 m). */
export function lotRect(lot: Lot): Rect {
  return {
    x0: lot.x - LOT_HALF,
    x1: lot.x + LOT_HALF,
    z0: lot.z - LOT_HALF,
    z1: lot.z + LOT_HALF,
  };
}

/** Centro de la fachada indicada de una parcela. */
export function facadeCenter(lot: Lot, side: Side): { x: number; z: number } {
  const d = SIDE_DIRECTION[side];
  return { x: lot.x + d.x * LOT_HALF, z: lot.z + d.z * LOT_HALF };
}

/** Punto de la acera delante de la fachada: aquí se sitúan los puntos de servicio. */
export function sidewalkFront(lot: Lot, side: Side): { x: number; z: number } {
  const d = SIDE_DIRECTION[side];
  const face = facadeCenter(lot, side);
  return { x: face.x + d.x * SIDEWALK_REACH, z: face.z + d.z * SIDEWALK_REACH };
}

/** Elige la fachada orientada a la calle vectorial más próxima; evita calzadas y parcelas ajenas. */
export function businessFrontSide(lot: Lot): Side {
  let best: Side = 'N';
  let bestScore = Infinity;
  const others = LOTS.filter((candidate) => candidate.key !== lot.key);
  for (const side of ['N', 'S', 'E', 'W'] as const) {
    const face = facadeCenter(lot, side);
    const front = sidewalkFront(lot, side);
    const direction = SIDE_DIRECTION[side];
    let distanceToRoad = Infinity;
    for (const route of MADRID_STREETS) {
      for (let index = 1; index < route.points.length; index += 1) {
        const a = streetJunction(route.points[index - 1]);
        const b = streetJunction(route.points[index]);
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const lengthSq = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, ((face.x - a.x) * dx + (face.z - a.z) * dz) / lengthSq));
        distanceToRoad = Math.min(
          distanceToRoad,
          Math.hypot(face.x - a.x - dx * t, face.z - a.z - dz * t),
        );
      }
    }
    // La puerta y el caminito hasta la acera no pueden cruzar la calzada ni otra parcela.
    let blocked = isMadridRoad(front.x, front.z);
    for (let step = 0.2; step <= SIDEWALK_REACH + 0.01 && !blocked; step += 0.25) {
      const x = face.x + direction.x * step;
      const z = face.z + direction.z * step;
      if (isMadridRoad(x, z)) blocked = true;
      else {
        for (const other of others) {
          if (
            x > other.x - LOT_HALF &&
            x < other.x + LOT_HALF &&
            z > other.z - LOT_HALF &&
            z < other.z + LOT_HALF
          ) {
            blocked = true;
            break;
          }
        }
      }
    }
    const score = distanceToRoad + (blocked ? 1000 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = side;
    }
  }
  return best;
}

/** Rotación Y de un plano (rótulo) que mira hacia fuera de la fachada. */
export function facadeYaw(side: Side): number {
  if (side === 'E') return Math.PI / 2;
  if (side === 'W') return -Math.PI / 2;
  if (side === 'N') return Math.PI;
  return 0;
}

/** Calle exterior más alejada del centro: a partir de ella empieza la franja exterior. */

/** Franjas exteriores: una fila de naves por manzana, fuera de la red de calles. */
export function exteriorRects(): Array<{ side: 'N' | 'S' | 'W'; rect: Rect }> {
  const out: Array<{ side: 'N' | 'S' | 'W'; rect: Rect }> = [];
  const north = -OUTERMOST_ROAD - BUILD_LINE - FRONT_GAP;
  const south = OUTERMOST_ROAD + BUILD_LINE + FRONT_GAP;
  for (const center of BLOCK_CENTERS) {
    const span = { a: center - BLOCK_HALF, b: center + BLOCK_HALF };
    out.push({
      side: 'N',
      rect: { x0: span.a, x1: span.b, z0: -EXTERIOR_LIMIT, z1: north },
    });
    out.push({
      side: 'S',
      rect: { x0: span.a, x1: span.b, z0: south, z1: EXTERIOR_LIMIT },
    });
    out.push({
      side: 'W',
      rect: { x0: -EXTERIOR_LIMIT, x1: north, z0: span.a, z1: span.b },
    });
  }
  return out;
}

/** Cruces de calle: cualquier punto dentro de la calzada o de la acera de una calle. */
export function inRoadCorridor(x: number, z: number, margin = 0): boolean {
  // Incluye la acera además del asfalto para que parcelas y mobiliario respeten la línea de calle.
  return isMadridRoad(x, z, BUILD_LINE - ROAD_HALF + margin);
}

function segmentIntersectsRect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  rect: Rect,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  let lower = 0;
  let upper = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [ax - rect.x0, rect.x1 - ax, az - rect.z0, rect.z1 - az];
  for (let index = 0; index < 4; index += 1) {
    if (Math.abs(p[index]) < 1e-9) {
      if (q[index] < 0) return false;
      continue;
    }
    const ratio = q[index] / p[index];
    if (p[index] < 0) lower = Math.max(lower, ratio);
    else upper = Math.min(upper, ratio);
    if (lower > upper) return false;
  }
  return true;
}

/** Comprueba que una parcela deja libre calzada, bordillo y acera del trazado vectorial. */
export function rectClearOfRoads(rect: Rect): boolean {
  // Reserva también las barreras y el espacio entre muestras de la curva.
  if (
    rect.x1 > 70 &&
    circuit.centerline.some(
      ({ x, z }) =>
        Math.hypot(Math.max(rect.x0 - x, 0, x - rect.x1), Math.max(rect.z0 - z, 0, z - rect.z1)) <
        DRIFT_TRACK_WIDTH / 2 + 2,
    )
  )
    return false;

  const clearOfStreets = MADRID_STREETS.every((route) => {
    const clearance = route.width / 2 + SIDEWALK_WIDTH;
    const expanded = {
      x0: rect.x0 - clearance,
      x1: rect.x1 + clearance,
      z0: rect.z0 - clearance,
      z1: rect.z1 + clearance,
    };
    for (let index = 1; index < route.points.length; index += 1) {
      const a = streetJunction(route.points[index - 1]);
      const b = streetJunction(route.points[index]);
      if (segmentIntersectsRect(a.x, a.z, b.x, b.z, expanded)) return false;
    }
    return true;
  });
  if (!clearOfStreets) return false;
  return ROUNDABOUTS.every((roundabout) => {
    const x = Math.max(rect.x0, Math.min(roundabout.x, rect.x1));
    const z = Math.max(rect.z0, Math.min(roundabout.z, rect.z1));
    return Math.hypot(x - roundabout.x, z - roundabout.z) >= RING.outer + SIDEWALK_WIDTH;
  });
}

/** Pieza horizontal del trazado de aceras: rectángulo en planta con su altura y grosor. */
export interface SidewalkSlab {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Centro y grosor en Y. */
  y: number;
  height: number;
  /** `curb` es el bordillo y `walk` la losa por la que se anda. */
  kind: 'walk' | 'curb';
}

/** Media longitud del mapa (las calles y aceras llegan hasta aquí). */
export const MAP_HALF = 110;
/** Altura del bordillo sobre la calzada: la acera queda a esa cota. */
export const CURB_HEIGHT = 0.14;
/** Grosor de la losa de la acera. */
export const SIDEWALK_THICKNESS = CURB_HEIGHT;
/** Ancho del bordillo, medido desde el borde de la calzada hacia la acera. */
export const CURB_WIDTH = 0.16;

/**
 * Trazado de aceras y bordillos de todo el mapa, calculado una sola vez.
 *
 * Es una rejilla de dos niveles, sin piezas que se pisen:
 *
 *  1. **Tramos**: a lo largo de cada calle, fuera de los cruces, con las dos aceras y sus
 *     bordillos. Se cortan en seco al llegar a la calzada de la calle transversal.
 *  2. **Esquinas**: cada cuadro que rodea un cruce se parte en cuatro piezas que encajan
 *     exactamente con las anteriores: la acera de fuera, el chaflán, el bordillo recto y el
 *     bordillo curvo. Nada se solapa, así que no hay z-fighting.
 *
 * En la Z del cruce no hay acera a propósito: ahí van los pasos de cebra y la calzada sigue
 * plana en los dos sentidos.
 */
export function sidewalkLayout(): SidewalkSlab[] {
  const slabs: SidewalkSlab[] = [];
  /** Media anchura del cuadro de una esquina: de la calzada a la línea de fachada. */
  const corner = ROAD_HALF + SIDEWALK_WIDTH;
  const walk = (x0: number, x1: number, z0: number, z1: number): void => {
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return;
    slabs.push({ x0, x1, z0, z1, y: CURB_HEIGHT / 2, height: SIDEWALK_THICKNESS, kind: 'walk' });
  };
  const curb = (x0: number, x1: number, z0: number, z1: number): void => {
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return;
    slabs.push({ x0, x1, z0, z1, y: CURB_HEIGHT / 2, height: CURB_HEIGHT, kind: 'curb' });
  };

  /** Tramos entre calles, cortados antes de la calzada de la calle siguiente. */
  const stretches: Array<[number, number]> = [];
  let start = -MAP_HALF;
  for (const road of ROAD_POSITIONS) {
    stretches.push([start, road - corner]);
    start = road + corner;
  }
  stretches.push([start, MAP_HALF]);

  for (const road of ROAD_POSITIONS) {
    for (const side of [-1, 1]) {
      const walkOuter = road + side * corner;
      const walkInner = road + side * ROAD_HALF;
      const curbOuter = road + side * (ROAD_HALF + CURB_WIDTH);
      const curbInner = road + side * ROAD_HALF;
      const lo = Math.min(walkInner, walkOuter);
      const hi = Math.max(walkInner, walkOuter);
      for (const [from, to] of stretches) {
        if (to - from < 0.5) continue;
        // Acera paralela a Z, a los lados de la calle z = road.
        walk(lo, hi, from, to);
        walk(from, to, lo, hi);
        // Bordillo contra el filo de la calzada, en los dos sentidos.
        curb(Math.min(curbInner, curbOuter), Math.max(curbInner, curbOuter), from, to);
        curb(from, to, Math.min(curbInner, curbOuter), Math.max(curbInner, curbOuter));
      }
    }
  }

  // Esquinas: cuatro piezas por vértice, encajadas sin solapes.
  for (const x of ROAD_POSITIONS) {
    for (const z of ROAD_POSITIONS) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const xs = (distance: number) => x + sx * distance;
          const zs = (distance: number) => z + sz * distance;
          const seg = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)];
          // Acera de fuera: del borde exterior de la acera transversal a la línea de fachada.
          const [fx0, fx1] = seg(xs(corner), xs(corner - SIDEWALK_WIDTH));
          const [fz0, fz1] = seg(zs(corner), zs(corner - SIDEWALK_WIDTH));
          walk(fx0, fx1, fz0, fz1);
          // Chaflán del bordillo: cuadrado de CURB_WIDTH en la esquina interior.
          const [cx0, cx1] = seg(xs(ROAD_HALF), xs(ROAD_HALF + CURB_WIDTH));
          const [cz0, cz1] = seg(zs(ROAD_HALF), zs(ROAD_HALF + CURB_WIDTH));
          curb(cx0, cx1, cz0, cz1);
          // Bordillo recto de la acera de fuera (paralelo a X).
          const [rz0, rz1] = seg(zs(corner - CURB_WIDTH), zs(corner));
          curb(fx0, fx1, rz0, rz1);
          // Bordillo recto de la acera de fuera (paralelo a Z).
          const [rx0, rx1] = seg(xs(corner - CURB_WIDTH), xs(corner));
          curb(rx0, rx1, fz0, fz1);
        }
      }
    }
  }
  return slabs;
}

export interface BuildingRecord {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  color: number;
}

/** Negocios con parcela propia: la puerta mira a la calle y el rótulo va sobre ella. */
export type BusinessKind =
  'workshop' | 'stall' | 'orphanage' | 'fuel' | 'house' | 'bank' | 'jewelry' | 'shop' | 'yard';

export interface BusinessDefinition {
  /** Marcador de servicio (id de WORLD_MARKERS) o null si es un comercio de relleno. */
  marker: string | null;
  /** Parcela (clave de LOTS) o, para el desguace, la manzana completa. */
  lot: string;
  kind: BusinessKind;
  side: Side;
  name: string;
  height?: number;
  color?: number;
}

/** Negocios del barrio. Cada marcador de servicio se sitúa en la acera de su negocio. */
export const BUSINESSES: readonly BusinessDefinition[] = [
  {
    marker: 'mechanic',
    lot: '-18:18:NE',
    kind: 'workshop',
    side: 'E',
    name: 'TALLER LOLO',
    height: 8.5,
    color: 0x966746,
  },
  { marker: 'market', lot: '-18:-18:NE', kind: 'stall', side: 'E', name: 'PUESTO DE LA PURI' },
  {
    marker: 'orphanage',
    lot: '-54:-54:NE',
    kind: 'orphanage',
    side: 'E',
    name: 'HOGAR SANTA MARÍA',
    height: 9,
    color: 0xb18b72,
  },
  {
    marker: 'contact',
    lot: '18:18:SE',
    kind: 'workshop',
    side: 'E',
    name: 'RECAMBIOS · PINTURA',
    height: 8,
    color: 0x866c55,
  },
  { marker: 'fuel', lot: '54:18:SW', kind: 'fuel', side: 'W', name: 'GASOLINERA' },
  {
    marker: 'workshop',
    lot: '-54:18:SE',
    kind: 'workshop',
    side: 'E',
    name: 'TALLER PACO',
    height: 7.5,
    color: 0x886452,
  },
  {
    marker: 'neighbor',
    lot: '-54:18:NE',
    kind: 'house',
    side: 'N',
    name: 'Nº 14',
    height: 9.5,
    color: 0xa98a6a,
  },
  {
    marker: 'bank',
    lot: '18:54:NW',
    kind: 'bank',
    side: 'N',
    name: 'BANCO CENTRAL',
    height: 9.5,
    color: 0x8b8274,
  },
  {
    marker: 'jewelry',
    lot: '18:-54:SW',
    kind: 'jewelry',
    side: 'S',
    name: 'JOYERÍA LUNA',
    height: 7.5,
    color: 0x9c7c74,
  },
  {
    marker: 'courier',
    lot: '54:54:NW',
    kind: 'shop',
    side: 'N',
    name: 'MENSAJERÍA RAFA',
    height: 7,
    color: 0x7f8a6e,
  },
  { marker: 'scrapyard', lot: '54:-18', kind: 'yard', side: 'W', name: 'DESGUACE JULIÁN' },
];

/** Comercios de relleno con rótulo propio (bar, estanco, farmacia, panadería). */
export const SHOPS: readonly BusinessDefinition[] = [
  {
    marker: null,
    lot: '-18:-54:SE',
    kind: 'shop',
    side: 'E',
    name: 'BAR',
    height: 7.5,
    color: 0x85453e,
  },
  {
    marker: null,
    lot: '-54:-18:SE',
    kind: 'shop',
    side: 'E',
    name: 'ESTANCO',
    height: 7,
    color: 0x875331,
  },
  {
    marker: null,
    lot: '18:-18:SW',
    kind: 'shop',
    side: 'W',
    name: 'FARMACIA',
    height: 8,
    color: 0x39705a,
  },
  {
    marker: null,
    lot: '-18:54:NE',
    kind: 'shop',
    side: 'E',
    name: 'PANADERÍA',
    height: 7.5,
    color: 0x9c7a55,
  },
];

/** Parcelas ya ocupadas por un negocio (no reciben edificio de relleno). */
export interface CivicSite {
  id: string;
  lot: string;
  kind:
    | 'church'
    | 'police'
    | 'court'
    | 'hospital'
    | 'laboratory'
    | 'cinema'
    | 'townhall'
    | 'social-security';
  title: string;
  color: number;
  height: number;
}

/** Equipamientos distribuidos por proximidad funcional y por el centro histórico de Madrid. */
export const CIVIC_SITES: readonly CivicSite[] = [
  {
    id: 'church',
    lot: '-54:-54:SW',
    kind: 'church',
    title: 'PARROQUIA',
    color: 0xb8aa8f,
    height: 13,
  },
  {
    id: 'police',
    lot: '54:-54:NE',
    kind: 'police',
    title: 'COMISARÍA',
    color: 0x8d9697,
    height: 10,
  },
  { id: 'court', lot: '54:-54:SE', kind: 'court', title: 'JUZGADO', color: 0xb2a58e, height: 9 },
  {
    id: 'hospital',
    lot: '18:54:SE',
    kind: 'hospital',
    title: 'HOSPITAL',
    color: 0xc9c4b5,
    height: 11,
  },
  {
    id: 'laboratory',
    lot: '18:54:NE',
    kind: 'laboratory',
    title: 'LABORATORIO',
    color: 0xb8c2b5,
    height: 8,
  },
  { id: 'cinema', lot: '-18:54:SW', kind: 'cinema', title: 'CINE', color: 0x9d7565, height: 8 },
  {
    id: 'townhall',
    lot: '-18:-18:SW',
    kind: 'townhall',
    title: 'CASA DE LA VILLA',
    color: 0xb4a58a,
    height: 12,
  },
  {
    id: 'social-security',
    lot: '-18:54:SE',
    kind: 'social-security',
    title: 'SEGURIDAD SOCIAL',
    color: 0x9c9b91,
    height: 9,
  },
];

const RESERVED_LOTS = new Set<string>([
  ...BUSINESSES.map((business) => business.lot),
  ...SHOPS.map((shop) => shop.lot),
  ...CIVIC_SITES.map((site) => site.lot),
]);

/** Punto de servicio de un negocio, en la acera de la fachada. */
export function serviceFrontOf(business: BusinessDefinition): { x: number; z: number } {
  if (business.kind === 'yard') {
    // Puerta del recinto: borde oeste de la manzana, junto a la acera de la calle x = 36.
    return { x: YARD_BLOCK.x - 10.35 - 1.35, z: YARD_BLOCK.z };
  }
  const lot = lotByKey(business.lot);
  return sidewalkFront(lot, businessFrontSide(lot));
}

/**
 * Giro Y de un vecino que espera en su punto de servicio mirando a la calle.
 *
 * El modelo del personaje mira a **+z**, así que para que mire en la dirección `(dx, dz)` el giro
 * es `atan2(dx, dz)`. La dirección es la de `SIDE_DIRECTION` del lado de la fachada: hacia fuera
 * del negocio, es decir, hacia la acera y la calle.
 */
export function npcYaw(marker: string): number {
  const business = BUSINESSES.find((entry) => entry.marker === marker);
  if (!business) return 0;
  const direction = SIDE_DIRECTION[businessFrontSide(lotByKey(business.lot))];
  return Math.atan2(direction.x, direction.z);
}

/** Puntos de servicio por marcador, calculados desde el plano (las misiones los usan). */
export const SERVICE_POINTS: Readonly<Record<string, { x: number; z: number }>> =
  Object.fromEntries(
    BUSINESSES.filter((business) => business.marker).map((business) => [
      business.marker as string,
      serviceFrontOf(business),
    ]),
  );

/**
 * Edificios de relleno: una parcela libre tiene edificio con probabilidad alta.
 * Es determinista (LCG fijo) para que la ciudad sea siempre la misma.
 */
export function fillerBuildings(): BuildingRecord[] {
  let seed = 13;
  const random = (): number => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const records: BuildingRecord[] = [];
  for (const lot of LOTS) {
    if (RESERVED_LOTS.has(lot.key)) {
      random();
      continue;
    }
    // El plano de 1985 era mucho más compacto: dejamos pocos solares vacíos y
    // completamos las manzanas residenciales sin tocar los corredores de calle.
    if (random() < 0.045) {
      random();
      continue;
    }
    const width = 8.6 + random() * 0.8;
    const depth = 8.6 + random() * 0.8;
    const candidateRect = {
      x0: lot.x - width / 2,
      x1: lot.x + width / 2,
      z0: lot.z - depth / 2,
      z1: lot.z + depth / 2,
    };
    if (!rectClearOfRoads(candidateRect)) continue;
    records.push({
      x: lot.x,
      z: lot.z,
      width,
      depth,
      height: 8.7 + Math.floor(random() * 4) * 2.9,
      color: records.length % 7,
    });
  }

  return records;
}
