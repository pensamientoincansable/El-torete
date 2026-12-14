/**
 * Reparto de la vegetación sobre el plano de la ciudad (lógica pura, sin Three.js).
 *
 * Reglas de colocación:
 *  - Cada copia va en la acera, a `TREE_CURB_OFFSET` del eje de la calle (la calzada es ±4,75
 *    y la acera va de 4,95 a 7,65). Se exige además que el tronco y el hueco mínimo de la copa
 *    queden fuera de la calzada, así que ningún árbol invade la carretera.
 *  - Se descartan cruces, rotondas, puntos de servicio, el circuito de derrape, las parcelas
 *    con edificio y las copias demasiado juntas entre sí.
 *  - Fuera del casco urbano se plantan manchas de arbolado en las franjas exteriores, también
 *    fuera de cualquier calzada.
 */

import { ROUNDABOUTS, ROUNDABOUT_BLOCK, nearRoundabout } from './city-layout';
import {
  MADRID_JUNCTIONS,
  MADRID_STREETS,
  isMadridRoad,
  streetJunction,
} from '../data/madrid-street-plan';
import { SERVICE_POINTS } from './city-plan';
import { TREE_MIN_GAP, type TreeSpot } from './trees';

/** Distancia del eje de la calle a la fila de árboles de la acera (calzada: ±4,75). */
export const TREE_CURB_OFFSET = 6.25;
/** Separación entre árboles consecutivos de la misma acera (m). */
const TREE_SPACING = 13.5;
/** Holgura mínima entre el tronco y el borde de la calzada (m). */
const ROAD_MARGIN = 0.7;
/** Colores de copa: verdes de barrio con alguna copia más dorada. */
const TREE_TINTS = [0xffffff, 0xf2f7e8, 0xe6f0c8, 0xffe9c4, 0xdfe9d2] as const;
/** Alturas de calle (el modelo mide 27,46 m): de 5,5 a 7,7 m. */
const TREE_SCALES = [0.2, 0.235, 0.26, 0.28] as const;
/** Límite del mapa (idéntico al de `World.canMoveTo`). */
const CITY_LIMIT = 105;
/** Borde este de la ciudad: a partir de aquí solo está el circuito de derrape. */
const CITY_EAST_EDGE = 84;
/** Fila exterior de árboles (paralela a las calles de los extremos). */
const OUTER_ROW = 99;
/**
 * Árbol de la isla de las rotondas ajardinadas: escala 0,26 → 7,14 m de alto y 2,3 m de radio
 * de copa, que cabe de sobra en la isla (radio libre 3,55 m) sin tapar el anillo.
 */
const ROUNDABOUT_TREE_SCALE = 0.26;

export interface TreeRegion {
  /** Rectángulos sólidos donde no se puede plantar (edificios, vallas, negocios). */
  blocked: ReadonlyArray<{ x: number; z: number; width: number; depth: number }>;
  /** El circuito de derrape y su grava. */
  driftContains(x: number, z: number, radius: number): boolean;
}

function insideRect(
  x: number,
  z: number,
  radius: number,
  rect: { x: number; z: number; width: number; depth: number },
): boolean {
  const nearestX = Math.max(rect.x - rect.width / 2, Math.min(x, rect.x + rect.width / 2));
  const nearestZ = Math.max(rect.z - rect.depth / 2, Math.min(z, rect.z + rect.depth / 2));
  return Math.hypot(x - nearestX, z - nearestZ) < radius;
}

function insideRoad(x: number, z: number, margin: number): boolean {
  return isMadridRoad(x, z, margin);
}

/**
 * Árbol central de cada rotonda ajardinada (las de fuente no llevan). Se devuelven aparte y
 * siempre: son puntos fijos del plano, no dependen de solapes ni de la semilla.
 */
export function roundaboutTreeSpots(): TreeSpot[] {
  return ROUNDABOUTS.filter((roundabout) => roundabout.kind === 'garden').map(
    (roundabout, index) => ({
      x: roundabout.x,
      z: roundabout.z,
      scale: ROUNDABOUT_TREE_SCALE,
      // Un giro distinto por rotonda para que las cuatro copas no se vean clonadas.
      yaw: (index / 4) * Math.PI * 2 + 0.4,
      tint: TREE_TINTS[(index + 1) % TREE_TINTS.length],
      seed: index / 4,
    }),
  );
}

/**
 * Calcula todas las posiciones de árbol. La escala y la variedad salen de la semilla, de modo
 * que el reparto es determinista (la misma ciudad en cada partida).
 */
export function planTreeSpots(region: TreeRegion): TreeSpot[] {
  const spots: TreeSpot[] = [];
  const serviceSpots = Object.values(SERVICE_POINTS);
  let seed = 1;

  const tryAdd = (x: number, z: number): void => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const noise = (seed % 1000) / 1000;
    if (Math.abs(x) > CITY_LIMIT - 4 || Math.abs(z) > CITY_LIMIT - 2) return;
    if (x > CITY_EAST_EDGE - 4) return;
    if (nearRoundabout(x, z, ROUNDABOUT_BLOCK + 2.5)) return;
    if (MADRID_JUNCTIONS.some((junction) => Math.hypot(x - junction.x, z - junction.z) < 8)) return;
    if (serviceSpots.some((spot) => Math.hypot(x - spot.x, z - spot.z) < 3.8)) return;
    if (region.driftContains(x, z, 1.5)) return;

    const scale = TREE_SCALES[Math.floor(noise * TREE_SCALES.length) % TREE_SCALES.length];
    const spot: TreeSpot = {
      x,
      z,
      scale,
      yaw: noise * Math.PI * 2,
      tint: TREE_TINTS[Math.floor((seed >> 3) % TREE_TINTS.length)],
      seed: ((seed >> 5) % 997) / 997,
    };

    // El tronco debe quedar fuera de la calzada; la copa sí puede volar sobre el asfalto.
    if (insideRoad(x, z, ROAD_MARGIN)) return;
    // Comprueba también la calzada vectorial real (de ancho variable): el test anterior
    // consultaba solo la retícula heredada y dejaba pasar troncos en calles nuevas/diagonales.
    if (
      MADRID_STREETS.some((route) => {
        for (let segment = 1; segment < route.points.length; segment += 1) {
          const a = streetJunction(route.points[segment - 1]);
          const b = streetJunction(route.points[segment]);
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const lengthSq = dx * dx + dz * dz;
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
          if (Math.hypot(x - a.x - t * dx, z - a.z - t * dz) < route.width / 2 + 0.65) return true;
        }
        return false;
      })
    )
      return;
    // Y no pueden tocar fachadas ni mobiliario sólido.
    if (region.blocked.some((rect) => insideRect(x, z, 0.85, rect))) return;
    if (spots.some((other) => Math.hypot(other.x - x, other.z - z) < TREE_MIN_GAP)) return;
    spots.push(spot);
  };

  // Filas de arbolado sobre ambas aceras de cada polilínea, también en calles diagonales.
  for (const route of MADRID_STREETS) {
    for (let segment = 1; segment < route.points.length; segment += 1) {
      const a = streetJunction(route.points[segment - 1]);
      const b = streetJunction(route.points[segment]);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < TREE_SPACING) continue;
      const nx = -dz / length;
      const nz = dx / length;
      const offset = route.width / 2 + (TREE_CURB_OFFSET - 4.75);
      for (let along = 7; along < length - 6; along += TREE_SPACING) {
        const t = along / length;
        for (const side of [-1, 1]) {
          tryAdd(a.x + dx * t + side * nx * offset, a.z + dz * t + side * nz * offset);
        }
      }
    }
  }

  // Manchas de arbolado en las franjas exteriores (norte y sur), fuera de la red de calles.
  for (let along = -90; along <= 78; along += 11) {
    tryAdd(along, -OUTER_ROW + 3);
    tryAdd(along + 4.5, OUTER_ROW - 3);
  }

  // Las rotondas ajardinadas llevan su árbol en el centro de la isla.
  spots.push(...roundaboutTreeSpots());

  return spots;
}
