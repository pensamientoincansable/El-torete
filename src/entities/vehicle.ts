import * as THREE from 'three';
import type { VehicleDefinition } from '../data/vehicles';
import { createHumanoid, type HumanoidRig } from './humanoid';

type BuiltVehicle = { group: THREE.Group; wheels: THREE.Mesh[]; driver: HumanoidRig | null };

function mat(color: number, roughness = 0.8, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
}

function addBox(
  parent: THREE.Group,
  dimensions: [number, number, number],
  color: number | THREE.Material,
  position: [number, number, number],
): THREE.Mesh {
  const material = typeof color === 'number' ? mat(color) : color;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function buildDriver(group: THREE.Group, width: number, motorcycle: boolean): HumanoidRig {
  const rig = createHumanoid({ jacket: 0x59636a, trousers: 0x34323a, hair: 0x28252b });
  rig.root.scale.setScalar(motorcycle ? 0.49 : 0.56);
  rig.root.position.set(motorcycle ? 0 : -width * 0.16, motorcycle ? 0.2 : 0.08, 0.05);
  rig.root.visible = false;
  rig.leftArm.rotation.x = -1.05;
  rig.rightArm.rotation.x = -1.05;
  rig.leftArm.rotation.z = 0.35;
  rig.rightArm.rotation.z = -0.35;
  rig.leftLeg.rotation.x = 0.18;
  rig.rightLeg.rotation.x = 0.18;
  group.add(rig.root);
  return rig;
}

function buildDetailed(definition: VehicleDefinition, withDriver = true): BuiltVehicle {
  const group = new THREE.Group();
  const wheels: THREE.Mesh[] = [];
  const width = definition.width;
  const length = definition.length;
  const motorcycle = definition.bodyStyle === 'motorcycle';
  const van = definition.bodyStyle === 'van';
  const offroad = definition.bodyStyle === 'offroad';
  const paint = mat(definition.paint, 0.7, 0.06);
  const roofPaint = mat(definition.roof, 0.78, 0.02);
  const glass = mat(0x263d4b, 0.25, 0.15);
  const rubber = mat(0x202126, 0.98);
  const metal = mat(0xaaa99e, 0.42, 0.4);
  const lamp = new THREE.MeshStandardMaterial({
    color: 0xffdfa1,
    emissive: 0x3b2610,
    roughness: 0.35,
  });
  const tailLamp = new THREE.MeshStandardMaterial({
    color: 0xc94042,
    emissive: 0x351012,
    roughness: 0.5,
  });

  if (motorcycle) {
    const wheelRadius = 0.31;
    const wheelGeometry = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.14, 10);
    for (const z of [-length * 0.34, length * 0.34]) {
      const wheel = new THREE.Mesh(wheelGeometry, rubber);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(0, wheelRadius, z);
      wheel.castShadow = true;
      group.add(wheel);
      wheels.push(wheel);
    }
    addBox(group, [0.32, 0.32, 0.68], definition.paint, [0, 0.63, 0]);
    addBox(group, [0.43, 0.19, 0.36], definition.roof, [0, 0.88, -0.04]);
    addBox(group, [0.37, 0.1, 0.4], 0x26252b, [0, 0.91, 0.35]);
    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.61, 7), metal);
    fork.position.set(0, 0.61, -0.51);
    fork.rotation.x = -0.2;
    group.add(fork);
    const handlebar = addBox(group, [0.68, 0.055, 0.06], metal, [0, 0.96, -0.5]);
    handlebar.rotation.z = -0.06;
    const headlight = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), lamp);
    headlight.position.set(0, 0.77, -0.52);
    group.add(headlight);
    const driver = withDriver ? buildDriver(group, width, true) : null;
    return { group, wheels, driver };
  }

  const bodyHeight = van ? 0.92 : offroad ? 0.72 : 0.56;
  const bodyY = van ? 0.65 : 0.49;
  addBox(group, [width, bodyHeight, length], paint, [0, bodyY, 0]);
  addBox(group, [width * 0.94, 0.13, length * 0.83], roofPaint, [
    0,
    bodyY - bodyHeight * 0.38,
    0.02,
  ]);

  if (definition.bodyStyle === 'pickup') {
    addBox(group, [width * 0.82, 0.42, length * 0.42], roofPaint, [0, 0.88, length * 0.25]);
    addBox(group, [0.07, 0.35, length * 0.4], metal, [-width * 0.42, 0.8, length * 0.25]);
    addBox(group, [0.07, 0.35, length * 0.4], metal, [width * 0.42, 0.8, length * 0.25]);
  } else {
    const cabinLength = van
      ? length * 0.62
      : length * (definition.bodyStyle === 'super' ? 0.43 : 0.52);
    const cabinHeight = van
      ? 0.52
      : definition.bodyStyle === 'sport' || definition.bodyStyle === 'super'
        ? 0.47
        : 0.52;
    const cabinZ = van ? -length * 0.05 : length * 0.015;
    addBox(
      group,
      [width * (van ? 0.86 : 0.78), cabinHeight, cabinLength],
      definition.bodyStyle === 'utility' ? roofPaint : paint,
      [0, bodyY + bodyHeight * 0.48 + cabinHeight * 0.42, cabinZ],
    );
    const windowHeight = cabinHeight * 0.53;
    const windowY = bodyY + bodyHeight * 0.48 + cabinHeight * 0.42;
    const frontZ = cabinZ - cabinLength * 0.34;
    const rearZ = cabinZ + cabinLength * 0.34;
    addBox(group, [width * 0.56, windowHeight, 0.035], glass, [0, windowY + 0.015, frontZ]);
    addBox(group, [width * 0.56, windowHeight, 0.035], glass, [0, windowY + 0.015, rearZ]);
    for (const side of [-1, 1]) {
      addBox(group, [0.035, windowHeight, cabinLength * 0.43], glass, [
        side * width * 0.393,
        windowY + 0.015,
        cabinZ,
      ]);
      addBox(group, [0.045, 0.035, 0.13], metal, [side * width * 0.5, 0.54, 0]);
    }
  }

  const wheelRadius = offroad ? 0.39 : 0.31;
  const wheelGeometry = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.19, 9);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeometry, rubber);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * (width * 0.47), wheelRadius, end * length * 0.31);
      wheel.castShadow = true;
      group.add(wheel);
      wheels.push(wheel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.195, 8), metal);
      hub.rotation.z = Math.PI / 2;
      hub.position.copy(wheel.position);
      group.add(hub);
    }
  }

  for (const side of [-1, 1]) {
    addBox(group, [0.24, 0.16, 0.06], lamp, [side * width * 0.31, bodyY, -length * 0.505]);
    addBox(group, [0.22, 0.16, 0.055], tailLamp, [side * width * 0.31, bodyY, length * 0.505]);
  }
  addBox(group, [width * 0.94, 0.11, 0.14], metal, [0, 0.36, -length * 0.51]);
  addBox(group, [width * 0.94, 0.11, 0.14], metal, [0, 0.36, length * 0.51]);
  addBox(group, [width * 0.7, 0.045, 0.02], roofPaint, [0, 0.34, -length * 0.12]);
  const driver = withDriver ? buildDriver(group, width, false) : null;
  return { group, wheels, driver };
}

function buildLowPoly(definition: VehicleDefinition): THREE.Group {
  const group = new THREE.Group();
  addBox(group, [definition.width, 0.54, definition.length], definition.paint, [0, 0.49, 0]);
  addBox(
    group,
    [definition.width * 0.74, 0.36, definition.length * 0.45],
    definition.roof,
    [0, 0.88, 0.02],
  );
  return group;
}

export class VehicleEntity {
  readonly definition: VehicleDefinition;
  readonly root: THREE.LOD;
  readonly wheels: THREE.Mesh[];
  readonly driverRig: HumanoidRig | null;
  speed = 0;
  condition = 1;
  private lastDamageAt = -10;
  private driverPhase = 0;

  constructor(definition: VehicleDefinition, position = definition.spawn) {
    this.definition = definition;
    this.root = new THREE.LOD();
    const detailed = buildDetailed(definition);
    this.wheels = detailed.wheels;
    this.driverRig = detailed.driver;
    this.root.addLevel(detailed.group, 0);
    this.root.addLevel(buildLowPoly(definition), 42);
    this.root.position.set(position.x, 0, position.z);
    this.root.rotation.y = position.yaw;
    this.root.castShadow = true;
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.frustumCulled = true;
      }
    });
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  get yaw(): number {
    return this.root.rotation.y;
  }

  setYaw(yaw: number): void {
    this.root.rotation.y = yaw;
  }

  setDriverActive(active: boolean): void {
    if (this.driverRig) this.driverRig.root.visible = active;
  }

  animateDriver(delta: number, steering: number): void {
    if (!this.driverRig) return;
    this.driverPhase += delta;
    const breathe = Math.sin(this.driverPhase * 4) * 0.025;
    this.driverRig.root.position.y =
      (this.definition.bodyStyle === 'motorcycle' ? 0.2 : 0.08) + breathe;
    this.driverRig.leftArm.rotation.x = -1.05 + breathe;
    this.driverRig.rightArm.rotation.x = -1.05 + breathe;
    this.driverRig.leftArm.rotation.z = 0.34 + steering * 0.1;
    this.driverRig.rightArm.rotation.z = -0.34 + steering * 0.1;
    this.driverRig.leftLeg.rotation.x = 0.18;
    this.driverRig.rightLeg.rotation.x = 0.18;
  }

  drive(
    delta: number,
    throttle: number,
    steering: number,
    handbrake: boolean,
    canMoveTo: (x: number, z: number) => boolean,
  ): { speed: number; collided: boolean } {
    const acceleration = this.definition.acceleration;
    if (Math.abs(throttle) > 0.02) {
      this.speed += throttle * acceleration * delta;
    } else {
      const friction = handbrake ? 4.6 : 1.8;
      this.speed *= Math.max(0, 1 - friction * delta);
    }
    const maximum = throttle < 0 ? this.definition.maxSpeed * 0.42 : this.definition.maxSpeed;
    this.speed = THREE.MathUtils.clamp(this.speed, -maximum * 0.45, maximum);
    if (handbrake) this.speed *= Math.max(0, 1 - 2.1 * delta);

    const speedFactor = Math.min(1, Math.abs(this.speed) / 5);
    this.root.rotation.y -=
      steering * delta * (0.48 + speedFactor * 0.7) * (this.speed < 0 ? -1 : 1);
    const forwardX = -Math.sin(this.root.rotation.y);
    const forwardZ = -Math.cos(this.root.rotation.y);
    const nextX = this.root.position.x + forwardX * this.speed * delta;
    const nextZ = this.root.position.z + forwardZ * this.speed * delta;
    const canX = canMoveTo(nextX, this.root.position.z);
    const canZ = canMoveTo(canX ? nextX : this.root.position.x, nextZ);
    let collided = false;
    if (canX) this.root.position.x = nextX;
    else if (Math.abs(this.speed) > 4) collided = true;
    if (canZ) this.root.position.z = nextZ;
    else if (Math.abs(this.speed) > 4) collided = true;
    if (!canX || !canZ) this.speed *= -0.18;

    const wheelRotation = this.speed * delta * 2.3;
    this.wheels.forEach((wheel) => {
      wheel.rotation.x += wheelRotation;
    });
    return { speed: this.speed, collided };
  }

  takeDamage(time: number, amount: number): boolean {
    if (time - this.lastDamageAt < 1.2) return false;
    this.lastDamageAt = time;
    this.condition = Math.max(0.18, this.condition - amount);
    return true;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  get worldPosition(): THREE.Vector3 {
    return this.root.position;
  }

  dispose(): void {
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
  }
}

export function createTrafficCar(definition: VehicleDefinition): THREE.Group {
  const built = buildDetailed(definition, false);
  return built.group;
}
