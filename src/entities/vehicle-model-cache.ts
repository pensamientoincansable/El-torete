import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { VehicleDefinition } from '../data/vehicles';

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

/** Normaliza el modelo a longitud unitaria, apoyado en Y=0 y centrado en X/Z. */
function normalizeTemplate(model: THREE.Group, yaw: number): THREE.Group {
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
  wrapper.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.frustumCulled = true;
    }
  });
  return wrapper;
}

export function loadVehicleTemplate(url: string, yaw = Math.PI): Promise<THREE.Group> {
  const key = `${url}#${yaw}`;
  let pending = templates.get(key);
  if (!pending) {
    pending = new Promise<THREE.Group>((resolve, reject) => {
      new GLTFLoader().load(
        assetUrl(url),
        (gltf) => resolve(normalizeTemplate(gltf.scene, yaw)),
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
        copy.envMapIntensity = 1.1;
        if (BODY_PAINT.test(copy.name)) paintable.push(copy);
      }
      return copy;
    });
    child.material = Array.isArray(child.material) ? copies : copies[0];
  });
  return { model, paintable };
}
