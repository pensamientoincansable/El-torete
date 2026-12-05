import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { VehicleDefinition } from '../data/vehicles';
import type { HumanoidRig } from './humanoid';
import { buildVehicle, type WheelRig } from './vehicle-model';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function approach(value: number, target: number, rate: number, delta: number): number {
  return value + (target - value) * (1 - Math.exp(-rate * delta));
}

export class VehicleEntity {
  readonly definition: VehicleDefinition;
  readonly root = new THREE.Group();
  readonly wheels: WheelRig[];
  readonly driverRig: HumanoidRig | null;
  private readonly body: THREE.Group;
  private readonly visual: THREE.LOD;
  private readonly cockpit: THREE.Group;
  private readonly eye: THREE.Vector3;
  speed = 0;
  condition = 1;
  fuel: number;
  readonly fuelCapacity: number;
  readonly consumption: number;
  tuned = false;
  paint: number;
  private steering = 0;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private elapsed = 0;
  private lastDamageAt = -10;
  private driverPhase = 0;
  private driverActive = false;
  private firstPerson = false;
  private lastThrottle = 0;
  private readonly exhaust: ExhaustEmitterState = { accumulator: 0 };

  constructor(definition: VehicleDefinition, position = definition.spawn) {
    this.definition = definition;
    this.fuelCapacity =
      definition.bodyStyle === 'motorcycle'
        ? 15
        : definition.bodyStyle === 'van' || definition.bodyStyle === 'offroad'
          ? 65
          : 50;
    this.consumption =
      definition.bodyStyle === 'motorcycle'
        ? 4
        : definition.bodyStyle === 'van' || definition.bodyStyle === 'offroad'
          ? 11
          : definition.bodyStyle === 'sport' || definition.bodyStyle === 'super'
            ? 12
            : 8;
    this.fuel = this.fuelCapacity * 0.45;
    this.paint = definition.paint;
    const built = buildVehicle(definition);
    this.root.add(built.group);
    this.wheels = built.wheels;
    this.driverRig = built.driver;
    this.body = built.body;
    this.visual = built.visual;
    this.cockpit = built.cockpit;
    this.eye = built.eye;
    this.root.position.set(position.x, 0, position.z);
    this.root.rotation.y = position.yaw;
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.frustumCulled = true;
    });

    if (
      definition.modelUrl &&
      typeof window !== 'undefined' &&
      typeof window.location?.origin === 'string'
    ) {
      const loader = new GLTFLoader();
      const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
      const url = `${base}${definition.modelUrl}`;
      loader.load(
        url,
        (gltf) => {
          const model = gltf.scene;
          // El GLB viene modelado con el morro hacia +Z, pero la física y los modelos
          // procedurales avanzan hacia -Z: sin este giro el coche "acelera" marcha atrás.
          model.rotation.y = Math.PI;
          const box = new THREE.Box3().setFromObject(model);
          const size = new THREE.Vector3();
          box.getSize(size);
          const maxHoriz = Math.max(size.x, size.z, 0.001);
          const scale = definition.length / maxHoriz;
          model.scale.setScalar(scale);

          // Recompute bounds after scaling to center X/Z and rest on Y=0
          const scaledBox = new THREE.Box3().setFromObject(model);
          const center = new THREE.Vector3();
          scaledBox.getCenter(center);
          model.position.set(-center.x, -scaledBox.min.y, -center.z);
          model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              child.frustumCulled = true;
            }
          });

          // Replace procedural visual with the loaded GLB model
          this.visual.clear();
          this.visual.add(model);

          // Fit driver rig cleanly into the driver's seat facing forward (+Z)
          if (this.driverRig) {
            this.driverRig.root.position.set(-0.34, 0.42, 0.05);
            this.driverRig.root.rotation.set(0, 0, 0);
            this.driverRig.root.scale.setScalar(0.88);
          }
        },
        undefined,
        () => {
          // Keep procedural fallback if GLB fails to load
        },
      );
    }
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  get yaw(): number {
    return this.root.rotation.y;
  }

  get steeringAmount(): number {
    return this.steering;
  }

  setYaw(yaw: number): void {
    this.root.rotation.y = yaw;
  }

  setDriverActive(active: boolean): void {
    this.driverActive = active;
    this.applyPerspectiveVisibility();
  }

  setFirstPerson(active: boolean): void {
    if (this.firstPerson === active) return;
    this.firstPerson = active;
    this.applyPerspectiveVisibility();
  }

  firstPersonPosition(target: THREE.Vector3): THREE.Vector3 {
    return target.copy(this.eye).applyAxisAngle(WORLD_UP, this.yaw).add(this.root.position);
  }

  private applyPerspectiveVisibility(): void {
    this.visual.visible = !this.firstPerson;
    this.cockpit.visible = this.firstPerson;
    if (this.driverRig) this.driverRig.root.visible = this.driverActive && !this.firstPerson;
  }

  animateDriver(delta: number, steering: number): void {
    if (!this.driverRig) return;
    this.driverPhase += delta;
    const breathe = Math.sin(this.driverPhase * 4) * 0.018;
    this.driverRig.leftArm.rotation.x = -1.08 + breathe;
    this.driverRig.rightArm.rotation.x = -1.08 + breathe;
    this.driverRig.leftArm.rotation.z = 0.34 + steering * 0.16;
    this.driverRig.rightArm.rotation.z = -0.34 + steering * 0.16;
    this.driverRig.leftLeg.rotation.x = 0.28;
    this.driverRig.rightLeg.rotation.x = 0.28;
  }

  /**
   * Conducción arcade con transferencia de peso: frena al invertir el mando,
   * no gira sobre sí mismo y reduce el ángulo de dirección a alta velocidad.
   */
  drive(
    delta: number,
    throttle: number,
    steering: number,
    handbrake: boolean,
    canMoveTo: (x: number, z: number) => boolean,
  ): { speed: number; collided: boolean } {
    this.elapsed += delta;
    const steerTarget = THREE.MathUtils.clamp(steering, -1, 1);
    this.steering = approach(
      this.steering,
      steerTarget,
      Math.abs(steerTarget) > Math.abs(this.steering) ? 8.5 : 11,
      delta,
    );

    if (this.fuel <= 0) throttle = 0;
    this.lastThrottle = throttle;
    const maximum = this.definition.maxSpeed * (this.tuned ? 1.08 : 1);
    const reversing = throttle < -0.02 && this.speed > 0.4;
    const accelerating = throttle > 0.02 && this.speed < -0.4;
    if (Math.abs(throttle) > 0.02) {
      const braking = reversing || accelerating;
      this.speed += throttle * this.definition.acceleration * (braking ? 2.15 : 1) * delta;
      const drag = 0.07 + this.speed * this.speed * 0.0018;
      this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), drag * delta);
    } else {
      const rolling = 0.65 + Math.abs(this.speed) * 0.055;
      const next = Math.abs(this.speed) - rolling * delta;
      this.speed = Math.sign(this.speed) * Math.max(0, next);
    }
    if (handbrake) {
      const next = Math.abs(this.speed) - 6.4 * delta;
      this.speed = Math.sign(this.speed) * Math.max(0, next);
    }
    this.speed = THREE.MathUtils.clamp(this.speed, -maximum * 0.38, maximum);

    const speedRatio = Math.min(1, Math.abs(this.speed) / maximum);
    const steeringLock = THREE.MathUtils.lerp(0.64, 0.19, speedRatio);
    const steerAngle = this.steering * steeringLock * (handbrake ? 1.12 : 1);
    if (Math.abs(this.speed) > 0.12) {
      const wheelBase =
        this.definition.length * (this.definition.bodyStyle === 'motorcycle' ? 0.69 : 0.61);
      this.root.rotation.y -=
        (this.speed / wheelBase) * Math.tan(steerAngle) * (handbrake ? 1.12 : 1) * delta;
    }

    const forwardX = -Math.sin(this.root.rotation.y);
    const forwardZ = -Math.cos(this.root.rotation.y);
    const beforeX = this.root.position.x;
    const beforeZ = this.root.position.z;
    const nextX = this.root.position.x + forwardX * this.speed * delta;
    const nextZ = this.root.position.z + forwardZ * this.speed * delta;
    const canX = canMoveTo(nextX, this.root.position.z);
    const canZ = canMoveTo(canX ? nextX : this.root.position.x, nextZ);
    const impactSpeed = Math.abs(this.speed);
    let collided = false;
    if (canX) this.root.position.x = nextX;
    else if (impactSpeed > 3.5) collided = true;
    if (canZ) this.root.position.z = nextZ;
    else if (impactSpeed > 3.5) collided = true;
    if (!canX || !canZ) this.speed *= -0.16;

    const metres = Math.hypot(this.root.position.x - beforeX, this.root.position.z - beforeZ);
    this.fuel = Math.max(0, this.fuel - ((metres / 1000) * this.consumption) / 100);
    for (const wheel of this.wheels) {
      wheel.spinner.rotation.x -= (this.speed * delta) / wheel.radius;
      if (wheel.front) wheel.pivot.rotation.y = -this.steering * Math.min(0.5, steeringLock);
    }

    const motorcycle = this.definition.bodyStyle === 'motorcycle';
    const rollTarget =
      -this.steering * speedRatio * (motorcycle ? 0.2 : 0.055) +
      Math.sin(this.elapsed * 1.7) * speedRatio * 0.006;
    this.bodyRoll = approach(this.bodyRoll, rollTarget, 6, delta);
    const pitchTarget = THREE.MathUtils.clamp(
      throttle * this.definition.acceleration * 0.0025 -
        (handbrake ? Math.sign(this.speed) * 0.025 : 0),
      -0.035,
      0.04,
    );
    this.bodyPitch = approach(this.bodyPitch, pitchTarget, 4.5, delta);
    this.body.rotation.z = this.bodyRoll;
    this.body.rotation.x = this.bodyPitch;
    return { speed: this.speed, collided };
  }

  /** Humo del escape mientras el motor está en marcha (hay conductor, gasolina y el coche no está destruido). */
  updateExhaust(delta: number, smoke: ExhaustSmokeSystem): void {
    if (!this.driverActive || this.fuel <= 0 || this.condition <= 0 || !this.root.visible) {
      this.exhaust.accumulator = 0;
      return;
    }
    smoke.emitVehicle(
      this.definition,
      this.root.position.x,
      this.root.position.z,
      this.root.rotation.y,
      this.lastThrottle,
      this.speed,
      delta,
      this.exhaust,
    );
  }

  setPaint(color: number): void {
    const previous = this.paint;
    this.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial && material.color.getHex() === previous)
          material.color.setHex(color);
      }
    });
    this.paint = color;
  }

  takeDamage(time: number, amount: number): boolean {
    if (time - this.lastDamageAt < 1.2) return false;
    this.lastDamageAt = time;
    this.condition = Math.max(0, this.condition - amount);
    return true;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  get worldPosition(): THREE.Vector3 {
    return this.root.position;
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
      objectMaterials.forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((entry) => entry.dispose());
  }
}

export function createTrafficCar(definition: VehicleDefinition): THREE.Group {
  return buildVehicle(definition, false).group;
}
