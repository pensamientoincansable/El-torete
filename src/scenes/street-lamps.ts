/**
 * Farolas del barrio: dónde van y qué ocupan.
 *
 * Vive aparte del mundo porque hay dos módulos que necesitan la misma respuesta: el que planta las
 * farolas (para dibujarlas) y el que planta los árboles (para no poner un árbol encima de una
 * farola). Si cada uno tuviera su propia cuenta, se solaparían —y de hecho pasaba: 40 de las 120
 * farolas caían dentro de un árbol.
 *
 * ## Estilo
 *
 * Son las farolas de barrio de los 80: mástil esbelto, brazo que vuela sobre la calzada y una
 * luminaria de sodio colgando de la punta, con pantalla de chapa. Y van **a los dos lados de cada
 * calle, cada 18 m**: la calle tiene que verse iluminada de forma continua, sin tramos negros entre
 * farola y farola.
 */

import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';

/** Distancia entre farolas de la misma calle. */
export const LAMP_SPACING = 18;
/** Radio que ocupa una farola (mástil, brazo y luminaria) para no plantar nada debajo. */
export const LAMP_CLEARANCE = 1.6;

export interface LampSpot {
  x: number;
  z: number;
  /** Hacia dónde apunta el brazo: 0 = +z, π = −z, ±π/2 = ±x. */
  yaw: number;
}

/**
 * Coloca las farolas de todo el mapa.
 *
 * Se separan de las rotondas (no hay acera en el anillo), de los cruces (allí van los semáforos y
 * las cebras) y de los bordes del mapa. Se ponen en las dos aceras de cada calle, con el brazo
 * metido hacia la calzada.
 */
export function planLampSpots(): LampSpot[] {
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
          if (isMadridRoad(x, z, 0.1)) continue;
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
export function lampFootprints(): Array<{ x: number; z: number; width: number; depth: number }> {
  return planLampSpots().map((spot) => ({
    x: spot.x,
    z: spot.z,
    width: LAMP_CLEARANCE * 2,
    depth: LAMP_CLEARANCE * 2,
  }));
}
