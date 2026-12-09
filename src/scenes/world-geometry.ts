import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/** Copa de árbol con irregularidad orgánica: esfera icosaédrica con ruido radial estable. */
export function createOrganicCrownGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, 3);
  base.deleteAttribute('normal');
  base.deleteAttribute('uv');
  // Fusiona vértices duplicados para que las normales sean suaves y no facetadas.
  const geometry = mergeVertices(base);
  base.dispose();
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const vertex = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    vertex.fromBufferAttribute(position, index);
    const seed = Math.sin(vertex.x * 12.9898 + vertex.y * 78.233 + vertex.z * 37.719) * 43758.5453;
    const noise = (seed - Math.floor(seed)) * 2 - 1;
    const lobes = Math.sin(vertex.x * 5.1) * 0.5 + Math.cos(vertex.z * 4.3 + vertex.y * 2.2) * 0.5;
    vertex.multiplyScalar(1 + noise * 0.1 + lobes * 0.07);
    position.setXYZ(index, vertex.x, vertex.y, vertex.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}
