/**
 * Bancos de barrio: dónde van y cómo se fabrican con los materiales urbanos.
 *
 * ## Estilo
 * Banco clásico madrileño de los ochenta: asiento de **tres listones largos de madera**,
 * **respaldo inclinado de dos listones** y **dos patas/bastidores de piedra o metal** apoyados
 * exactamente sobre la cota real del suelo (`sampleGroundHeight` o `PLAZA_Y`).
 *
 * ## Colocación
 * - **Parques y Plaza del Ayuntamiento**: rodeando cada fuente sobre las plazoletas adoquinadas,
 *   mirando hacia el agua.
 * - **Aceras**: en el **borde exterior (lado contrario a la carretera)**, a 2,34 m del borde de la
 *   calzada (la acera mide 2,64 m), alejados de los vehículos y de los cruces/rotondas.
 */

import * as THREE from 'three';
import { MADRID_STREETS, isMadridRoad, streetJunction } from '../data/madrid-street-plan';
import { ROUNDABOUT_BLOCK, SIGNAL_INTERSECTIONS, nearRoundabout } from './city-layout';
import { sampleGroundHeight, SIDEWALK_Y } from './ground-height';
import { parkBenchAnchors } from './park-layout';

/** Distancia entre bancos consecutivos de la misma acera. */
export const BENCH_SPACING = 28;
/** Distancia del borde de la calzada al centro del banco (borde contrario de la acera de 2,64 m). */
export const BENCH_OFFSET_FROM_ROAD = 2.34;
/** Margen mínimo desde cualquier calzada para que ningún banco quede pegado a la carretera. */
export const BENCH_MIN_ROAD_CLEARANCE = 1.9;
/** Radio de despeje que ocupa un banco frente a árboles, farolas y otros bancos. */
export const BENCH_CLEARANCE = 0.95;
/** Dimensiones físicas del banco para colisión y salto (metros). */
export const BENCH_LENGTH = 1.66;
export const BENCH_DEPTH = 0.56;
export const BENCH_SEAT_HEIGHT = 0.415;
export const BENCH_BACK_HEIGHT = 0.78;
/** Máximo de bancos (parques + Plaza del Ayuntamiento + aceras). */
const BENCH_LIMIT = 36;
/** Distancia mínima entre dos bancos de acera. */
const BENCH_MIN_GAP = 5.5;

export interface BenchSpot {
  x: number;
  z: number;
  /** Cota mundial del suelo bajo las patas del banco (metros). */
  y: number;
  /** Hacia dónde mira el banco (`+Z` local): 0 = +z, π = −z, ±π/2 = ±x. */
  yaw: number;
  /** Material de los soportes. */
  support: 'stone' | 'metal';
  /** Origen de colocación (útil para verificación y pruebas). */
  zone: 'park' | 'sidewalk';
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
 * Planifica los bancos de todo el mapa: primero los de las plazoletas de parques y la Plaza del
 * Ayuntamiento (mirando a sus fuentes), y después bancos en el borde exterior de las aceras
 * (lado contrario a la calzada), lejos de edificios, farolas, cruces, rotondas y plazas ocupadas.
 */
export function planBenchSpots(
  blocked: ReadonlyArray<{ x: number; z: number; width: number; depth: number }>,
  parkBlocked: ReadonlyArray<{ x: number; z: number; width: number; depth: number }> = [],
): BenchSpot[] {
  const spots: BenchSpot[] = [];

  // 1. Bancos en los parques y en la Plaza del Ayuntamiento.
  for (const anchor of parkBenchAnchors()) {
    if (isMadridRoad(anchor.x, anchor.z, BENCH_MIN_ROAD_CLEARANCE)) continue;
    if (parkBlocked.some((rect) => insideRect(anchor.x, anchor.z, 0.72, rect))) continue;
    spots.push({
      x: anchor.x,
      z: anchor.z,
      y: anchor.y,
      yaw: anchor.yaw,
      support: spots.length % 2 === 0 ? 'stone' : 'metal',
      zone: 'park',
    });
    if (spots.length >= BENCH_LIMIT) return spots;
  }

  // 2. Bancos de acera pegados al borde contrario a la carretera (alejados del tráfico).
  for (const route of MADRID_STREETS) {
    for (let segment = 1; segment < route.points.length; segment += 1) {
      const a = streetJunction(route.points[segment - 1]);
      const b = streetJunction(route.points[segment]);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < BENCH_SPACING + 4) continue;
      const nx = -dz / length;
      const nz = dx / length;
      const offset = route.width / 2 + BENCH_OFFSET_FROM_ROAD;
      for (let along = 10; along < length - 9; along += BENCH_SPACING) {
        const t = along / length;
        for (const side of [-1, 1] as const) {
          // El banco mira hacia la calzada (−side·normal), con el respaldo hacia el borde exterior.
          const towardRoadX = -side * nx;
          const towardRoadZ = -side * nz;
          const x = a.x + dx * t + side * nx * offset;
          const z = a.z + dz * t + side * nz * offset;
          if (isMadridRoad(x, z, BENCH_MIN_ROAD_CLEARANCE)) continue;
          if (nearRoundabout(x, z, ROUNDABOUT_BLOCK + 1.9)) continue;
          if (SIGNAL_INTERSECTIONS.some((s) => Math.hypot(s.x - x, s.z - z) < 10.0)) continue;
          if (blocked.some((rect) => insideRect(x, z, BENCH_CLEARANCE, rect))) continue;
          if (spots.some((other) => Math.hypot(other.x - x, other.z - z) < BENCH_MIN_GAP)) continue;
          const groundY = sampleGroundHeight(x, z);
          spots.push({
            x,
            z,
            y: groundY > 0 ? groundY : SIDEWALK_Y,
            yaw: Math.atan2(towardRoadX, towardRoadZ),
            support: spots.length % 2 === 0 ? 'stone' : 'metal',
            zone: 'sidewalk',
          });
          if (spots.length >= BENCH_LIMIT) return spots;
        }
      }
    }
  }
  return spots;
}

/**
 * Rectángulos que ocupa cada banco para evitar que los árboles o peatones aparezcan encima.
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

// Dimensiones locales del banco relativas a `y = 0` (suelo bajo las patas; frente en `+Z`).
const SLAT_LENGTH = BENCH_LENGTH;
const SLAT_THICKNESS = 0.045;
const SEAT_SLAT_DEPTH = 0.13;
const SEAT_Z_OFFSETS = [-0.145, 0, 0.145] as const;
const SEAT_LOCAL_Y = 0.39;
const BACK_TILT = -0.18;
const BACK_SLATS: ReadonlyArray<{ y: number; z: number }> = [
  { y: SEAT_LOCAL_Y + 0.21, z: -0.235 },
  { y: SEAT_LOCAL_Y + 0.37, z: -0.265 },
];
const SUPPORT_HEIGHT = SEAT_LOCAL_Y - SLAT_THICKNESS / 2 + 0.01;
const SUPPORT_LOCAL_Y = SUPPORT_HEIGHT / 2;
const SUPPORT_DEPTH = 0.44;
const SUPPORT_X = 0.64;

/**
 * Construye los bancos como mallas instanciadas: listones de asiento y respaldo en madera y
 * patas/montantes en piedra o metal. Cada banco apoya exactamente sobre `spot.y`.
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
    base.position.set(spot.x, spot.y, spot.z);
    base.rotation.set(0, spot.yaw, 0);
    base.scale.set(1, 1, 1);
    base.updateMatrix();

    for (const zOffset of SEAT_Z_OFFSETS) {
      place(slats, slatIndex, 0, SEAT_LOCAL_Y, zOffset);
      slatIndex += 1;
    }
    for (const back of BACK_SLATS) {
      place(slats, slatIndex, 0, back.y, back.z, Math.PI / 2 + BACK_TILT);
      slatIndex += 1;
    }
    const legMesh = spot.support === 'stone' ? stoneLegs : metalLegs;
    const legIndex = spot.support === 'stone' ? stoneIndex : metalIndex;
    for (const [offsetIndex, sign] of ([-1, 1] as const).entries()) {
      if (legMesh) place(legMesh, legIndex * 2 + offsetIndex, sign * SUPPORT_X, SUPPORT_LOCAL_Y, 0);
      place(uprights, uprightIndex, sign * SUPPORT_X, SEAT_LOCAL_Y + 0.19, -0.268, BACK_TILT);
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
