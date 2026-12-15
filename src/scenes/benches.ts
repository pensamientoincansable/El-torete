/**
 * Bancos de barrio: dónde van y cómo se fabrican con los materiales urbanos.
 *
 * ## Estilo
 * Asiento de **tablones de madera** (textura `Wood`) y **soportes de piedra o metal** (texturas
 * `Stone` / `Metal`), como el mobiliario de las plazas y aceras de los ochenta. Cada banco lleva
 * tres tablones con juntas pequeñas y dos soportes en los extremos; la mitad de los bancos
 * apunta a la piedra y la otra mitad al metal, para que no se vean todos iguales.
 *
 * ## Colocación
 * Van en la **acera**, a una distancia fija del eje de la calle (la fila de la calzada), a intervalos
 * regulares y lejos de cruces, rotondas, edificios, farolas y otros bancos. Seplan aparte del mundo
 * porque tanto el planificador de árboles como el de multitudes necesitan saber dónde están para
 * no solaparlos.
 */

import * as THREE from 'three';
import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { ROUNDABOUT_BLOCK, nearRoundabout } from './city-layout';

/** Distancia entre bancos consecutivos de la misma acera. */
export const BENCH_SPACING = 26;
/** Distancia del eje de la calle al centro del banco (la acera va de la calzada al pie de edificio). */
const BENCH_OFFSET_RATIO = 1.2;
/** Radio que ocupa un banco para no plantar un árbol encima ni solaparlos entre sí. */
export const BENCH_CLEARANCE = 0.95;
/** Máximo de bancos para no cargar el escenario; se reparten por todo el trazado. */
const BENCH_LIMIT = 22;
/** Distancia mínima entre dos bancos. */
const BENCH_MIN_GAP = 3;

export interface BenchSpot {
  x: number;
  z: number;
  /** Hacia dónde mira el banco: 0 = +z, π = −z, ±π/2 = ±x (siempre hacia la calzada). */
  yaw: number;
  /** Material de los soportes. */
  support: 'stone' | 'metal';
}

export interface BenchMaterials {
  wood: THREE.Material;
  stone: THREE.Material;
  metal: THREE.Material;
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

/**
 * Planifica los bancos de todo el mapa: dos aceras de cada calle, a intervalos regulares, con el
 * soporte alternando entre piedra y metal. La posición es determinista (misma ciudad siempre).
 */
export function planBenchSpots(
  blocked: ReadonlyArray<{ x: number; z: number; width: number; depth: number }>,
): BenchSpot[] {
  const spots: BenchSpot[] = [];
  for (const route of MADRID_STREETS) {
    for (let segment = 1; segment < route.points.length; segment += 1) {
      const a = streetJunction(route.points[segment - 1]);
      const b = streetJunction(route.points[segment]);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < BENCH_SPACING + 6) continue;
      const nx = -dz / length;
      const nz = dx / length;
      const offset = route.width / 2 + BENCH_OFFSET_RATIO;
      for (let along = 9; along < length - 8; along += BENCH_SPACING) {
        const t = along / length;
        for (const side of [-1, 1] as const) {
          // El banco mira hacia la calzada (la calzada está en −side·normal respecto del banco).
          const towardRoadX = -side * nx;
          const towardRoadZ = -side * nz;
          const x = a.x + dx * t + side * nx * offset;
          const z = a.z + dz * t + side * nz * offset;
          if (isMadridRoad(x, z, 0.6)) continue;
          if (nearRoundabout(x, z, ROUNDABOUT_BLOCK + 1)) continue;
          if (blocked.some((rect) => insideRect(x, z, BENCH_CLEARANCE, rect))) continue;
          if (spots.some((other) => Math.hypot(other.x - x, other.z - z) < BENCH_MIN_GAP)) continue;
          spots.push({
            x,
            z,
            yaw: Math.atan2(towardRoadX, towardRoadZ),
            support: spots.length % 2 === 0 ? 'stone' : 'metal',
          });
          if (spots.length >= BENCH_LIMIT) return spots;
        }
      }
    }
  }
  return spots;
}

/**
 * Cuadrados que ocupa cada banco, para que el planificador de árboles los evite. Se devuelven como
 * rectángulos (el mismo formato que usa `tree-plan` para fachadas y mobiliario sólido).
 */
export function benchFootprints(
  spots: ReadonlyArray<BenchSpot>,
): Array<{ x: number; z: number; width: number; depth: number }> {
  return spots.map((spot) => ({
    x: spot.x,
    z: spot.z,
    width: BENCH_CLEARANCE * 2,
    depth: BENCH_CLEARANCE * 2,
  }));
}

// Dimensiones del banco (en su sistema local: largo en X, profundidad en Z, mirando a +Z).
const PLANKS_PER_BENCH = 3;
const PLANK_WIDTH = 0.5;
const PLANK_THICKNESS = 0.05;
const PLANK_DEPTH = 0.5;
const PLANK_OFFSETS = [-0.52, 0, 0.52];
const SEAT_Y = 0.475;
const SUPPORT_DEPTH = 0.5;
const SUPPORT_HEIGHT = 0.45;
const SUPPORT_Y = SUPPORT_HEIGHT / 2;
const SUPPORT_X = 0.62;

/**
 * Construye los bancos como mallas instanciadas: una por tablón (madera), una por soporte de
 * piedra y otra por soporte de metal. Así los cientos de bancos comparten geometría y material.
 */
export function buildBenches(
  root: THREE.Group,
  materials: BenchMaterials,
  spots: ReadonlyArray<BenchSpot>,
): void {
  if (!spots.length) return;
  const stoneCount = spots.filter((spot) => spot.support === 'stone').length;
  const metalCount = spots.length - stoneCount;

  const planks = new THREE.InstancedMesh(
    new THREE.BoxGeometry(PLANK_WIDTH, PLANK_THICKNESS, PLANK_DEPTH),
    materials.wood,
    spots.length * PLANKS_PER_BENCH,
  );
  const stoneSupports = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.16, SUPPORT_HEIGHT, SUPPORT_DEPTH),
    materials.stone,
    stoneCount * 2,
  );
  const metalSupports = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.09, SUPPORT_HEIGHT, SUPPORT_DEPTH),
    materials.metal,
    metalCount * 2,
  );

  const dummy = new THREE.Object3D();
  let plankIndex = 0;
  let stoneIndex = 0;
  let metalIndex = 0;
  for (const spot of spots) {
    dummy.position.set(spot.x, 0, spot.z);
    dummy.rotation.set(0, spot.yaw, 0);
    for (const offset of PLANK_OFFSETS) {
      dummy.position.set(spot.x, SEAT_Y, spot.z);
      dummy.scale.set(1, 1, 1);
      // El tablón queda desplazado en X respecto del banco; se aplica tras la rotación.
      dummy.updateMatrix();
      const matrix = dummy.matrix.clone();
      matrix.multiply(new THREE.Matrix4().makeTranslation(offset, 0, 0));
      planks.setMatrixAt(plankIndex, matrix);
      plankIndex += 1;
    }
    const support = spot.support === 'stone' ? stoneSupports : metalSupports;
    const index = spot.support === 'stone' ? stoneIndex : metalIndex;
    for (const sign of [-1, 1]) {
      dummy.position.set(spot.x, SUPPORT_Y, spot.z);
      dummy.rotation.set(0, spot.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      const matrix = dummy.matrix.clone();
      matrix.multiply(new THREE.Matrix4().makeTranslation(sign * SUPPORT_X, 0, 0));
      support.setMatrixAt(index * 2 + (sign < 0 ? 0 : 1), matrix);
    }
    if (spot.support === 'stone') stoneIndex += 1;
    else metalIndex += 1;
  }

  planks.instanceMatrix.needsUpdate = true;
  stoneSupports.instanceMatrix.needsUpdate = true;
  metalSupports.instanceMatrix.needsUpdate = true;
  planks.castShadow = true;
  planks.receiveShadow = true;
  stoneSupports.castShadow = true;
  stoneSupports.receiveShadow = true;
  metalSupports.castShadow = true;
  metalSupports.receiveShadow = true;
  root.add(planks, stoneSupports, metalSupports);
}
