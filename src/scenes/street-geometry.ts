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
  const asphaltPolys = polygonClipping.difference(roads, ...disks(RING.inner));
  const curbPolys = polygonClipping.difference(edges, roads, ...masks);
  const sidewalkPolys = polygonClipping.difference(network(2.64), edges, ...masks);
  draw(asphaltPolys, options.asphalt, 0.034);
  draw(curbPolys, options.curb, 0.072);
  draw(sidewalkPolys, options.sidewalk, 0.09);

  // Faldones verticales perimetrales hasta por debajo del terreno (`GROUND_Y = -0.08`) para cerrar
  // el canto de las aceras al bajar a los parques, los bordillos y los remates de calzada sin
  // dejar huecos visibles por debajo.
  const GROUND_EMBED_Y = -0.12;
  const skirts = [
    buildPerimeterSkirt(sidewalkPolys, 0.09, GROUND_EMBED_Y, options.curb, 'sidewalk-skirt'),
    buildPerimeterSkirt(curbPolys, 0.072, -0.02, options.curb, 'curb-skirt'),
    buildPerimeterSkirt(asphaltPolys, 0.034, GROUND_EMBED_Y, options.asphalt, 'asphalt-skirt'),
  ];
  for (const skirt of skirts) {
    if (skirt) root.add(skirt);
  }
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
      const resolved = typeof material === 'function' ? material(centroid.x, centroid.z) : material;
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

/**
 * Construye una sola malla vertical que cierra el perímetro (anillos exteriores y huecos) de un
 * conjunto de polígonos entre `topY` y `bottomY`. Las normales apuntan siempre hacia fuera del
 * polígono (hacia el exterior en el contorno y hacia dentro del hueco en los parques/manzanas),
 * y las coordenadas UV siguen la longitud real de la arista para que el granito no se estire.
 */
function buildPerimeterSkirt(
  polygons: readonly Polygon[],
  topY: number,
  bottomY: number,
  material: THREE.Material,
  name: string,
): THREE.Mesh | null {
  const height = topY - bottomY;
  if (height <= 0) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const polygon of polygons) {
    for (let ringIndex = 0; ringIndex < polygon.length; ringIndex += 1) {
      const ring = polygon[ringIndex];
      const count = ring.length - 1;
      if (count < 3) continue;
      // Área con signo 2D en el plano XZ para garantizar el sentido `FrontSide` correcto.
      let area2 = 0;
      for (let i = 0; i < count; i += 1) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[i + 1];
        area2 += x0 * z1 - x1 * z0;
      }
      if (Math.abs(area2) < 1e-8) continue;
      const isHole = ringIndex > 0;
      const flip = isHole ? area2 < 0 : area2 > 0;
      const sign = flip ? -1 : 1;

      let dist = 0;
      for (let i = 0; i < count; i += 1) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 1e-5) continue;
        const u0 = dist;
        const u1 = dist + edgeLen;
        dist = u1;

        const nx = (sign * -dz) / edgeLen;
        const nz = (sign * dx) / edgeLen;

        // 0: A_top, 1: A_bot, 2: B_top, 3: B_bot
        positions.push(x0, topY, z0, x0, bottomY, z0, x1, topY, z1, x1, bottomY, z1);
        normals.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
        uvs.push(u0, height, u0, 0, u1, height, u1, 0);
        if (!flip) {
          indices.push(
            vertexOffset,
            vertexOffset + 1,
            vertexOffset + 2,
            vertexOffset + 2,
            vertexOffset + 1,
            vertexOffset + 3,
          );
        } else {
          indices.push(
            vertexOffset,
            vertexOffset + 2,
            vertexOffset + 1,
            vertexOffset + 2,
            vertexOffset + 3,
            vertexOffset + 1,
          );
        }
        vertexOffset += 4;
      }
    }
  }

  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.streetSurface = true;
  return mesh;
}
