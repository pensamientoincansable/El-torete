import * as THREE from 'three';
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { ROUNDABOUTS } from './city-layout';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';

export interface StreetSurfaceOptions {
  asphalt: THREE.Material;
  sidewalk: THREE.Material;
  curb: THREE.Material;
}

function polylineStrip(points: THREE.Vector2[], halfWidth: number): Polygon {
  if (points.length < 2) return [];
  const offsets: THREE.Vector2[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const previous = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const incoming = new THREE.Vector2().subVectors(points[i], previous).normalize();
    const outgoing = new THREE.Vector2().subVectors(next, points[i]).normalize();
    const n1 = new THREE.Vector2(-incoming.y, incoming.x);
    const n2 = new THREE.Vector2(-outgoing.y, outgoing.x);
    const miter = i === 0 ? n2 : i === points.length - 1 ? n1 : n1.add(n2).normalize();
    const denom = Math.max(0.5, Math.abs(miter.dot(i === points.length - 1 ? n1 : n2)));
    offsets.push(miter.multiplyScalar(Math.min(halfWidth / denom, halfWidth * 2)));
  }
  const left = points.map((p, i) => p.clone().add(offsets[i]));
  const right = points.map((p, i) => p.clone().sub(offsets[i]));
  const ring = [...left, ...right.reverse()].map((p) => [p.x, p.y] as [number, number]);
  ring.push([...ring[0]] as [number, number]);
  return [ring];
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
  // ShapeGeometry lives in XY; the -90° rotation maps local Y to -Z, so invert Z here.
  const shape = new THREE.Shape(points.map((point) => new THREE.Vector2(point.x, -point.y)));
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
  const sidewalkPolygons: Polygon[] = [];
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
        const curbA = start.clone().addScaledVector(normal, side * curbCenter);
        const curbB = end.clone().addScaledVector(normal, side * curbCenter);
        strip(curbA, curbB, 0.08, options.curb, 0.072, root);
      }
    }
    // Una sola banda continua por margen y ruta: las antiguas losas por segmento se
    // superponían en cada quiebro, generando cuñas duplicadas y parpadeo en las esquinas.
    for (const side of [-1, 1]) {
      const centerline = points.map((point, i) => {
        const previous = points[Math.max(0, i - 1)];
        const next = points[Math.min(points.length - 1, i + 1)];
        const direction = new THREE.Vector2().subVectors(next, previous).normalize();
        const normal = new THREE.Vector2(-direction.y, direction.x);
        return point.clone().addScaledVector(normal, side * (route.width / 2 + 1.44));
      });
      sidewalkPolygons.push(polylineStrip(centerline, 1.2));
    }
  }
  // Unión booleana de todas las bandas: los cruces producen una única superficie con huecos
  // recortados, no varias losas coplanares superpuestas.
  if (sidewalkPolygons.length) {
    const [firstPolygon, ...remainingPolygons] = sidewalkPolygons;
    const unioned = polygonClipping.union(firstPolygon, ...remainingPolygons);
    // Las aceras de cada vial no deben cubrir el anillo ni su bordillo. Se recorta un disco
    // completo alrededor de cada glorieta antes de triangular las superficies.
    const roundaboutMasks: Polygon[] = ROUNDABOUTS.map((roundabout) => {
      const ring: Array<[number, number]> = [];
      for (let i = 0; i < 48; i += 1) {
        const angle = (i / 48) * Math.PI * 2;
        ring.push([roundabout.x + Math.cos(angle) * 8.45, roundabout.z + Math.sin(angle) * 8.45]);
      }
      ring.push([...ring[0]] as [number, number]);
      return [ring];
    });
    const merged = polygonClipping.difference(unioned, ...roundaboutMasks);
    for (const polygon of merged) {
      const outer = polygon[0];
      const shape = new THREE.Shape(outer.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z)));
      for (const hole of polygon.slice(1)) {
        const path = new THREE.Path(hole.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z)));
        shape.holes.push(path);
      }
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), options.sidewalk);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.09;
      mesh.receiveShadow = true;
      mesh.userData.streetSurface = true;
      root.add(mesh);
    }
  }
  return root;
}
