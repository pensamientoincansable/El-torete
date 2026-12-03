import * as THREE from 'three';

export interface HumanoidRig {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  head: THREE.Mesh;
}

function material(color: number, roughness = 0.92): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });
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
    new THREE.CylinderGeometry(radius * 0.82, radius, length, 7),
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
  const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.255, 1), material(skin));
  head.position.y = 0.73;
  head.scale.set(0.92, 1.08, 0.91);
  head.castShadow = true;
  torso.add(head);
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.5),
    material(options.hair ?? 0x302832),
  );
  hair.position.set(0, 0.8, 0.015);
  torso.add(hair);
  // Rizos cortos y desiguales, inspirados en los peinados juveniles de la época.
  for (let i = 0; i < 11; i += 1) {
    const angle = i * 2.4;
    const curl = new THREE.Mesh(
      new THREE.SphereGeometry(0.065 + (i % 3) * 0.008, 6, 5),
      material(options.hair ?? 0x302832),
    );
    curl.position.set(Math.cos(angle) * 0.17, 0.91 + (i % 3) * 0.022, Math.sin(angle) * 0.16);
    torso.add(curl);
  }
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 5, 4), material(0x1c2027));
    eye.position.set(side * 0.075, 0.74, -0.221);
    torso.add(eye);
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
