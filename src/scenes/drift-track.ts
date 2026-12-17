import * as THREE from 'three';
import {
  makeConcreteTexture,
  makeStoneTexture,
  type TextureQuality,
} from '../core/procedural-textures';
import { isMadridRoad } from '../data/madrid-street-plan';

/**
 * Circuito de derrape: sale de la rotonda del noreste (72, -72) y vuelve a entrar
 * en la del sureste (72, 72) por el lado este de la ciudad. Es una extensión del
 * mapa: el terreno se amplía hacia el este y solo se puede circular por la calzada.
 */
export const DRIFT_TRACK_WIDTH = 12;
const HALF_WIDTH = DRIFT_TRACK_WIDTH / 2;
/** Punto de entrada/salida en el lado este de cada rotonda (radio exterior 7.6 m). */
export const DRIFT_TRACK_START = { x: 79.6, z: -72 };
export const DRIFT_TRACK_END = { x: 79.6, z: 72 };
/** Yaw del juego para avanzar hacia +X (forward = (-sin yaw, -cos yaw)). */
export const DRIFT_TRACK_START_YAW = -Math.PI / 2;

/** Puntos de control del trazado, de la rotonda NE a la rotonda SE. */
export const DRIFT_TRACK_CONTROL: ReadonlyArray<readonly [number, number]> = [
  [79.6, -72],
  [92, -72],
  [101, -66],
  [105, -56],
  [101, -46],
  [108, -38],
  [122, -40],
  [130, -30],
  [126, -18],
  [133, -6],
  [127, 8],
  [138, 20],
  [130, 34],
  [118, 38],
  [112, 50],
  [102, 56],
  [96, 68],
  [88, 72],
  [79.6, 72],
];

export class DriftTrack {
  readonly curve: THREE.CatmullRomCurve3;
  /** Línea central muestreada a ~0,75 m; el colisionador la usa como polilínea. */
  readonly centerline: THREE.Vector3[];

  constructor() {
    this.curve = new THREE.CatmullRomCurve3(
      DRIFT_TRACK_CONTROL.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false,
      'centripetal',
    );
    this.centerline = this.curve.getSpacedPoints(Math.ceil(this.curve.getLength() / 0.75));
  }

  /** Indica si un círculo de radio `radius` cabe dentro de la calzada. */
  contains(x: number, z: number, radius = 0.5): boolean {
    const limit = HALF_WIDTH - radius;
    if (limit <= 0) return false;
    const points = this.centerline;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      const t =
        lengthSquared > 0
          ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSquared, 0, 1)
          : 0;
      const px = a.x + dx * t - x;
      const pz = a.z + dz * t - z;
      if (px * px + pz * pz <= limit * limit) return true;
    }
    return false;
  }
}

/** Geometría visual: asfalto, líneas de borde, línea central discontinua y barreras. */
export function buildDriftTrack(track: DriftTrack, quality: TextureQuality = 'high'): THREE.Group {
  const group = new THREE.Group();
  const points = track.centerline;
  const asphalt = new THREE.MeshStandardMaterial({
    color: 0xd0d2d6,
    map: makeConcreteTexture(quality, 'dark', 1, 1),
    roughness: 0.92,
  });
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2eee2, roughness: 0.7 });
  const concrete = new THREE.MeshStandardMaterial({
    color: 0xdedad0,
    map: makeConcreteTexture('low', 'light', 1, 1),
    roughness: 0.88,
  });

  const tangents: THREE.Vector2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    tangents.push(new THREE.Vector2(after.x - before.x, after.z - before.z).normalize());
  }

  const ribbon = (offset: number, halfWidth: number, y: number, material: THREE.Material): void => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const uSpan = (halfWidth * 2) / 4;
    let distance = 0;
    points.forEach((point, index) => {
      if (index > 0) distance += point.distanceTo(points[index - 1]);
      const t = tangents[index];
      const nx = -t.y;
      const nz = t.x;
      const cx = point.x + nx * offset;
      const cz = point.z + nz * offset;
      positions.push(cx - nx * halfWidth, y, cz - nz * halfWidth);
      positions.push(cx + nx * halfWidth, y, cz + nz * halfWidth);
      uvs.push(0, distance / 4, uSpan, distance / 4);
      if (index < points.length - 1) {
        const base = index * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  ribbon(0, HALF_WIDTH, 0.03, asphalt);
  ribbon(-(HALF_WIDTH - 0.35), 0.16, 0.045, paint);
  ribbon(HALF_WIDTH - 0.35, 0.16, 0.045, paint);

  // Línea central discontinua: una marca cada 4 muestras (~3 m) de 2 m de largo.
  const dashes: THREE.Mesh[] = [];
  const dashGeometry = new THREE.BoxGeometry(0.2, 0.02, 2);
  points.forEach((point, index) => {
    if (index % 4 !== 0 || index >= points.length - 1) return;
    const t = tangents[index];
    const dash = new THREE.Mesh(dashGeometry, paint);
    dash.position.set(point.x, 0.05, point.z);
    dash.rotation.y = Math.atan2(t.x, t.y);
    dashes.push(dash);
  });
  dashes.forEach((dash) => group.add(dash));

  // Barreras de hormigón en ambos bordes, cada 1,2 m.
  const barrierGeometry = new THREE.BoxGeometry(0.35, 0.7, 1.1);
  const barrierSpots: Array<{ x: number; z: number; yaw: number }> = [];
  points.forEach((point, index) => {
    if (index % 2 !== 0) return;
    const t = tangents[index];
    const nx = -t.y;
    const nz = t.x;
    const yaw = Math.atan2(t.x, t.y);
    for (const side of [-1, 1]) {
      barrierSpots.push({
        x: point.x + nx * side * (HALF_WIDTH + 0.2),
        z: point.z + nz * side * (HALF_WIDTH + 0.2),
        yaw,
      });
    }
  });
  const barriers = new THREE.InstancedMesh(barrierGeometry, concrete, barrierSpots.length);
  const dummy = new THREE.Object3D();
  barrierSpots.forEach((spot, index) => {
    dummy.position.set(spot.x, 0.35, spot.z);
    dummy.rotation.set(0, spot.yaw, 0);
    dummy.updateMatrix();
    barriers.setMatrixAt(index, dummy.matrix);
  });
  barriers.castShadow = true;
  barriers.receiveShadow = true;
  group.add(barriers);

  return group;
}

/**
 * Valla baja en el borde este de la ciudad (x = CITY_EAST_EDGE), con huecos en las
 * dos entradas del circuito, para que el límite se vea.
 */
export function buildEastFence(edgeX: number): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: 0xbcb8ae,
    map: makeStoneTexture('granite', 2, 1),
    roughness: 0.85,
  });
  // Bolardos de borde, no una muralla de bloques contiguos que invadía visualmente el barrio.
  const geometry = new THREE.CylinderGeometry(0.12, 0.16, 0.48, 8);
  const gaps = [DRIFT_TRACK_START.z, DRIFT_TRACK_END.z];
  for (let z = -110; z <= 110; z += 4) {
    if (gaps.some((gap) => Math.abs(gap - z) < HALF_WIDTH + 1)) continue;
    if (isMadridRoad(edgeX, z, 0.8)) continue;
    const post = new THREE.Mesh(geometry, material);
    post.position.set(edgeX, 0.24, z);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);
  }
  return group;
}
