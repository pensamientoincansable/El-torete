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

import { ROAD_HALF, ROAD_POSITIONS } from './city-layout';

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

/** Las cuatro parcelas de cada manzana, con clave estable: "bx:bz:NE" etc. */
export const LOTS: readonly Lot[] = BLOCK_CENTERS.flatMap((blockX) =>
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

/** Rotación Y de un plano (rótulo) que mira hacia fuera de la fachada. */
export function facadeYaw(side: Side): number {
  if (side === 'E') return Math.PI / 2;
  if (side === 'W') return -Math.PI / 2;
  if (side === 'N') return Math.PI;
  return 0;
}

/** Calle exterior más alejada del centro: a partir de ella empieza la franja exterior. */
const OUTERMOST_ROAD = Math.max(...ROAD_POSITIONS);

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
  const limit = BUILD_LINE + margin;
  return (
    ROAD_POSITIONS.some((road) => Math.abs(x - road) < limit) ||
    ROAD_POSITIONS.some((road) => Math.abs(z - road) < limit)
  );
}

/** Comprueba que un rectángulo no toca la calzada ni la acera de ninguna calle. */
export function rectClearOfRoads(rect: Rect): boolean {
  const clearX = ROAD_POSITIONS.every(
    (road) => road + BUILD_LINE <= rect.x0 || road - BUILD_LINE >= rect.x1,
  );
  const clearZ = ROAD_POSITIONS.every(
    (road) => road + BUILD_LINE <= rect.z0 || road - BUILD_LINE >= rect.z1,
  );
  return clearX && clearZ;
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
const RESERVED_LOTS = new Set<string>([
  ...BUSINESSES.map((business) => business.lot),
  ...SHOPS.map((shop) => shop.lot),
]);

/** Manzana completa del desguace: no se construye nada en sus parcelas salvo el recinto. */
export const YARD_BLOCK = { x: 54, z: -18 } as const;

export function isYardLot(lot: Lot): boolean {
  return lot.blockX === YARD_BLOCK.x && lot.blockZ === YARD_BLOCK.z;
}

/** Punto de servicio de un negocio: justo en la acera, delante de su puerta. */
export function serviceFrontOf(business: BusinessDefinition): { x: number; z: number } {
  if (business.kind === 'yard') {
    // Puerta del recinto: borde oeste de la manzana, junto a la acera de la calle x = 36.
    return { x: YARD_BLOCK.x - 10.35 - 1.35, z: YARD_BLOCK.z };
  }
  return sidewalkFront(lotByKey(business.lot), business.side);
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
    if (RESERVED_LOTS.has(lot.key) || isYardLot(lot)) {
      random();
      continue;
    }
    if (random() < 0.12) {
      random();
      continue;
    }
    const width = 8.6 + random() * 0.8;
    const depth = 8.6 + random() * 0.8;
    records.push({
      x: lot.x,
      z: lot.z,
      width,
      depth,
      // Plantas de 2,9 m: de tres a seis alturas (9 a 15 m), como las manzanas del barrio.
      height: 8.7 + Math.floor(random() * 4) * 2.9,
      color: records.length % 7,
    });
  }
  return records;
}
