import * as THREE from 'three';
import { DEFAULT_CHARACTER, type PlayableCharacter } from '../core/types';
import type { VehicleDefinition } from '../data/vehicles';
import {
  applyDriverPlacement,
  buildVehicle,
  type VehicleDriver,
  type WheelRig,
} from './vehicle-model';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import { instantiateVehicleModel, loadVehicleTemplate } from './vehicle-model-cache';
import { updateWheelRig } from './vehicle-wheels';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
/** Ruedas activas de los vehículos de tráfico creados con `createTrafficCar`. */
const trafficWheels = new WeakMap<THREE.Object3D, WheelRig[]>();
/** Raíz del conductor del tráfico (89k triángulos) para ocultarlo cuando queda lejos. */
const trafficDrivers = new WeakMap<THREE.Object3D, THREE.Object3D>();

function approach(value: number, target: number, rate: number, delta: number): number {
  return value + (target - value) * (1 - Math.exp(-rate * delta));
}

export class VehicleEntity {
  /** Identificador único de esta instancia (ej. `'madrid-1500'`, `'madrid-1500#2'`, `'madrid-1500#t1'`). */
  readonly id: string;
  /** `true` cuando el coche se robó directamente a un transeúnte del tráfico. */
  readonly fromTraffic: boolean;
  readonly definition: VehicleDefinition;
  readonly root = new THREE.Group();
  readonly wheels: WheelRig[];
  readonly driverRig: VehicleDriver | null;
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
  /** Sentido real del movimiento; en coches de derrape puede ir por detrás del morro. */
  private travelYaw = 0;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private elapsed = 0;
  private lastDamageAt = -10;
  private driverActive = false;
  private firstPerson = false;
  private lastThrottle = 0;
  private readonly exhaust: ExhaustEmitterState = { accumulator: 0 };
  private glbModel: THREE.Group | null = null;
  private glbBounds: THREE.Box3 | null = null;
  private glbPaintable: THREE.MeshStandardMaterial[] = [];
  private disposed = false;

  constructor(
    definition: VehicleDefinition,
    position = definition.spawn,
    playerCharacter: PlayableCharacter = DEFAULT_CHARACTER,
    options?: { id?: string; paint?: number; fromTraffic?: boolean },
  ) {
    this.id = options?.id ?? definition.id;
    this.fromTraffic = Boolean(options?.fromTraffic);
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
    this.paint = options?.paint ?? definition.paint;
    // En los coches que puede conducir el jugador, el conductor es el protagonista activo.
    const built = buildVehicle(definition, true, playerCharacter);
    this.root.add(built.group);
    this.wheels = built.wheels;
    this.driverRig = built.driver;
    if (this.driverRig) {
      // El personaje del conductor carga en segundo plano: cuando llega, se recalcula su asiento
      // y se reaplica la visibilidad (si el jugador ya iba al volante, aparece; si no, sigue oculto).
      this.driverRig.onReady = () => {
        this.seatDriver();
        this.applyPerspectiveVisibility();
      };
    }
    this.body = built.body;
    this.visual = built.visual;
    // No presentar la malla low-poly de desarrollo mientras carga el GLB; si falla, no se
    // sustituye por un coche geométrico que contradiga el catálogo texturizado.
    if (definition.modelUrl) this.visual.visible = false;
    this.cockpit = built.cockpit;
    this.eye = built.eye;
    this.root.position.set(position.x, 0, position.z);
    this.root.rotation.y = position.yaw;
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.frustumCulled = true;
    });

    if (definition.modelUrl && typeof window !== 'undefined') {
      loadVehicleTemplate(definition.modelUrl, definition.modelYaw ?? Math.PI)
        .then((template) => {
          if (this.disposed) return;
          const instance = instantiateVehicleModel(template, definition);
          // El modelo se cuelga de la raíz (no del LOD procedural): sobrevive a los cambios de nivel.
          this.glbModel = instance.model;
          this.glbBounds = new THREE.Box3().setFromObject(instance.model);
          this.glbPaintable = instance.paintable;
          if (instance.wheels.length > 0) {
            this.wheels.splice(0, this.wheels.length, ...instance.wheels);
          }
          this.root.add(instance.model);
          if (definition.id !== 'personal-car') this.applyPaint(this.paint);
          this.visual.visible = false;
          if (this.driverRig) {
            this.driverRig.root.removeFromParent();
            this.root.add(this.driverRig.root);
            this.seatDriver();
          }
          this.applyPerspectiveVisibility();
        })
        .catch(() => {
          // Sin modelo, el coche conserva el modelo procedural de respaldo.
        });
    }
  }

  /**
   * Coloca al conductor apoyando la pelvis sobre el asiento/sillín configurado y, en vehículos con
   * techo, limita la escala lo mínimo necesario para que la cabeza no sobresalga del techo real
   * (sin confundir antenas con el techo). Idempotente tanto antes como después de cargar el GLB.
   */
  private seatDriver(): void {
    const driver = this.driverRig;
    if (!driver) return;
    const placement = applyDriverPlacement(driver, this.definition, this.glbBounds);
    if (this.definition.driver?.seatX !== undefined) {
      this.eye.x = placement.seatX;
      this.eye.y = placement.seatY + driver.metrics.eyeAboveSeat * placement.driverScale;
      this.eye.z = placement.seatZ - 0.12;
    }
  }

  setGroundHeight(y: number, snap = false, delta = 1 / 60): void {
    if (snap) {
      this.root.position.y = y;
      return;
    }
    this.root.position.y = approach(this.root.position.y, y, 24, Math.min(delta, 0.1));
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
    this.travelYaw = yaw;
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
    this.visual.visible = !this.firstPerson && !this.glbModel;
    if (this.glbModel) this.glbModel.visible = !this.firstPerson;
    this.cockpit.visible = this.firstPerson;
    if (this.driverRig) this.driverRig.root.visible = this.driverActive && !this.firstPerson;
  }

  /**
   * El conductor reproduce el clip `sit` del modelo que le corresponda (aventurero o reparto).
   * Aquí solo se avanza su mezclador, como con el resto de personajes.
   */
  animateDriver(delta: number): void {
    this.driverRig?.character?.update(delta);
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
    canMoveTo: (x: number, z: number, yaw?: number) => boolean,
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
      const decel = this.definition.drift?.handbrakeDecel ?? 6.4;
      const next = Math.abs(this.speed) - decel * delta;
      this.speed = Math.sign(this.speed) * Math.max(0, next);
    }
    this.speed = THREE.MathUtils.clamp(this.speed, -maximum * 0.38, maximum);

    const speedRatio = Math.min(1, Math.abs(this.speed) / maximum);
    const steeringLock = THREE.MathUtils.lerp(0.64, 0.19, speedRatio);
    const steerAngle = this.steering * steeringLock * (handbrake ? 1.12 : 1);
    const prevYaw = this.root.rotation.y;
    let targetYaw = prevYaw;
    if (Math.abs(this.speed) > 0.12) {
      const wheelBase =
        this.definition.length * (this.definition.bodyStyle === 'motorcycle' ? 0.69 : 0.61);
      targetYaw -= (this.speed / wheelBase) * Math.tan(steerAngle) * (handbrake ? 1.12 : 1) * delta;
    }

    const drift = this.definition.drift;
    if (!drift) {
      this.travelYaw = targetYaw;
    } else {
      // El sentido de marcha sigue al morro con retardo: a más agarre, menos deslizamiento.
      const grip = handbrake ? drift.grip * 0.35 : drift.grip;
      const lag = wrapAngle(targetYaw - this.travelYaw);
      this.travelYaw = wrapAngle(this.travelYaw + lag * Math.min(1, grip * delta));
    }
    const forwardX = -Math.sin(this.travelYaw);
    const forwardZ = -Math.cos(this.travelYaw);
    const beforeX = this.root.position.x;
    const beforeZ = this.root.position.z;
    const totalDx = forwardX * this.speed * delta;
    const totalDz = forwardZ * this.speed * delta;
    const totalDist = Math.hypot(totalDx, totalDz);
    // Subpasos cortos para evitar atravesar vehículos estrechos (p. ej. la Vespa) o bancos a alta velocidad.
    const substeps = Math.max(1, Math.min(10, Math.ceil(totalDist / 0.38)));
    const impactSpeed = Math.abs(this.speed);
    let collided = false;
    let blocked = false;

    for (let s = 1; s <= substeps; s += 1) {
      const stepYaw = prevYaw + ((targetYaw - prevYaw) * s) / substeps;
      const curX = this.root.position.x;
      const curZ = this.root.position.z;
      const curYaw = this.root.rotation.y;
      const stepX = curX + totalDx / substeps;
      const stepZ = curZ + totalDz / substeps;

      if (canMoveTo(stepX, stepZ, stepYaw)) {
        this.root.position.x = stepX;
        this.root.position.z = stepZ;
        this.root.rotation.y = stepYaw;
        continue;
      }

      // Intentar deslizar por un eje manteniendo el giro o, si el giro invade un obstáculo, con el yaw previo.
      const tryYaw = canMoveTo(curX, curZ, stepYaw) ? stepYaw : curYaw;
      const canX = Math.abs(totalDx) > 1e-6 && canMoveTo(stepX, curZ, tryYaw);
      const afterX = canX ? stepX : curX;
      const canZ = Math.abs(totalDz) > 1e-6 && canMoveTo(afterX, stepZ, tryYaw);
      if (canX) this.root.position.x = stepX;
      if (canZ) this.root.position.z = stepZ;
      this.root.rotation.y = tryYaw;

      if (!canX || !canZ) {
        blocked = true;
        if (impactSpeed > 3.5) collided = true;
        if (!canX && !canZ) break;
      }
    }
    if (blocked) {
      this.speed *= -0.16;
      if (!drift) this.travelYaw = this.root.rotation.y;
    }

    const metres = Math.hypot(this.root.position.x - beforeX, this.root.position.z - beforeZ);
    this.fuel = Math.max(0, this.fuel - ((metres / 1000) * this.consumption) / 100);
    updateWheelRig(this.wheels, this.speed * delta, -this.steering * Math.min(0.42, steeringLock));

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
    this.applyPaint(color);
    this.paint = color;
  }

  /** Repinta el modelo GLB (la carrocería de la atlas se tiñe con el color del coche). */
  private applyPaint(color: number): void {
    if (this.definition.id === 'personal-car') return;
    for (const material of this.glbPaintable) material.color.setHex(color);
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
    this.disposed = true;
    if (this.driverRig) {
      this.driverRig.onReady = null;
      this.driverRig.character?.dispose();
      this.driverRig.character = null;
      this.driverRig.root.removeFromParent();
    }
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      // No destruir geometrías compartidas de las plantillas de vehículos o personajes cacheados.
      if (!object.userData.sharedGeometry) geometries.add(object.geometry);
      const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
      objectMaterials.forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((entry) => entry.dispose());
    this.root.removeFromParent();
  }
}

export function createTrafficCar(definition: VehicleDefinition): THREE.Group {
  const built = buildVehicle(definition, true, false);
  if (!definition.modelUrl) {
    built.group.visible = false;
    return built.group;
  }
  // El tráfico usa exclusivamente modelos GLB versionados; no deja visible el coche low-poly
  // ni al conductor flotando mientras se descarga la carrocería.
  built.visual.visible = false;
  if (built.driver) built.driver.root.visible = false;
  if (typeof window !== 'undefined') {
    void loadVehicleTemplate(definition.modelUrl, definition.modelYaw ?? Math.PI)
      .then((template) => {
        const instance = instantiateVehicleModel(template, definition);
        const bounds = new THREE.Box3().setFromObject(instance.model);
        if (instance.wheels.length > 0) trafficWheels.set(built.group, instance.wheels);
        built.group.add(instance.model);
        if (built.driver) {
          built.driver.root.removeFromParent();
          built.group.add(built.driver.root);
          trafficDrivers.set(built.group, built.driver.root);
          applyDriverPlacement(built.driver, definition, bounds);
          built.driver.onReady = () => {
            if (built.driver) applyDriverPlacement(built.driver, definition, bounds);
          };
          built.driver.root.visible = true;
        }
      })
      .catch(() => {
        // No mostrar un vehículo poligonal sustituto si el modelo texturizado no está disponible.
      });
  }
  return built.group;
}

/** Devuelve los pivotes de rueda de un vehículo de tráfico una vez cargado su GLB. */
export function getTrafficWheels(group: THREE.Object3D): readonly WheelRig[] | undefined {
  return trafficWheels.get(group);
}

/** Devuelve la raíz del conductor de un vehículo de tráfico para ocultarlo a distancia. */
export function getTrafficDriver(group: THREE.Object3D): THREE.Object3D | undefined {
  return trafficDrivers.get(group);
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
