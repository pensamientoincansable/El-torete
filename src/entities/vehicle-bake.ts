/**
 * Horno de mallas para los vehículos.
 *
 * Un coche detallado se monta con ~20 piezas (carrocería, techo, cristales, cromados, faros,
 * pilotos, bajos…) y cada `MeshPhysicalMaterial` distinto era una llamada de dibujo. Aquí se
 * funden todas las piezas que se pueden dibujar con el mismo programa de sombreado y el color se
 * hornea en los vértices (`vertexColors`). El resultado sigue siendo idéntico a la vista —mismo
 * brillo, mismo metal, mismo clearcoat, misma emisión— pero un coche pasa de ~20 a 3 llamadas.
 *
 * Qué NO se fusiona (y por qué):
 *  - Ruedas y volante: giran cada fotograma, se quedan como grupos propios.
 *  - Cristales y sombra proyectada: van en `transparent` y su orden de dibujo importa.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Atributos que viajan a la GPU; el resto se descarta para poder fusionar. */
const KEEP_ATTRIBUTES = ['position', 'normal', 'uv'] as const;

function supportsVertexColors(material: THREE.Material): boolean {
  return /^(MeshPhysicalMaterial|MeshStandardMaterial|MeshBasicMaterial|MeshLambertMaterial|MeshPhongMaterial)$/.test(
    material.type,
  );
}

/**
 * Firma de sombreado: dos materiales con la misma firma comparten programa y difieren solo en el
 * color (o la emisión), que es justo lo que se puede hornear en los vértices.
 */
function shadingSignature(material: THREE.Material): string | null {
  if (material.transparent || material.depthWrite === false) return null;
  if (material.side !== THREE.FrontSide) return null;
  if (!supportsVertexColors(material)) return null;
  const withVertexColors = material as THREE.Material & { vertexColors?: boolean };
  if (withVertexColors.vertexColors) return null;
  const surface = material as THREE.MeshPhysicalMaterial;
  // Con texturas el color no basta para reproducir el material, y la emisión tampoco se puede
  // hornear en un atributo estándar (faros y pilotos llevan emisivo): se quedan con su material.
  if (
    surface.map ||
    surface.normalMap ||
    surface.roughnessMap ||
    surface.metalnessMap ||
    surface.alphaMap ||
    surface.aoMap ||
    surface.bumpMap ||
    surface.emissiveMap ||
    surface.envMap
  ) {
    return null;
  }
  if (surface.emissive && surface.emissive.getHex() !== 0) return null;
  return [
    material.type,
    surface.roughness,
    surface.metalness,
    surface.clearcoat ?? 0,
    surface.clearcoatRoughness ?? 0,
    surface.flatShading ? 1 : 0,
    surface.envMapIntensity,
    surface.ior ?? 1.5,
    surface.specularIntensity ?? 1,
    surface.transmission ?? 0,
    surface.thickness ?? 0,
  ].join('|');
}

/** Rellena el atributo `color` con un color plano (en espacio lineal, como espera three). */
function paint(geometry: THREE.BufferGeometry, color: THREE.Color): void {
  const count = geometry.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    data[index * 3] = color.r;
    data[index * 3 + 1] = color.g;
    data[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
}

/** Material genérico con `vertexColors` que reproduce la firma de sombreado de la fuente. */
function paintedClone(source: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const clone = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: source.roughness,
    metalness: source.metalness,
    clearcoat: source.clearcoat,
    clearcoatRoughness: source.clearcoatRoughness,
    envMapIntensity: source.envMapIntensity,
    flatShading: source.flatShading,
  });
  clone.name = `painted-${source.type}`;
  return clone;
}

export interface FurnaceOptions {
  /**
   * Materiales que se pueden repintar en caliente (`setPaint`). No se hornean: si el color
   * viviera en los vértices, repintar el coche dejaría de tener efecto.
   */
  preserve?: ReadonlyArray<THREE.Material>;
}

export interface FurnaceResult {
  /** Llamadas de dibujo antes y después, solo de las piezas fusionadas. */
  before: number;
  after: number;
}

/**
 * Funde en `root` todas las mallas estáticas por firma de sombreado. `root` no debe contener
 * ruedas ni nada que gire: se le pasa el grupo de la carrocería.
 */
export function bakeVehicleMeshes(
  root: THREE.Object3D,
  options: FurnaceOptions = {},
): FurnaceResult {
  const preserve = new Set<THREE.Material>(options.preserve ?? []);
  root.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(root.matrixWorld).invert();

  interface Bucket {
    material: THREE.MeshPhysicalMaterial;
    parts: THREE.BufferGeometry[];
    source: THREE.Mesh[];
    castShadow: boolean;
    receiveShadow: boolean;
  }
  const buckets = new Map<string, Bucket>();
  const paintedMaterials = new Map<string, THREE.MeshPhysicalMaterial>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh && !(object instanceof THREE.InstancedMesh))
      meshes.push(object);
  });

  const color = new THREE.Color();
  for (const mesh of meshes) {
    const material = Array.isArray(mesh.material) ? null : (mesh.material as THREE.Material);
    if (!material) continue;
    if (preserve.has(material)) continue;
    const signature = shadingSignature(material);
    if (!signature) continue;
    // `mergeGeometries` exige que todas las piezas del grupo sean indexadas o ninguna.
    const key = `${signature}|${mesh.geometry.index ? 'indexed' : 'flat'}`;
    const bucket =
      buckets.get(key) ??
      (() => {
        let painted = paintedMaterials.get(signature);
        if (!painted) {
          painted = paintedClone(material as THREE.MeshPhysicalMaterial);
          paintedMaterials.set(signature, painted);
        }
        const created: Bucket = {
          material: painted,
          parts: [],
          source: [],
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
        };
        buckets.set(key, created);
        return created;
      })();

    const matrix = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    const geometry = mesh.geometry.clone().applyMatrix4(matrix);
    for (const name of Object.keys(geometry.attributes)) {
      if (!(KEEP_ATTRIBUTES as readonly string[]).includes(name) && name !== 'color') {
        geometry.deleteAttribute(name);
      }
    }
    color.copy((material as THREE.MeshPhysicalMaterial).color);
    paint(geometry, color);
    bucket.parts.push(geometry);
    bucket.source.push(mesh);
    if (mesh.castShadow) bucket.castShadow = true;
    if (mesh.receiveShadow) bucket.receiveShadow = true;
  }

  let before = 0;
  let after = 0;
  for (const bucket of buckets.values()) {
    if (bucket.parts.length < 2) {
      bucket.parts.forEach((part) => part.dispose());
      continue;
    }
    const merged = mergeGeometries(bucket.parts, false);
    bucket.parts.forEach((part) => part.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.frustumCulled = true;
    for (const source of bucket.source) {
      source.removeFromParent();
      source.geometry.dispose();
    }
    root.add(mesh);
    before += bucket.source.length;
    after += 1;
  }
  return { before, after };
}
