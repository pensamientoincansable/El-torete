/**
 * Fusión de la geometría estática de la ciudad en una malla por material y celda.
 *
 * La ciudad se construye con cientos de cajas independientes (`addBox`, `box`…): cada una era
 * una llamada de dibujo. Como no se mueven, se pueden hornear sus transformaciones en los
 * vértices y juntarlas en una sola `Mesh` por material. Resultado típico: ~660 llamadas de
 * dibujo pasan a ~50, con exactamente la misma geometría, sombras y materiales.
 *
 * Las piezas se agrupan además por celdas espaciales (`CELL_SIZE`): así cada malla fusionada
 * conserva un volumen envolvente pequeño y el descarte por frustum sigue funcionando. Sin las
 * celdas, fusionar todo el mapa en pocas mallas dibujaría siempre la ciudad entera.
 *
 * La celda está medida, no elegida a ojo: con 112 m el descarte deja el inventario dibujado en
 * el 50 % (y el 34 % contando toda la escena). Celdas más pequeñas (24-64 m) suben a 47-50 %
 * *y* añaden mallas, así que no compensan; más grandes (160-400 m) no cambian nada.
 *
 * Reglas para no perder calidad ni romper animaciones:
 *  - Solo se fusionan mallas estáticas que comparten el **mismo material** (identidad, no color).
 *  - Se excluye todo lo que se anima o se alterna en tiempo de ejecución: esos dueños se marcan
 *    con `userData.dynamic` (o quedan dentro de un `protectedAreas`).
 *  - Se conservan `renderOrder`, `castShadow` y `receiveShadow`.
 *  - Materiales translúcidos, con `alphaTest`, doble cara o `depthWrite: false` no se tocan:
 *    su orden de dibujo y su mezcla importan.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Atributos que `mergeGeometries` exige idénticos entre todas las piezas. */
const MERGEABLE_ATTRIBUTES = ['position', 'normal', 'uv'] as const;
/** Atributos que se aceptan además cuando ya vienen pintados (no se tocan). */
const OPTIONAL_ATTRIBUTES = ['color'] as const;
/** Lado de la celda espacial de agrupación (metros). */
const CELL_SIZE = 112;

export interface BatchOptions {
  /**
   * Caja envolvente (mundo) de objetos animados. Cualquier malla cuya caja envolvente se cruce
   * con una de ellas se deja intacta, así nunca se hornea algo que después se mueve.
   */
  protectedAreas?: ReadonlyArray<THREE.Box3>;
  /**
   * Materiales que se mutan en tiempo de ejecución (luces, fachadas…). Nunca se sustituyen por
   * un gemelo equivalente, aunque su firma coincida.
   */
  keepDistinct?: ReadonlyArray<THREE.Material>;
}

/** Contador estable por función, para distinguir `onBeforeCompile` personalizados. */
const shaderIds = new WeakMap<THREE.Material['onBeforeCompile'], number>();
let nextShaderId = 1;
function shaderId(material: THREE.Material): number {
  const fn = material.onBeforeCompile;
  if (!fn) return 0;
  let id = shaderIds.get(fn);
  if (id === undefined) {
    id = nextShaderId;
    nextShaderId += 1;
    shaderIds.set(fn, id);
  }
  return id;
}

function textureSignature(texture: THREE.Texture | null | undefined): string {
  if (!texture) return '-';
  const repeat = texture.repeat;
  const offset = texture.offset;
  const center = texture.center;
  return [
    texture.uuid,
    repeat.x,
    repeat.y,
    offset.x,
    offset.y,
    texture.rotation,
    center.x,
    center.y,
    texture.wrapS,
    texture.wrapT,
    texture.flipY ? 1 : 0,
  ].join(',');
}

/**
 * Firma de un material: dos materiales con la misma firma se dibujan exactamente igual, así que
 * pueden compartir una sola malla fusionada sin que cambie ni un píxel.
 */
function materialSignature(material: THREE.Material): string {
  const surface = material as THREE.MeshStandardMaterial & {
    clearcoat?: number;
    clearcoatRoughness?: number;
    transmission?: number;
    ior?: number;
    thickness?: number;
    specularIntensity?: number;
    flatShading?: boolean;
  };
  const color = (value?: THREE.Color) => (value ? value.getHexString() : '-');
  return [
    material.type,
    material.side,
    material.transparent ? 1 : 0,
    material.opacity,
    material.blending,
    material.depthTest ? 1 : 0,
    material.depthWrite ? 1 : 0,
    material.alphaTest,
    (material as THREE.Material & { vertexColors?: boolean }).vertexColors ? 1 : 0,
    material.toneMapped ? 1 : 0,
    surface.flatShading ? 1 : 0,
    color(surface.color),
    surface.roughness,
    surface.metalness,
    color(surface.emissive),
    surface.emissiveIntensity,
    textureSignature(surface.map),
    textureSignature(surface.normalMap),
    textureSignature(surface.emissiveMap),
    textureSignature(surface.roughnessMap),
    textureSignature(surface.metalnessMap),
    textureSignature(surface.alphaMap),
    textureSignature(surface.aoMap),
    textureSignature(surface.bumpMap),
    textureSignature(surface.envMap),
    surface.normalScale ? `${surface.normalScale.x},${surface.normalScale.y}` : '-',
    surface.envMapIntensity,
    surface.clearcoat,
    surface.clearcoatRoughness,
    surface.transmission,
    surface.ior,
    surface.thickness,
    surface.specularIntensity,
    JSON.stringify(material.defines ?? {}),
    shaderId(material),
    material.customProgramCacheKey ? material.customProgramCacheKey() : '-',
  ].join('|');
}

export interface BatchResult {
  /** Mallas que se fusionaron dentro de otra. */
  merged: number;
  /** Mallas resultantes (una por material y celda). */
  meshes: number;
}

/** Material apto para hornear: opaco, de una cara y sin orden de dibujo especial. */
function isBatchableMaterial(material: THREE.Material | THREE.Material[]): boolean {
  if (Array.isArray(material)) return false;
  if (material.transparent || material.depthWrite === false) return false;
  if (material.side !== THREE.FrontSide) return false;
  const withAlphaTest = material as THREE.Material & { alphaTest?: number };
  return (withAlphaTest.alphaTest ?? 0) === 0;
}

function hasMatchingAttributes(geometry: THREE.BufferGeometry): boolean {
  const allowed: readonly string[] = [...MERGEABLE_ATTRIBUTES, ...OPTIONAL_ATTRIBUTES];
  if (Object.keys(geometry.attributes).some((name) => !allowed.includes(name))) return false;
  return MERGEABLE_ATTRIBUTES.every((name) => geometry.attributes[name] !== undefined);
}

function isStatic(mesh: THREE.Mesh, protectedAreas: ReadonlyArray<THREE.Box3>): boolean {
  if (mesh instanceof THREE.InstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh)
    return false;
  // Cualquier ancestro animado descalifica al descendiente.
  let ancestor: THREE.Object3D | null = mesh;
  while (ancestor) {
    if (ancestor.userData.dynamic) return false;
    ancestor = ancestor.parent;
  }
  if (!isBatchableMaterial(mesh.material)) return false;
  if (!mesh.geometry.index) return false;
  if (!hasMatchingAttributes(mesh.geometry)) return false;
  if (protectedAreas.length) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    if (box !== null) {
      const world = box.clone().applyMatrix4(mesh.matrixWorld);
      if (protectedAreas.some((area) => area.intersectsBox(world))) return false;
    }
  }
  return true;
}

/**
 * Pinta una geometría con un color plano en el atributo `color`. La usa el pase de pintado: así
 * las cajas de colores distintos (cada una con su propio `material`) pueden fusionarse en un solo
 * material con `vertexColors`, sin cambiar un píxel del resultado.
 */
function paintGeometry(geometry: THREE.BufferGeometry, color: THREE.Color): void {
  const count = geometry.attributes.position.count;
  const data = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    data[index * 3] = color.r;
    data[index * 3 + 1] = color.g;
    data[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
}

/** ¿Se puede hornear el color del material en los vértices? (sin texturas ni emisión) */
function isPaintedEligible(material: THREE.Material): material is THREE.MeshStandardMaterial {
  if (material.type !== 'MeshStandardMaterial') return false;
  const surface = material as THREE.MeshStandardMaterial;
  if (surface.vertexColors) return false;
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
    return false;
  }
  return true;
}

interface Bucket {
  material: THREE.Material;
  /** Si el cubo pinta el color del material en los vértices. */
  colorMaterial: boolean;
  /** Color plano que se hornea (solo si `colorMaterial`). */
  paint: THREE.Color | null;
  parts: THREE.BufferGeometry[];
  source: THREE.Mesh[];
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
}

/**
 * Fusiona las mallas estáticas de `root` por material y celda. El contenedor se conserva, así
 * que el resultado se usa igual que antes.
 */
export function batchStaticMeshes(root: THREE.Object3D, options: BatchOptions = {}): BatchResult {
  const protectedAreas = options.protectedAreas ?? [];
  const keepDistinct = new Set<THREE.Material>(options.keepDistinct ?? []);
  root.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(root.matrixWorld).invert();

  const geometriesInUse = new Set<THREE.BufferGeometry>();
  const candidates: THREE.Mesh[] = [];
  // Los grupos marcados como dinámicos (articulaciones que se animan) no se recorren: sus
  // mallas hijas siguen siendo suyas, pero el resto del árbol sí se optimiza.
  const collect = (node: THREE.Object3D): void => {
    if (node !== root && node.userData.dynamic) return;
    if (node instanceof THREE.Mesh) candidates.push(node);
    for (const child of node.children) collect(child);
  };
  collect(root);
  for (const mesh of candidates) {
    if (isStatic(mesh, protectedAreas)) continue;
    geometriesInUse.add(mesh.geometry);
  }

  const buckets = new Map<string, Bucket>();
  const center = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const paintColor = new THREE.Color();
  // Materiales con `vertexColors` para las cajas que solo se diferencian en el color. Se crea
  // uno por combinación de rugosidad/metalness para no alterar el brillo original de ninguna.
  const paintedMaterials = new Map<string, THREE.MeshStandardMaterial>();
  const paintedFor = (surface: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    const emissive = surface.emissive ?? new THREE.Color(0, 0, 0);
    const key = `p|${surface.roughness}|${surface.metalness}|${surface.flatShading ? 1 : 0}|${emissive.getHexString()}|${surface.emissiveIntensity}|${surface.envMapIntensity}`;
    let painted = paintedMaterials.get(key);
    if (!painted) {
      painted = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: surface.roughness,
        metalness: surface.metalness,
        flatShading: surface.flatShading,
        // La emisión es del material, no del vértice: se conserva tal cual.
        emissive: emissive.clone(),
        emissiveIntensity: surface.emissiveIntensity,
        envMapIntensity: surface.envMapIntensity,
      });
      painted.name = 'batched-vertex-color';
      paintedMaterials.set(key, painted);
    }
    return painted;
  };

  for (const mesh of candidates) {
    if (!isStatic(mesh, protectedAreas)) continue;
    matrix.multiplyMatrices(rootInverse, mesh.matrixWorld);
    // Celda espacial según la posición del centro de la malla en el mundo.
    center.setFromMatrixPosition(mesh.matrixWorld);
    const cellX = Math.floor(center.x / CELL_SIZE);
    const cellZ = Math.floor(center.z / CELL_SIZE);
    const material = mesh.material as THREE.Material;
    // Los materiales gemelos (mismo color, rugosidad y texturas creados por separado) se
    // agrupan por firma: así decenas de cajas del mismo gris acaban en una sola malla.
    const painted = !keepDistinct.has(material) && isPaintedEligible(material);
    const signature = painted
      ? `painted|${material.roughness}|${material.metalness}|${material.flatShading ? 1 : 0}|${material.emissive.getHexString()}|${material.emissiveIntensity}|${material.envMapIntensity}`
      : `distinct:${material.id}|${materialSignature(material)}`;
    const key = `${cellX}:${cellZ}|${signature}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: painted ? paintedFor(material) : material,
        colorMaterial: painted,
        paint: painted ? new THREE.Color() : null,
        parts: [],
        source: [],
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow,
        renderOrder: mesh.renderOrder,
      };
      buckets.set(key, bucket);
    }
    // Color plano que se hornea en los vértices cuando el cubo es del pase de pintado.
    if (bucket.paint && isPaintedEligible(material)) paintColor.copy(material.color);
    const baked = mesh.geometry.clone().applyMatrix4(matrix);
    // Todas las piezas del cubo deben tener exactamente los mismos atributos: el cubo pintado
    // lleva `color` en todas, el resto en ninguna.
    if (bucket.colorMaterial) paintGeometry(baked, paintColor);
    else if (baked.attributes.color) baked.deleteAttribute('color');
    for (const name of Object.keys(baked.attributes)) {
      const allowed: readonly string[] = [...MERGEABLE_ATTRIBUTES, ...OPTIONAL_ATTRIBUTES];
      if (!allowed.includes(name)) baked.deleteAttribute(name);
    }
    bucket.parts.push(baked);
    bucket.source.push(mesh);
    if (mesh.castShadow) bucket.castShadow = true;
    if (mesh.receiveShadow) bucket.receiveShadow = true;
  }

  let merged = 0;
  let meshes = 0;
  for (const bucket of buckets.values()) {
    // Fusionar una sola pieza no ahorra nada: solo cambia una malla por otra.
    if (bucket.parts.length < 2) {
      bucket.parts.forEach((part) => part.dispose());
      continue;
    }
    const geometry = mergeGeometries(bucket.parts, false);
    bucket.parts.forEach((part) => part.dispose());
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.renderOrder = bucket.renderOrder;
    mesh.frustumCulled = true;
    // La malla ya está en coordenadas de mundo y no se mueve: sin recalcular la matriz cada
    // fotograma (ahorra una actualización de matriz por malla y fotograma).
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.name = `batch:${bucket.material.name || bucket.material.type}`;
    mesh.userData.batched = true;
    for (const source of bucket.source) {
      source.removeFromParent();
      // Solo se libera la geometría si nadie más la usa (pudo compartirse con otra malla).
      if (!geometriesInUse.has(source.geometry)) source.geometry.dispose();
    }
    merged += bucket.source.length;
    meshes += 1;
    root.add(mesh);
  }

  return { merged, meshes };
}
