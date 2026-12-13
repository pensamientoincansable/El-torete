import * as THREE from 'three';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';

export interface StreetSurfaceOptions {
  asphalt: THREE.Material;
  sidewalk: THREE.Material;
  curb: THREE.Material;
}

function strip(
  a: THREE.Vector2,
  b: THREE.Vector2,
  halfWidth: number,
  material: THREE.Material,
  y: number,
  parent: THREE.Group,
): void {
  const direction = new THREE.Vector2().subVectors(b, a).normalize();
  if (direction.lengthSq() === 0) return;
  const normal = new THREE.Vector2(-direction.y, direction.x).multiplyScalar(halfWidth);
  const points = [
    new THREE.Vector2(a.x + normal.x, a.y + normal.y),
    new THREE.Vector2(b.x + normal.x, b.y + normal.y),
    new THREE.Vector2(b.x - normal.x, b.y - normal.y),
    new THREE.Vector2(a.x - normal.x, a.y - normal.y),
  ];
  const shape = new THREE.Shape(points.map((point) => new THREE.Vector2(point.x, point.y)));
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.receiveShadow = true;
  mesh.userData.streetSurface = true;
  parent.add(mesh);
}

/**
 * Geometría desde la polilínea de cada calle: calzada, bordillos y aceras en ambas márgenes.
 * Cada tramo tiene coordenadas propias (no ejes globales), así que admite diagonales y quiebros.
 */
export function buildHistoricStreetSurfaces(options: StreetSurfaceOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'madrid-1985-street-surfaces';
  for (const route of MADRID_STREETS) {
    const points = route.points.map((id) => {
      const junction = streetJunction(id);
      return new THREE.Vector2(junction.x, junction.z);
    });
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const direction = new THREE.Vector2().subVectors(end, start).normalize();
      const normal = new THREE.Vector2(-direction.y, direction.x);
      const roadHalf = route.width / 2;
      strip(start, end, roadHalf, options.asphalt, 0.034, root);
      for (const side of [-1, 1]) {
        const curbCenter = roadHalf + 0.08;
        const walkCenter = roadHalf + 0.08 + 0.16 + 1.2;
        const curbA = start.clone().addScaledVector(normal, side * curbCenter);
        const curbB = end.clone().addScaledVector(normal, side * curbCenter);
        const walkA = start.clone().addScaledVector(normal, side * walkCenter);
        const walkB = end.clone().addScaledVector(normal, side * walkCenter);
        strip(curbA, curbB, 0.08, options.curb, 0.072, root);
        strip(walkA, walkB, 1.2, options.sidewalk, 0.09, root);
      }
    }
  }
  return root;
}
