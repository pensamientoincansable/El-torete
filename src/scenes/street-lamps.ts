/**
 * Farolas del barrio: dónde van y qué ocupan.
 *
 * Vive aparte del mundo porque hay dos módulos que necesitan la misma respuesta: el que planta las
 * farolas (para dibujarlas) y el que planta los árboles (para no poner un árbol encima de una
 * farola).
 *
 * ## Estilo
 *
 * Son las farolas de barrio de los 80: mástil esbelto, brazo que vuela sobre la calzada y una
 * luminaria de sodio colgando de la punta, con pantalla de chapa. Van a los dos lados de cada
 * calle, cada 18 m, filtrando solapes entre rutas que comparten tramo, glorietas, cruces
 * semaforizados, fachadas y recintos cerrados.
 */

import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { ROUNDABOUT_BLOCK, SIGNAL_INTERSECTIONS, nearRoundabout } from './city-layout';

/** Distancia entre farolas de la misma calle. */
export const LAMP_SPACING = 18;
/** Separación mínima entre dos farolas cualesquiera (evita pares duplicados en tramos compartidos). */
export const LAMP_MIN_GAP = 10;
/** Radio que ocupa una farola (mástil, brazo y luminaria) para no plantar nada debajo. */
export const LAMP_CLEARANCE = 1.6;
/** Margen mínimo del mástil frente a edificios y vallas. */
const LAMP_BUILDING_CLEARANCE = 0.9;
/** Distancia mínima del mástil a un cruce semaforizado (donde ya hay báculos de semáforo). */
const LAMP_SIGNAL_CLEARANCE = 9.5;

export interface LampSpot {
  x: number;
  z: number;
  /** Hacia dónde apunta el brazo: 0 = +z, π = −z, ±π/2 = ±x. */
  yaw: number;
}

export interface LampBlocker {
  x: number;
  z: number;
  width: number;
  depth: number;
}

function insideRect(x: number, z: number, radius: number, rect: LampBlocker): boolean {
  const nearestX = Math.max(rect.x - rect.width / 2, Math.min(x, rect.x + rect.width / 2));
  const nearestZ = Math.max(rect.z - rect.depth / 2, Math.min(z, rect.z + rect.depth / 2));
  return Math.hypot(x - nearestX, z - nearestZ) < radius;
}

/**
 * Coloca las farolas de todo el mapa.
 *
 * Se separan de las rotondas (no hay acera en el anillo), de los cruces semaforizados (allí van
 * los báculos y las cebras), de los edificios/vallas recibidos y de cualquier otra farola ya
 * colocada.
 */
export function planLampSpots(blocked: ReadonlyArray<LampBlocker> = []): LampSpot[] {
  const spots: LampSpot[] = [];
  for (const route of MADRID_STREETS) {
    for (let segment = 1; segment < route.points.length; segment += 1) {
      const a = streetJunction(route.points[segment - 1]);
      const b = streetJunction(route.points[segment]);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < LAMP_SPACING) continue;
      const nx = -dz / length;
      const nz = dx / length;
      const offset = route.width / 2 + 2.15;
      for (let along = 7; along < length - 5; along += LAMP_SPACING) {
        const t = along / length;
        for (const side of [-1, 1] as const) {
          const towardRoadX = -side * nx;
          const towardRoadZ = -side * nz;
          const x = a.x + dx * t + side * nx * offset;
          const z = a.z + dz * t + side * nz * offset;
          // En intersecciones oblicuas puede pasar otra calzada por la acera de esta ruta.
          if (isMadridRoad(x, z, 0.45)) continue;
          if (nearRoundabout(x, z, ROUNDABOUT_BLOCK + 1.2)) continue;
          if (
            SIGNAL_INTERSECTIONS.some(
              (signal) => Math.hypot(signal.x - x, signal.z - z) < LAMP_SIGNAL_CLEARANCE,
            )
          ) {
            continue;
          }
          if (blocked.some((rect) => insideRect(x, z, LAMP_BUILDING_CLEARANCE, rect))) continue;
          if (spots.some((other) => Math.hypot(other.x - x, other.z - z) < LAMP_MIN_GAP)) continue;
          spots.push({ x, z, yaw: Math.atan2(towardRoadX, towardRoadZ) });
        }
      }
    }
  }
  return spots;
}

/**
 * Cuadrados que ocupa cada farola, para que el planificador de árboles los evite.
 *
 * Se devuelven como rectángulos porque es el formato que ya usa `tree-plan` para las fachadas y el
 * mobiliario sólido: así el árbol se aparta solo, sin lógica nueva.
 */
export function lampFootprints(
  spots: ReadonlyArray<LampSpot> = planLampSpots(),
): Array<{ x: number; z: number; width: number; depth: number }> {
  return spots.map((spot) => ({
    x: spot.x,
    z: spot.z,
    width: LAMP_CLEARANCE * 2,
    depth: LAMP_CLEARANCE * 2,
  }));
}
