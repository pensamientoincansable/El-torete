/**
 * Bancos de barrio: dónde van y cómo se fabrican con los materiales urbanos.
 *
 * ## Estilo
 * Banco clásico madrileño de los ochenta: asiento de **tres listones largos de madera**
 * (orientados a lo largo del banco, con pequeñas juntas entre sí), **respaldo inclinado de dos
 * listones** y **dos patas/bastidores de piedra o metal** en los extremos apoyados directamente
 * sobre la acera.
 *
 * ## Colocación
 * Van en la **acera**, a una distancia fija del eje de la calle, a intervalos regulares y lejos de
 * cruces semaforizados, rotondas, edificios, farolas y otros bancos. Se planifican aparte porque
 * tanto el planificador de árboles como el de multitudes necesitan saber dónde están.
 */

import * as THREE from 'three';
import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { ROUNDABOUT_BLOCK, SIGNAL_INTERSECTIONS, nearRoundabout } from './city-layout';

/** Distancia entre bancos consecutivos de la misma acera. */
export const BENCH_SPACING = 26;
/** Distancia del borde de la calzada al centro del banco. */
const BENCH_OFFSET_RATIO = 1.45;
/** Radio que ocupa un banco para no plantar un árbol encima ni solaparlos entre sí. */
export const BENCH_CLEARANCE = 1.05;
/** Máximo de bancos para no cargar el escenario; se reparten por todo el trazado. */
const BENCH_LIMIT = 22;
/** Distancia mínima entre dos bancos. */
const BENCH_MIN_GAP = 4.5;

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
          if (isMadridRoad(x, z, 0.7)) continue;
          if (nearRoundabout(x, z, ROUNDABOUT_BLOCK + 1.4)) continue;
          if (SIGNAL_INTERSECTIONS.some((s) => Math.hypot(s.x - x, s.z - z) < 9.5)) continue;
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

// Dimensiones del banco (sistema local: largo en X, profundidad en Z, mirando a +Z).
const SIDEWALK_Y = 0.085;
const SLAT_LENGTH = 1.66;
const SLAT_THICKNESS = 0.045;
const SEAT_SLAT_DEPTH = 0.13;
const SEAT_Z_OFFSETS = [-0.145, 0, 0.145] as const;
const SEAT_Y = SIDEWALK_Y + 0.39;
const BACK_TILT = -0.18;
const BACK_SLATS: ReadonlyArray<{ y: number; z: number }> = [
  { y: SEAT_Y + 0.21, z: -0.235 },
  { y: SEAT_Y + 0.37, z: -0.265 },
];
const SUPPORT_HEIGHT = SEAT_Y - SIDEWALK_Y - SLAT_THICKNESS / 2 + 0.01;
const SUPPORT_Y = SIDEWALK_Y + SUPPORT_HEIGHT / 2;
const SUPPORT_DEPTH = 0.44;
const SUPPORT_X = 0.64;

/**
 * Construye los bancos como mallas instanciadas: listones continuos de asiento y respaldo en madera,
 * y patas/montantes en piedra o metal. Así todos los bancos comparten geometría y material.
 */
export function buildBenches(
  root: THREE.Group,
  materials: BenchMaterials,
  spots: ReadonlyArray<BenchSpot>,
): void {
  if (!spots.length) return;
  const stoneCount = spots.filter((spot) => spot.support === 'stone').length;
  const metalCount = spots.length - stoneCount;

  const slatsPerBench = SEAT_Z_OFFSETS.length + BACK_SLATS.length;
  const slats = new THREE.InstancedMesh(
    new THREE.BoxGeometry(SLAT_LENGTH, SLAT_THICKNESS, SEAT_SLAT_DEPTH),
    materials.wood,
    spots.length * slatsPerBench,
  );
  const stoneLegs =
    stoneCount > 0
      ? new THREE.InstancedMesh(
          new THREE.BoxGeometry(0.14, SUPPORT_HEIGHT, SUPPORT_DEPTH),
          materials.stone,
          stoneCount * 2,
        )
      : null;
  const metalLegs =
    metalCount > 0
      ? new THREE.InstancedMesh(
          new THREE.BoxGeometry(0.075, SUPPORT_HEIGHT, SUPPORT_DEPTH),
          materials.metal,
          metalCount * 2,
        )
      : null;
  const uprights = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.055, 0.46, 0.055),
    materials.metal,
    spots.length * 2,
  );

  const base = new THREE.Object3D();
  const local = new THREE.Object3D();
  const combined = new THREE.Matrix4();
  let slatIndex = 0;
  let stoneIndex = 0;
  let metalIndex = 0;
  let uprightIndex = 0;

  const place = (
    mesh: THREE.InstancedMesh,
    index: number,
    lx: number,
    ly: number,
    lz: number,
    rx = 0,
  ): void => {
    local.position.set(lx, ly, lz);
    local.rotation.set(rx, 0, 0);
    local.scale.set(1, 1, 1);
    local.updateMatrix();
    combined.multiplyMatrices(base.matrix, local.matrix);
    mesh.setMatrixAt(index, combined);
  };

  for (const spot of spots) {
    base.position.set(spot.x, 0, spot.z);
    base.rotation.set(0, spot.yaw, 0);
    base.scale.set(1, 1, 1);
    base.updateMatrix();

    for (const zOffset of SEAT_Z_OFFSETS) {
      place(slats, slatIndex, 0, SEAT_Y, zOffset);
      slatIndex += 1;
    }
    for (const back of BACK_SLATS) {
      // Listón girado casi vertical para formar el respaldo inclinado hacia atrás.
      place(slats, slatIndex, 0, back.y, back.z, Math.PI / 2 + BACK_TILT);
      slatIndex += 1;
    }
    const legMesh = spot.support === 'stone' ? stoneLegs : metalLegs;
    const legIndex = spot.support === 'stone' ? stoneIndex : metalIndex;
    for (const [offsetIndex, sign] of ([-1, 1] as const).entries()) {
      if (legMesh) place(legMesh, legIndex * 2 + offsetIndex, sign * SUPPORT_X, SUPPORT_Y, 0);
      place(uprights, uprightIndex, sign * SUPPORT_X, SEAT_Y + 0.19, -0.268, BACK_TILT);
      uprightIndex += 1;
    }
    if (spot.support === 'stone') stoneIndex += 1;
    else metalIndex += 1;
  }

  for (const mesh of [slats, stoneLegs, metalLegs, uprights]) {
    if (!mesh) continue;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}
