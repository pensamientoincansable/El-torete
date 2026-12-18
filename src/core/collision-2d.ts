/**
 * Primitivas ligeras de colisión 2D (plano XZ, sin dependencias de Three.js) compartidas entre
 * tráfico, vehículos del jugador, policía, peatones, bancos y fuentes.
 *
 * Convención de orientación:
 *  - Los vehículos tienen el frente en `-Z` local: `forward = (-sin yaw, -cos yaw)`.
 *  - Los bancos y personajes tienen el frente en `+Z` local: `forward = (sin yaw, cos yaw)`.
 * Todas las funciones reciben el vector unitario frontal `(fx, fz)` explícito junto a `length`
 * (eje longitudinal, paralelo a `forward`) y `width` (eje lateral, perpendicular a `forward`).
 */

export interface OrientedBox2D {
  x: number;
  z: number;
  fx: number;
  fz: number;
  length: number;
  width: number;
}

export interface PushVector2D {
  x: number;
  z: number;
}

/** Vector frontal unitario para un vehículo (`-Z` local). */
export function vehicleForward(yaw: number): { fx: number; fz: number } {
  return { fx: -Math.sin(yaw), fz: -Math.cos(yaw) };
}

/**
 * Separación exacta (SAT 2D) entre dos cajas orientadas. Devuelve `> 0` si están separadas y
 * `<= 0` si se solapan (valor negativo = profundidad de penetración).
 */
export function obbGap(
  ax: number,
  az: number,
  afx: number,
  afz: number,
  aLen: number,
  aWid: number,
  bx: number,
  bz: number,
  bfx: number,
  bfz: number,
  bLen: number,
  bWid: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const ahL = aLen * 0.5;
  const ahW = aWid * 0.5;
  const bhL = bLen * 0.5;
  const bhW = bWid * 0.5;
  const arx = -afz;
  const arz = afx;
  const brx = -bfz;
  const brz = bfx;

  let maxGap = -Infinity;
  // 4 ejes separadores: frente y lateral de A, frente y lateral de B.
  for (let axis = 0; axis < 4; axis += 1) {
    const ux = axis === 0 ? afx : axis === 1 ? arx : axis === 2 ? bfx : brx;
    const uz = axis === 0 ? afz : axis === 1 ? arz : axis === 2 ? bfz : brz;
    const proj = Math.abs(dx * ux + dz * uz);
    const rA = Math.abs(afx * ux + afz * uz) * ahL + Math.abs(arx * ux + arz * uz) * ahW;
    const rB = Math.abs(bfx * ux + bfz * uz) * bhL + Math.abs(brx * ux + brz * uz) * bhW;
    const gap = proj - (rA + rB);
    if (gap > maxGap) maxGap = gap;
  }
  return maxGap;
}

/** Separación exacta entre una caja orientada y un rectángulo alineado con los ejes X/Z. */
export function obbAabbGap(
  bx: number,
  bz: number,
  bfx: number,
  bfz: number,
  bLen: number,
  bWid: number,
  rx: number,
  rz: number,
  rWidth: number,
  rDepth: number,
): number {
  return obbGap(bx, bz, bfx, bfz, bLen, bWid, rx, rz, 0, 1, rDepth, rWidth);
}

/**
 * Distancia exacta con signo entre un círculo `(cx, cz, radius)` y una caja orientada.
 * Devuelve `> 0` si están separados y `<= 0` si se solapan.
 */
export function circleObbGap(
  cx: number,
  cz: number,
  radius: number,
  bx: number,
  bz: number,
  bfx: number,
  bfz: number,
  bLen: number,
  bWid: number,
): number {
  const dx = cx - bx;
  const dz = cz - bz;
  const rx = -bfz;
  const rz = bfx;
  const localF = dx * bfx + dz * bfz;
  const localR = dx * rx + dz * rz;
  const hL = bLen * 0.5;
  const hW = bWid * 0.5;
  const clampF = Math.max(-hL, Math.min(localF, hL));
  const clampR = Math.max(-hW, Math.min(localR, hW));
  const diffF = localF - clampF;
  const diffR = localR - clampR;
  const distSq = diffF * diffF + diffR * diffR;
  if (distSq > 0) return Math.sqrt(distSq) - radius;
  // El centro del círculo está dentro de la caja: devuelve la profundidad negativa más corta.
  const penF = hL - Math.abs(localF);
  const penR = hW - Math.abs(localR);
  return -Math.min(penF, penR) - radius;
}

/**
 * Vector de empuje mínimo para expulsar un círculo que está penetrando una caja orientada.
 * Devuelve `null` si ya están separados.
 */
export function circleObbPush(
  cx: number,
  cz: number,
  radius: number,
  bx: number,
  bz: number,
  bfx: number,
  bfz: number,
  bLen: number,
  bWid: number,
  extra = 0.02,
): PushVector2D | null {
  const dx = cx - bx;
  const dz = cz - bz;
  const rx = -bfz;
  const rz = bfx;
  const localF = dx * bfx + dz * bfz;
  const localR = dx * rx + dz * rz;
  const hL = bLen * 0.5;
  const hW = bWid * 0.5;
  const clampF = Math.max(-hL, Math.min(localF, hL));
  const clampR = Math.max(-hW, Math.min(localR, hW));
  const diffF = localF - clampF;
  const diffR = localR - clampR;
  const distSq = diffF * diffF + diffR * diffR;
  const target = radius + extra;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    if (dist >= radius) return null;
    const push = (target - dist) / dist;
    const pf = diffF * push;
    const pr = diffR * push;
    return { x: bfx * pf + rx * pr, z: bfz * pf + rz * pr };
  }
  const penF = hL - Math.abs(localF);
  const penR = hW - Math.abs(localR);
  // Cuando el centro está dentro, preferimos sacar por el lateral si está igual de cerca.
  if (penR <= penF + 0.05) {
    const sign = localR >= 0 ? 1 : -1;
    const amount = sign * (penR + target);
    return { x: rx * amount, z: rz * amount };
  }
  const sign = localF >= 0 ? 1 : -1;
  const amount = sign * (penF + target);
  return { x: bfx * amount, z: bfz * amount };
}

/**
 * Coordenada longitudinal local de un punto respecto al frente `-Z` de un vehículo:
 * `-length/2` es el parachoques delantero y `+length/2` es el trasero.
 */
export function vehicleLocalZ(px: number, pz: number, vx: number, vz: number, yaw: number): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  // El frente es `-Z`, así que `localZ = -(p - v) · forward`.
  return -((px - vx) * fx + (pz - vz) * fz);
}
