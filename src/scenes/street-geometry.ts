import * as THREE from 'three';
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { RING, ROUNDABOUTS } from './city-layout';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';

export interface StreetSurfaceOptions {
  asphalt: THREE.Material;
  /**
   * Material de la acera. Puede ser un material fijo (todas las aceras iguales) o una función
   * que elija el material por posición: así las aceras de zona céntrica llevan baldosas y las
   * de edificio llevan hormigón liso, con un solo trazado de calles.
   */
  sidewalk: THREE.Material | ((x: number, z: number) => THREE.Material);
  curb: THREE.Material;
}

// Cápsulas como en isMadridRoad: los extremos redondos cierran los quiebros.
function network(extra: number): Polygon[] {
  const pieces: Polygon[] = [];
  for (const route of MADRID_STREETS) {
    const radius = route.width / 2 + extra;
    for (let i = 1; i < route.points.length; i++) {
      const a = streetJunction(route.points[i - 1]),
        b = streetJunction(route.points[i]);
      const yaw = Math.atan2(b.z - a.z, b.x - a.x);
      const ring: [number, number][] = [];
      for (const center of [b, a]) {
        for (let j = 0; j <= 24; j++) {
          const theta = yaw + ((center === b ? -1 : 1) * Math.PI) / 2 + (j * Math.PI) / 24;
          ring.push([center.x + radius * Math.cos(theta), center.z + radius * Math.sin(theta)]);
        }
      }
      pieces.push([
        ring.map(([x, z]) => [Math.round(x * 10000) / 10000, Math.round(z * 10000) / 10000]),
      ]);
    }
  }
  return polygonClipping.union(pieces[0], ...pieces.slice(1));
}

export function buildHistoricStreetSurfaces(options: StreetSurfaceOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = 'madrid-1985-street-surfaces';
  const disks = (radius: number): Polygon[] =>
    ROUNDABOUTS.map(({ x, z }) => [
      Array.from({ length: 72 }, (_, i): [number, number] => {
        const angle = (i * Math.PI) / 36;
        return [x + radius * Math.cos(angle), z + radius * Math.sin(angle)];
      }),
    ]);
  const roads = network(0),
    edges = network(0.16);
  const masks = disks(RING.outer + 0.12);
  draw(polygonClipping.difference(roads, ...disks(RING.inner)), options.asphalt, 0.034);
  draw(polygonClipping.difference(edges, roads, ...masks), options.curb, 0.072);
  draw(polygonClipping.difference(network(2.64), edges, ...masks), options.sidewalk, 0.09);
  function draw(
    merged: Polygon[],
    material: THREE.Material | ((x: number, z: number) => THREE.Material),
    height: number,
  ) {
    for (const polygon of merged) {
      const outer = polygon[0];
      const shape = new THREE.Shape(outer.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z)));
      for (const hole of polygon.slice(1)) {
        const path = new THREE.Path(hole.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z)));
        shape.holes.push(path);
      }
      // La acera céntrica lleva baldosas y la de edificio hormigón liso: se elige por el centro
      // de cada polígono, no por el material único de toda la calle.
      const centroid = ringCentroid(outer);
      const resolved =
        typeof material === 'function' ? material(centroid.x, centroid.z) : material;
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), resolved);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = height;
      mesh.receiveShadow = true;
      mesh.userData.streetSurface = true;
      root.add(mesh);
    }
  }
  return root;
}

/** Centroide aproximado de un anillo (lista de [x, z]), para elegir el material por zona. */
function ringCentroid(ring: ReadonlyArray<readonly [number, number]>): { x: number; z: number } {
  let x = 0;
  let z = 0;
  const count = ring.length;
  for (const [px, pz] of ring) {
    x += px;
    z += pz;
  }
  return count ? { x: x / count, z: z / count } : { x: 0, z: 0 };
}
