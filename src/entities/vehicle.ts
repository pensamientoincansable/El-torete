import * as THREE from 'three';
import type { VehicleDefinition, DriverConfig } from '../data/vehicles';
import { buildVehicle, type VehicleDriver, type WheelRig } from './vehicle-model';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import { instantiateVehicleModel, loadVehicleTemplate } from './vehicle-model-cache';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const DRIVER_HIP_HEIGHT = 1.14;

function approach(value: number, target: number, rate: number, delta: number): number {
  return value + (target - value) * (1 - Math.exp(-rate * delta));
}

export class VehicleEntity {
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
  /** Altura de asiento del ancla del conductor, sin el ajuste de techo (para no acumular). */
  private seatHeight = 0;
  /** Altura física del sillín/asiento en el GLB, antes del offset de la cadera del personaje. */
  private seatAnchorY: number | null = null;
  private glbPaintable: THREE.MeshStandardMaterial[] = [];
  private disposed = false;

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
    if (this.driverRig) {
      this.seatHeight = this.driverRig.root.position.y;
      // El personaje del conductor carga en segundo plano: cuando llega, se reaplica la
      // visibilidad (si el jugador ya iba al volante, aparece; si no, sigue oculto).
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
          this.glbPaintable = instance.paintable;
          this.root.add(instance.model);
          if (definition.id !== 'personal-car') this.applyPaint(this.paint);
          this.visual.visible = false;
          if (this.driverRig) {
            this.driverRig.root.removeFromParent();
            this.root.add(this.driverRig.root);
            const bounds = new THREE.Box3().setFromObject(instance.model);
            const size = bounds.getSize(new THREE.Vector3());
            const cfg: DriverConfig = this.definition.driver ?? {};
            const hipHeight = cfg.hipHeight ?? DRIVER_HIP_HEIGHT;
            const seatRatio = this.definition.bodyStyle === 'motorcycle' ? 0.44 : 0.34;
            const seatY = bounds.min.y + size.y * seatRatio;
            const seatX = this.definition.bodyStyle === 'motorcycle' ? 0 : -this.definition.width * 0.17;
            const seatZ = this.definition.bodyStyle === 'motorcycle' ? 0.1 : 0.05;
            this.driverRig.root.position.set(seatX, seatY, seatZ);
            this.driverRig.root.rotation.y = Math.PI; // frente del pasajero hacia el morro (-Z).
            // El ancla de la animación está en la cadera; la cadera se apoya en el sillín, no los
            // pies del rig. Al llegar el esqueleto se recalcula con su escala real.
            this.seatAnchorY = seatY;
            this.seatHeight = seatY - hipHeight * (this.driverRig.character?.root.scale.y ?? 0.5);
            this.driverRig.root.position.y = this.seatHeight;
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
   * En coches con techo el conductor se sienta dentro: la cabeza no sobresale del techo.
   * Solo baja al conductor; los coches sin techo y las motos lo dejan como está.
   *
   * Necesita las **dos** cajas: la del techo del modelo y la del personaje. Si el personaje aún
   * no ha cargado, la caja del conductor sale vacía (min > max) y el ajuste lo mandaría al suelo;
   * el `onReady` aporta esa mitad y vuelve a llamar aquí.
   */
  private seatDriver(): void {
    const driver = this.driverRig;
    if (!driver || !this.glbModel || !driver.character) return;
    const cfg: DriverConfig = this.definition.driver ?? {};
    const hipHeight = cfg.hipHeight ?? DRIVER_HIP_HEIGHT;
    // El punto de anclaje cambia con la escala que eligió el rig de cada vehículo.
    if (this.seatAnchorY !== null) {
      this.seatHeight = this.seatAnchorY - hipHeight * driver.character.root.scale.y;
    }
    // Idempotente: se llama al llegar el GLB y otra vez al cargar el personaje. El desplazamiento
    // se calcula desde la cadera apoyada en el asiento, no se acumula sobre la posición anterior.
    driver.root.position.y = this.seatHeight;
    if (this.definition.driverOpen || this.definition.bodyStyle === 'motorcycle') return;
    this.root.updateMatrixWorld(true);
    const roofY = new THREE.Box3().setFromObject(this.glbModel).max.y;
    const headY = new THREE.Box3().setFromObject(driver.root).max.y;
    if (!Number.isFinite(roofY) || !Number.isFinite(headY)) return;
    const clearance = cfg.headroomClearance ?? 0.12;
    driver.root.position.y += Math.min(0, roofY - clearance - headY);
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
   * El conductor ya no se anima girando brazos de un muñeco de cajas: lleva el clip `sit` de
   * Mixamo, que es la pose de sentado con las manos al volante. Aquí solo se avanza su mezclador
   * (el mismo `update` que usan todos los personajes).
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
      const decel = this.definition.drift?.handbrakeDecel ?? 6.4;
      const next = Math.abs(this.speed) - decel * delta;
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

    const drift = this.definition.drift;
    if (!drift) {
      this.travelYaw = this.root.rotation.y;
    } else {
      // El sentido de marcha sigue al morro con retardo: a más agarre, menos deslizamiento.
      const grip = handbrake ? drift.grip * 0.35 : drift.grip;
      const lag = wrapAngle(this.root.rotation.y - this.travelYaw);
      this.travelYaw = wrapAngle(this.travelYaw + lag * Math.min(1, grip * delta));
    }
    const forwardX = -Math.sin(this.travelYaw);
    const forwardZ = -Math.cos(this.travelYaw);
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
  const built = buildVehicle(definition, true);
  if (!definition.modelUrl) {
    built.group.visible = false;
    return built.group;
  }
  // El tráfico usa exclusivamente modelos GLB versionados; no deja visible el coche low-poly.
  built.visual.visible = false;
  if (built.driver) built.driver.root.visible = true;
  if (typeof window !== 'undefined') {
    void loadVehicleTemplate(definition.modelUrl, definition.modelYaw ?? Math.PI)
      .then((template) => {
        const instance = instantiateVehicleModel(template, definition);
        built.group.add(instance.model);
          if (built.driver) {
            built.driver.root.removeFromParent();
            built.group.add(built.driver.root);
            const bounds = new THREE.Box3().setFromObject(instance.model);
            const size = bounds.getSize(new THREE.Vector3());
            const cfg: DriverConfig = definition.driver ?? {};
            const hipHeight = cfg.hipHeight ?? DRIVER_HIP_HEIGHT;
            const seatRatio = definition.bodyStyle === 'motorcycle' ? 0.44 : 0.34;
            const seatY = bounds.min.y + size.y * seatRatio;
            built.driver.root.position.set(
              definition.bodyStyle === 'motorcycle' ? 0 : -definition.width * 0.17,
              seatY - hipHeight * (built.driver.character?.root.scale.y ?? 0.5),
              definition.bodyStyle === 'motorcycle' ? -0.18 : 0.05,
            );
            built.driver.root.rotation.y = Math.PI;
            built.driver.onReady = () => {
              if (built.driver?.character) {
                built.driver.root.position.y = seatY - hipHeight * built.driver.character.root.scale.y;
              }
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

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
