import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Altura real del modelo: 1,74 m de los pies a la coronilla. Con esta misma constante se escala
 * la altura de los ojos de la cámara en primera persona, así que cambiar una cambia las dos.
 *
 * `createHumanoid` devuelve el rig ya a 1,74 m, escalando su raíz con `HUMANOID_SCALE`. Quien
 * necesite otra escala —el conductor sentado, por ejemplo— **compone** la suya con esa constante:
 * antes escalaba solo por fuera y anulaba la de dentro, así que al bajarse del coche el conductor
 * medía 2,28 m en vez de 1,74.
 */
export const HUMANOID_HEIGHT = 1.74;
/** Altura que tiene el modelo recién construido, con escala 1. */
const MODEL_HEIGHT = 2.28;
/** Proporción del modelo (altura real / altura del modelo) para componer escalas. */
export const HUMANOID_SCALE = HUMANOID_HEIGHT / MODEL_HEIGHT;

/**
 * Funde las piezas estáticas de un grupo (las que comparten material) en una malla por material.
 * Los grupos articulados no se tocan: solo se recorren sus mallas sueltas.
 */
function bakeHumanoidDetails(group: THREE.Group): void {
  group.updateMatrixWorld(true);
  const buckets = new Map<
    THREE.Material,
    { parts: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }
  >();
  const meshes: THREE.Mesh[] = [];
  // Los subgrupos articulados se marcan como dinámicos: sus mallas no se hornean nunca.
  const collect = (node: THREE.Object3D): void => {
    if (node !== group && node.userData.dynamic) return;
    if (node instanceof THREE.Mesh) meshes.push(node);
    for (const child of node.children) collect(child);
  };
  collect(group);
  for (const mesh of meshes) {
    if (Array.isArray(mesh.material) || !mesh.geometry.index) continue;
    const bucket = buckets.get(mesh.material) ?? { parts: [], meshes: [] };
    bucket.parts.push(mesh.geometry.clone().applyMatrix4(mesh.matrix));
    bucket.meshes.push(mesh);
    buckets.set(mesh.material, bucket);
  }
  for (const [surface, bucket] of buckets) {
    if (bucket.meshes.length < 2) {
      bucket.parts.forEach((part) => part.dispose());
      continue;
    }
    const merged = mergeGeometries(bucket.parts, false);
    bucket.parts.forEach((part) => part.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, surface);
    mesh.castShadow = true;
    for (const source of bucket.meshes) {
      source.removeFromParent();
      source.geometry.dispose();
    }
    group.add(mesh);
  }
}

export interface HumanoidRig {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  head: THREE.Mesh;
}

/**
 * Caché de materiales por color: el jugador, los peatones y los conductores comparten tonos
 * (piel, pelo, vaqueros…). Un material por color en vez de uno por pieza.
 */
const materials = new Map<string, THREE.MeshStandardMaterial>();

function material(color: number, roughness = 0.92): THREE.MeshStandardMaterial {
  const key = `${color}:${roughness}`;
  let found = materials.get(key);
  if (!found) {
    found = new THREE.MeshStandardMaterial({ color, roughness });
    materials.set(key, found);
  }
  return found;
}

function box(
  width: number,
  height: number,
  depth: number,
  color: number,
  position: THREE.Vector3,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material(color));
  mesh.position.copy(position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function limb(color: number, length: number, radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.82, radius, length, 12),
    material(color),
  );
  mesh.position.y = -length / 2;
  mesh.castShadow = true;
  return mesh;
}

/** Humanoide articulado de proporciones adultas, reutilizado por jugador y peatones cercanos. */
export function createHumanoid(
  options: {
    jacket?: number;
    trousers?: number;
    skin?: number;
    hair?: number;
  } = {},
): HumanoidRig {
  const jacket = material(options.jacket ?? 0x354d4f);
  const trousers = options.trousers ?? 0x383744;
  const skin = options.skin ?? 0xc48763;
  const root = new THREE.Group();
  const torso = new THREE.Group();
  torso.position.y = 1.12;
  root.add(torso);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.76, 0.34), jacket);
  chest.position.y = 0.02;
  chest.castShadow = true;
  torso.add(chest);
  torso.add(box(0.5, 0.26, 0.31, trousers, new THREE.Vector3(0, -0.48, 0)));
  torso.add(box(0.1, 0.13, 0.36, 0xe7b55a, new THREE.Vector3(0, -0.45, -0.02)));

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.12, 0.19, 8), material(skin));
  neck.position.y = 0.48;
  torso.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.255, 18, 14), material(skin));
  head.position.y = 0.73;
  head.scale.set(0.92, 1.08, 0.91);
  head.castShadow = true;
  torso.add(head);
  // Pelo y ojos: piezas estáticas del mismo material se fusionan en una sola malla por material
  // (11 rizos + casquete + 2 ojos pasan de 14 llamadas a 2). Se hace sobre un grupo propio para
  // no tocar los grupos articulados (brazos, piernas), que sí se animan.
  const headDetails = new THREE.Group();
  torso.add(headDetails);
  const hairMaterial = material(options.hair ?? 0x302832);
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.5),
    hairMaterial,
  );
  hair.position.set(0, 0.8, 0.015);
  headDetails.add(hair);
  // Rizos cortos y desiguales, inspirados en los peinados juveniles de la época.
  for (let i = 0; i < 11; i += 1) {
    const angle = i * 2.4;
    const curl = new THREE.Mesh(
      new THREE.SphereGeometry(0.065 + (i % 3) * 0.008, 8, 6),
      hairMaterial,
    );
    curl.position.set(Math.cos(angle) * 0.17, 0.91 + (i % 3) * 0.022, Math.sin(angle) * 0.16);
    headDetails.add(curl);
  }
  const eyeMaterial = material(0x1c2027);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 5, 4), eyeMaterial);
    eye.position.set(side * 0.075, 0.74, -0.221);
    headDetails.add(eye);
  }

  const leftArm = new THREE.Group();
  const rightArm = new THREE.Group();
  leftArm.position.set(-0.39, 0.31, 0);
  rightArm.position.set(0.39, 0.31, 0);
  leftArm.add(limb(options.jacket ?? 0x354d4f, 0.55, 0.13));
  rightArm.add(limb(options.jacket ?? 0x354d4f, 0.55, 0.13));
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 6), material(skin));
  const rightHand = leftHand.clone();
  leftHand.position.y = -0.58;
  rightHand.position.y = -0.58;
  leftArm.add(leftHand);
  rightArm.add(rightHand);
  torso.add(leftArm, rightArm);

  const leftLeg = new THREE.Group();
  const rightLeg = new THREE.Group();
  leftLeg.position.set(-0.16, -0.47, 0);
  rightLeg.position.set(0.16, -0.47, 0);
  for (const leg of [leftLeg, rightLeg]) {
    const upper = limb(trousers, 0.36, 0.13);
    leg.add(upper);
    const lower = limb(trousers, 0.34, 0.105);
    lower.position.y = -0.51;
    leg.add(lower);
    const shoe = box(0.2, 0.12, 0.31, 0x28272f, new THREE.Vector3(0, -0.69, -0.055));
    leg.add(shoe);
  }
  torso.add(leftLeg, rightLeg);

  // Las partes articuladas se animan por fotograma (brazos, piernas) y la cabeza se expone en
  // `HumanoidRig` para poder girarla: todas quedan fuera del horno, que solo toca el torso.
  for (const articulated of [leftArm, rightArm, leftLeg, rightLeg, head]) {
    articulated.userData.dynamic = true;
  }
  // Se hornea el torso completo (pecho, cintura, cinturón, cuello, cabeza, pelo, rizos y ojos):
  // son estáticos entre sí. Brazos y piernas quedan fuera por sus marcas `dynamic`.
  bakeHumanoidDetails(torso);
  // El modelo se construye a ~2,28 m (un gigante al lado de los coches) y se devuelve a escala
  // real, 1,74 m. Es una escala de raíz: no añade ni una malla ni una llamada de dibujo.
  root.scale.setScalar(HUMANOID_HEIGHT / MODEL_HEIGHT);
  return { root, leftArm, rightArm, leftLeg, rightLeg, head };
}

export function animateHumanoid(
  rig: HumanoidRig,
  phase: number,
  movement: number,
  running: boolean,
  attacking = false,
): void {
  const amplitude = movement > 0.05 ? (running ? 0.78 : 0.44) : 0.025;
  const swing = Math.sin(phase) * amplitude;
  rig.leftLeg.rotation.x = swing;
  rig.rightLeg.rotation.x = -swing;
  rig.leftArm.rotation.x = -swing * 0.82;
  rig.rightArm.rotation.x = swing * 0.82;
  rig.leftArm.rotation.z = 0.04;
  rig.rightArm.rotation.z = -0.04;
  if (attacking) rig.rightArm.rotation.x = -1.8;
  rig.root.position.y = movement > 0.05 ? Math.abs(Math.sin(phase * 2)) * 0.035 : 0;
}
