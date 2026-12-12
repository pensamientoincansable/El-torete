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

import { ROAD_POSITIONS, nearRoundabout } from './city-layout';
import { BUILD_LINE } from './city-plan';
import { SIDEWALK_LANE } from '../entities/sidewalk-graph';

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
  for (const road of ROAD_POSITIONS) {
    for (let position = -90; position <= 90; position += LAMP_SPACING) {
      if (nearRoundabout(position, road, 11)) continue;
      if (ROAD_POSITIONS.some((cross) => Math.abs(position - cross) < BUILD_LINE + 0.9)) continue;
      // Los dos lados de la calle que corre en X, con el brazo hacia el asfalto.
      spots.push({ x: position, z: road - SIDEWALK_LANE, yaw: 0 });
      spots.push({ x: position, z: road + SIDEWALK_LANE, yaw: Math.PI });
      // Y los dos lados de la que corre en Z.
      spots.push({ x: road - SIDEWALK_LANE, z: position, yaw: -Math.PI / 2 });
      spots.push({ x: road + SIDEWALK_LANE, z: position, yaw: Math.PI / 2 });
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
