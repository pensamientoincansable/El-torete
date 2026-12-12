/**
 * Red de aceras por la que caminan los peatones.
 *
 * Los peatones **no pisan la calzada**: su mundo es la red de aceras, y la calzada solo se cruza
 * por las bandas de cebra. Este módulo construye esa red y marca qué tramos son pasos de cebra.
 *
 * ## Geometría
 *
 * La acera de cada calle es una franja de 4,95 a 7,15 m del eje, y en la esquina se ensancha hasta
 * 3,25 m. Los peatones caminan por su línea central (`SIDEWALK_LANE`, 6,05 m), que es además la
 * distancia a la que el mundo pone las puertas de los negocios.
 *
 * Un cruce de dos calles tiene **cuatro esquinas**, en `(road ± lane, crossing ± lane)`. Cada
 * esquina es un nodo. Las aceras que llegan a ella la enlazan con la esquina siguiente de su misma
 * calle, y las cuatro esquinas del cruce se enlazan entre sí en cuadrado. Los lados del cuadrado
 * que caen sobre una calzada son los pasos de cebra: van de esquina a esquina justo por donde está
 * pintada la banda (de 4,05 a 6,95 m del eje), así que el peatón pisa pintura, no asfalto suelto.
 *
 * ## Por qué una red y no "camina recto y rebota"
 *
 * El código anterior movía a cada peatón en línea recta por su acera, hacia delante y hacia atrás.
 * Se veía al jugar: peatones **parados con la animación de andar** (chocaban contra el borde del
 * mapa y la dirección cambiaba cada fotograma sin que se movieran) y nunca cambiaban de calle, así
 * que la ciudad era un decorado quieto. Con la red, cada peatón recorre el barrio entero y solo
 * cruza por las cebras.
 *
 * Las rotondas se comen la esquina: sus nodos y tramos no existen, así que se rodean por las
 * aceras que quedan.
 */

import {
  CROSSWALK_OFFSET,
  ROAD_HALF,
  ROAD_POSITIONS,
  ROUNDABOUT_BLOCK,
  ROUNDABOUTS,
} from '../scenes/city-layout';
import { BUILD_LINE, MAP_HALF } from '../scenes/city-plan';

/** Distancia del eje de la calle a la línea por la que caminan los peatones (centro de la losa). */
export const SIDEWALK_LANE = (ROAD_HALF + BUILD_LINE) / 2;
/** Punta de la acera contra el borde del mapa. */
const MAP_EDGE = MAP_HALF - SIDEWALK_LANE;
/** La calzada, con el bordillo: un tramo cuyo centro cae por debajo de esto cruza asfalto. */
const ROAD_EDGE = ROAD_HALF + 0.2;

export interface WalkLink {
  to: number;
  /** Longitud del tramo en metros. */
  length: number;
  /** `true` si el tramo es un paso de cebra (pisa la calzada). */
  crosswalk: boolean;
}

export interface WalkNode {
  x: number;
  z: number;
  links: WalkLink[];
}

export interface SidewalkGraph {
  nodes: WalkNode[];
  /** Índice del nodo más cercano a una posición. */
  nearest(x: number, z: number): number;
  /** ¿El punto cae dentro de una rotonda, donde no hay acera? */
  blocks(x: number, z: number): boolean;
}

const key = (x: number, z: number): string => `${x.toFixed(2)},${z.toFixed(2)}`;
const round = (value: number): number => Math.round(value * 100) / 100;

/** ¿El punto cae dentro de una rotonda (donde no hay acera que pisar)? */
function inRoundabout(x: number, z: number): boolean {
  return ROUNDABOUTS.some(
    (roundabout) => Math.hypot(x - roundabout.x, z - roundabout.z) < ROUNDABOUT_BLOCK,
  );
}

/** ¿El tramo atraviesa la calzada de alguna calle? Se mira su punto medio y los dos extremos. */
function crossesRoadway(ax: number, az: number, bx: number, bz: number): boolean {
  const midX = (ax + bx) / 2;
  const midZ = (az + bz) / 2;
  for (const road of ROAD_POSITIONS) {
    if (Math.abs(midX - road) < ROAD_EDGE) {
      const sideA = Math.sign(ax - road);
      const sideB = Math.sign(bx - road);
      if (sideA !== 0 && sideB !== 0 && sideA !== sideB) return true;
    }
    if (Math.abs(midZ - road) < ROAD_EDGE) {
      const sideA = Math.sign(az - road);
      const sideB = Math.sign(bz - road);
      if (sideA !== 0 && sideB !== 0 && sideA !== sideB) return true;
    }
  }
  return false;
}

/**
 * Construye la red. Es barata (unas decenas de nodos) y se hace una vez al arrancar.
 */
export function buildSidewalkGraph(): SidewalkGraph {
  const nodes: WalkNode[] = [];
  const indexByKey = new Map<string, number>();

  const addNode = (x: number, z: number): number => {
    const nodeKey = key(x, z);
    const existing = indexByKey.get(nodeKey);
    if (existing !== undefined) return existing;
    const index = nodes.length;
    nodes.push({ x: round(x), z: round(z), links: [] });
    indexByKey.set(nodeKey, index);
    return index;
  };

  /**
   * Enlaza dos nodos. El tramo se marca como paso de cebra si su recta atraviesa una calzada.
   */
  const connect = (a: number, b: number): void => {
    if (a === b) return;
    const pa = nodes[a];
    const pb = nodes[b];
    const length = Math.hypot(pb.x - pa.x, pb.z - pa.z);
    if (length < 0.2) return;
    if (pa.links.some((link) => link.to === b)) return;
    const crosswalk = crossesRoadway(pa.x, pa.z, pb.x, pb.z);
    pa.links.push({ to: b, length, crosswalk });
    pb.links.push({ to: a, length, crosswalk });
  };

  /**
   * Recorre una acera recta y la enlaza en cadena. `road` es el eje de su calle, `side` el lado y
   * `vertical` el eje del recorrido. Las paradas son los extremos del mapa y las esquinas de cada
   * cruce, que quedan a `SIDEWALK_LANE` del centro del cruce en ambos ejes.
   */
  const buildSidewalk = (road: number, side: 1 | -1, vertical: boolean): void => {
    const point = (lateral: number, along: number): [number, number] =>
      vertical ? [road + lateral, along] : [along, road + lateral];
    const stops: number[] = [-MAP_EDGE, MAP_EDGE];
    for (const crossing of ROAD_POSITIONS) {
      for (const dir of [-1, 1] as const) {
        const along = round(crossing + dir * SIDEWALK_LANE);
        if (Math.abs(along) <= MAP_EDGE + 0.01) stops.push(along);
      }
    }
    const ordered = [...new Set(stops.map(round))].sort((a, b) => a - b);
    let previous: number | null = null;
    for (const along of ordered) {
      const [x, z] = point(side * SIDEWALK_LANE, along);
      if (inRoundabout(x, z)) {
        previous = null;
        continue;
      }
      const index = addNode(x, z);
      if (previous !== null) connect(previous, index);
      previous = index;
    }
  };

  for (const road of ROAD_POSITIONS) {
    for (const side of [-1, 1] as const) {
      // Una acera corre en Z (calle con eje x = road) y la de la calle perpendicular en X.
      buildSidewalk(road, side, true);
      buildSidewalk(road, side, false);
    }
  }

  // Cuadrado de cada cruce: las cuatro esquinas se enlazan dos a dos. Los lados que caen sobre una
  // calzada acaban marcados como paso de cebra por `connect`.
  for (const road of ROAD_POSITIONS) {
    for (const crossing of ROAD_POSITIONS) {
      const corners: number[] = [];
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          const index = indexByKey.get(
            key(round(road + sx * SIDEWALK_LANE), round(crossing + sz * SIDEWALK_LANE)),
          );
          if (index !== undefined) corners.push(index);
        }
      }
      for (let i = 0; i < corners.length; i += 1) {
        for (let j = i + 1; j < corners.length; j += 1) {
          const a = nodes[corners[i]];
          const b = nodes[corners[j]];
          // Solo los lados del cuadrado (comparten fila o columna), nunca las diagonales.
          if (Math.abs(a.x - b.x) < 0.01 || Math.abs(a.z - b.z) < 0.01) {
            connect(corners[i], corners[j]);
          }
        }
      }
    }
  }

  void CROSSWALK_OFFSET;

  /**
   * Salvaguarda: una red sin nodos (por ejemplo, si un cambio de geometría dejara el mapa vacío)
   * haría que los peatones pidieran `nodes[-1]`. Con este nodo de emergencia en el origen, el
   * juego sigue y la multitud simplemente se queda quieta en el centro, sin errores en consola.
   */
  if (nodes.length === 0) {
    nodes.push({ x: 0, z: 0, links: [] });
  }

  return {
    nodes,
    nearest(x, z): number {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      nodes.forEach((node, index) => {
        const distance = Math.hypot(node.x - x, node.z - z);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      return best;
    },
    blocks: inRoundabout,
  };
}
