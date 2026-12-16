import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isMobileDevice } from '../core/quality';
import type { VehicleDefinition } from '../data/vehicles';
import type { WheelRig } from './vehicle-model';
import { collectVehicleWheels, rigVehicleWheels } from './vehicle-wheels';

/**
 * Caché de modelos GLB: cada archivo se descarga y decodifica una sola vez.
 * Las instancias comparten geometría y texturas (una sola subida a GPU) y solo
 * duplican materiales para poder pintar cada coche con su color.
 */
const templates = new Map<string, Promise<THREE.Group>>();

/** Solo se tiñen materiales de carrocería; cromos, cristales, interiores y luces conservan su color. */
const BODY_PAINT =
  /^(?!.*(trim|plastic|glass|verre|lamp|chrome|rim|tire|tyre|pneu|wheel|interior|cuire|engine|badge|mirror|wood|leather|tapis|compteur)).*(main|primary|body|carro|carpaint|paint)/i;

function assetUrl(path: string): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}${path}`;
}

/**
 * Sustituye materiales con `KHR_materials_transmission` (que fuerzan a Three.js a renderizar toda
 * la escena opaca una segunda vez con mipmaps HalfFloat cada fotograma) por `MeshStandardMaterial`
 * reflectante transparente. En móvil también rebaja `MeshPhysicalMaterial` (clearcoat/sheen) a
 * `MeshStandardMaterial` equivalente, reduciendo a casi la mitad el coste del shader de fragmento.
 */
function optimizeMaterial(source: THREE.Material, mobile: boolean): THREE.Material {
  if (!(source instanceof THREE.MeshPhysicalMaterial)) return source;
  const hasTransmission = source.transmission > 0;
  if (!hasTransmission && !mobile) return source;
  const opacity = hasTransmission
    ? Math.max(0.28, source.opacity < 0.99 ? source.opacity * 1.15 : 1 - source.transmission * 0.65)
    : source.opacity;
  const standard = new THREE.MeshStandardMaterial({
    name: source.name,
    color: source.color.clone(),
    map: source.map,
    normalMap: source.normalMap,
    normalScale: source.normalScale.clone(),
    roughnessMap: source.roughnessMap,
    metalnessMap: source.metalnessMap,
    aoMap: source.aoMap,
    aoMapIntensity: source.aoMapIntensity,
    emissive: source.emissive.clone(),
    emissiveMap: source.emissiveMap,
    emissiveIntensity: source.emissiveIntensity,
    alphaMap: source.alphaMap,
    alphaTest: source.alphaTest,
    side: source.side,
    vertexColors: source.vertexColors,
    roughness: hasTransmission
      ? Math.min(0.14, Math.max(0.04, source.roughness))
      : source.roughness,
    metalness: hasTransmission ? Math.max(0.2, source.metalness) : source.metalness,
    transparent: hasTransmission || source.transparent,
    opacity,
    depthWrite: hasTransmission ? false : source.depthWrite,
    envMapIntensity: hasTransmission ? 1.4 : source.clearcoat > 0.2 ? 1.25 : 1.1,
  });
  source.dispose();
  return standard;
}

function optimizeTemplateMaterials(wrapper: THREE.Group, mobile: boolean): void {
  const replaced = new Map<THREE.Material, THREE.Material>();
  const mapOne = (mat: THREE.Material): THREE.Material => {
    const cached = replaced.get(mat);
    if (cached) return cached;
    const next = optimizeMaterial(mat, mobile);
    replaced.set(mat, next);
    return next;
  };
  wrapper.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.material = Array.isArray(child.material)
      ? child.material.map(mapOne)
      : mapOne(child.material);
  });
}

function isInsideWheel(object: THREE.Object3D): boolean {
  let cursor = object.parent;
  while (cursor) {
    if (cursor.userData.wheelPivot || cursor.userData.wheelSpinner) return true;
    cursor = cursor.parent;
  }
  return false;
}

/**
 * Fusiona mallas estáticas (fuera de pivotes de rueda) que comparten exactamente el mismo material
 * y esquema de atributos. Reduce drásticamente las llamadas de dibujo (p. ej. `rayo-gt` de 150 a
 * ~45) conservando la orientación de caras en piezas reflejadas (`determinant() < 0`).
 */
function mergeStaticVehicleMeshes(wrapper: THREE.Group): void {
  wrapper.updateMatrixWorld(true);
  const buckets = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[] }>();
  const materialIds = new WeakMap<THREE.Material, number>();
  let nextMatId = 1;

  wrapper.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.SkinnedMesh) return;
    if (Array.isArray(child.material) || isInsideWheel(child)) return;
    const geometry = child.geometry;
    if (Object.keys(geometry.morphAttributes).length > 0) return;
    let matId = materialIds.get(child.material);
    if (!matId) {
      matId = nextMatId;
      nextMatId += 1;
      materialIds.set(child.material, matId);
    }
    const attrs = Object.keys(geometry.attributes).sort().join(',');
    const indexed = geometry.index ? 'i' : 'n';
    const key = `${matId}|${indexed}|${attrs}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: child.material, meshes: [] };
      buckets.set(key, bucket);
    }
    bucket.meshes.push(child);
  });

  const staticGroup = new THREE.Group();
  staticGroup.name = 'vehicle_static_merged';
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) continue;
    const baked: THREE.BufferGeometry[] = [];
    for (const mesh of bucket.meshes) {
      const clone = mesh.geometry.clone();
      clone.applyMatrix4(mesh.matrixWorld);
      if (mesh.matrixWorld.determinant() < 0) {
        if (clone.index) {
          const arr = clone.index.array;
          for (let i = 0; i < arr.length; i += 3) {
            const tmp = arr[i + 1];
            arr[i + 1] = arr[i + 2];
            arr[i + 2] = tmp;
          }
          clone.index.needsUpdate = true;
        }
      }
      baked.push(clone);
    }
    const merged = mergeGeometries(baked, false);
    for (const part of baked) part.dispose();
    if (!merged) continue;
    const combined = new THREE.Mesh(merged, bucket.material);
    combined.name = `merged_${bucket.material.name || 'part'}`;
    combined.castShadow = bucket.meshes.some((mesh) => mesh.castShadow);
    combined.receiveShadow = bucket.meshes.some((mesh) => mesh.receiveShadow);
    combined.frustumCulled = true;
    staticGroup.add(combined);
    for (const mesh of bucket.meshes) mesh.removeFromParent();
  }
  if (staticGroup.children.length > 0) wrapper.add(staticGroup);
}

/** Normaliza el modelo a longitud unitaria, apoyado en Y=0 y centrado en X/Z. */
export function normalizeVehicleTemplate(model: THREE.Group, yaw: number, url = ''): THREE.Group {
  model.rotation.y = yaw;
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxHoriz = Math.max(size.x, size.z, 0.001);
  model.scale.setScalar(1 / maxHoriz);
  const scaled = new THREE.Box3().setFromObject(model);
  const center = new THREE.Vector3();
  scaled.getCenter(center);
  model.position.set(-center.x, -scaled.min.y, -center.z);
  const wrapper = new THREE.Group();
  wrapper.add(model);
  const mobile = isMobileDevice();
  wrapper.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.frustumCulled = true;
    }
  });
  optimizeTemplateMaterials(wrapper, mobile);
  if (url) {
    rigVehicleWheels(wrapper, url);
    mergeStaticVehicleMeshes(wrapper);
  }
  return wrapper;
}

export function loadVehicleTemplate(url: string, yaw = Math.PI): Promise<THREE.Group> {
  const key = `${url}#${yaw}`;
  let pending = templates.get(key);
  if (!pending) {
    pending = new Promise<THREE.Group>((resolve, reject) => {
      new GLTFLoader().load(
        assetUrl(url),
        (gltf) => resolve(normalizeVehicleTemplate(gltf.scene, yaw, url)),
        undefined,
        (error) => reject(error),
      );
    });
    // Un fallo no se cachea: el siguiente coche volverá a intentarlo.
    pending.catch(() => templates.delete(key));
    templates.set(key, pending);
  }
  return pending;
}

export interface VehicleModelInstance {
  model: THREE.Group;
  /** Materiales propios de esta instancia que admiten repintado. */
  paintable: THREE.MeshStandardMaterial[];
  /** Pivotes de rueda propios de esta instancia listos para rodar y girar. */
  wheels: WheelRig[];
}

/** Instancia el modelo de plantilla escalado a la longitud del vehículo. */
export function instantiateVehicleModel(
  template: THREE.Group,
  definition: VehicleDefinition,
): VehicleModelInstance {
  const model = template.clone(true);
  model.scale.setScalar(definition.length);
  const paintable: THREE.MeshStandardMaterial[] = [];
  model.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.userData.sharedGeometry = true;
    const source = Array.isArray(child.material) ? child.material : [child.material];
    const copies = source.map((material) => {
      const copy = material.clone();
      if (copy instanceof THREE.MeshStandardMaterial) {
        if (!copy.transparent) copy.envMapIntensity = Math.max(copy.envMapIntensity, 1.1);
        if (BODY_PAINT.test(copy.name)) paintable.push(copy);
      }
      return copy;
    });
    child.material = Array.isArray(child.material) ? copies : copies[0];
  });
  return { model, paintable, wheels: collectVehicleWheels(model, definition.length) };
}
