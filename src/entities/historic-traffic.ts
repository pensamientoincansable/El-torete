import * as THREE from 'three';
import {
  circleObbGap,
  circleObbPush,
  obbGap,
  vehicleForward,
  vehicleLocalZ,
  type PushVector2D,
} from '../core/collision-2d';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { VEHICLES, vehicleSurfaceHeight, type VehicleDefinition } from '../data/vehicles';
import { createTrafficCar, getTrafficDriver, getTrafficWheels } from './vehicle';
import { updateWheelRig } from './vehicle-wheels';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import { LANE_OFFSET, RING, ROUNDABOUTS } from '../scenes/city-layout';
import type { GroundHeightSampler } from '../scenes/ground-height';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

export { obbGap };

const BRAKE = 9.5;
const ACCELERATION = 3.0;
const SAFE_GAP = 3.2;
const SPAWN_MIN_GAP = 18;
const SMOKE_RANGE = 58;
const AGENT_COUNT = 12;
const RESPAWN_SECONDS = 24;
const RESPAWN_MIN_PLAYER_DIST = 58;
const LOOKAHEAD_STEPS = [1.2, 2.8, 4.6, 6.6, 8.8];
const HARD_MIN_OBB_GAP = 0.28;
const DEADLOCK_SECONDS = 4.5;

/**
 * Anchura mínima de calzada para el tráfico de doble sentido: con coches de hasta 2,24 m de
 * ancho, solo las avenidas de ≥ 8 m (`offset = 2,0–2,2 m`, separación entre ejes de 4,0–4,4 m)
 * permiten que dos vehículos se crucen con holgura sin rozarse ni bloquearse.
 */
export const TRAFFIC_MIN_STREET_WIDTH = 7.5;

export interface TrafficObstacle {
  x: number;
  z: number;
  radius: number;
  /** Si el obstáculo es un vehículo, sus dimensiones orientadas permiten evitarlo con SAT OBB. */
  yaw?: number;
  length?: number;
  width?: number;
}

export interface TrafficVehicleInfo {
  id: number;
  definition: VehicleDefinition;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  distance: number;
}

interface RouteLane {
  id: string;
  points: Array<{ x: number; z: number; signal?: { x: number; z: number } }>;
  /** Longitud precalculada de cada segmento `i -> i + 1` para muestrear sin `Math.hypot` extra. */
  lengths: number[];
}

interface VehicleAgent {
  id: number;
  group: THREE.Group;
  definition: VehicleDefinition;
  lane: RouteLane;
  segment: number;
  progress: number;
  speed: number;
  cruise: number;
  steer: number;
  active: boolean;
  /** `true` mientras el jugador fuerza este coche para que permanezca detenido. */
  held: boolean;
  /** Cuenta atrás tras ser robado por el jugador hasta reaparecer lejos. */
  respawnTimer: number;
  /** Segundos bloqueado por otro vehículo (no cuenta paradas por semáforo ni jugador). */
  stuckTimer: number;
  x: number;
  z: number;
  fx: number;
  fz: number;
  exhaust: ExhaustEmitterState;
}

/**
 * Orientación `rotation.y` para un vehículo cuyo frente local apunta a `-Z`
 * (`forward = (-sin yaw, -cos yaw)`), coherente con `VehicleEntity.drive`, `police.root` y los
 * modelos GLB. Usar `atan2(fx, fz)` giraría 180° el coche y el conductor (marcha atrás).
 */
export function headingYaw(fx: number, fz: number): number {
  return Math.atan2(-fx, -fz);
}

// El desplazamiento se aplica una sola vez, antes de interpolar el recorrido cerrado.
// Circulación por la derecha (normativa española): en XZ (+Y arriba) la derecha de un vector
// de ángulo `θ` es `θ + π/2`, y las rotondas se rodean en sentido antihorario (`arc <= 0`).
export function trafficLane(route: (typeof MADRID_STREETS)[number]): RouteLane {
  const ids = [...route.points, ...route.points.slice(1, -1).reverse()];
  const points: RouteLane['points'] = [];
  const offset = Math.min(LANE_OFFSET, route.width / 4);
  for (let i = 0; i < ids.length; i++) {
    const center = streetJunction(ids[i]);
    const previous = streetJunction(ids[(i + ids.length - 1) % ids.length]);
    const next = streetJunction(ids[(i + 1) % ids.length]);
    const ring = ROUNDABOUTS.some((r) => r.x === center.x && r.z === center.z);
    const radius = ring ? RING.lane : offset;
    const approach = Math.acos(offset / radius);
    const start = Math.atan2(center.z - previous.z, center.x - previous.x) + Math.PI / 2 + approach;
    const end = Math.atan2(next.z - center.z, next.x - center.x) + Math.PI / 2 - approach;
    const turn = Math.atan2(Math.sin(end - start), Math.cos(end - start));
    const arc = ring ? (turn > 0 ? turn - 2 * Math.PI : turn) : previous === next ? -Math.PI : turn;
    const steps = Math.ceil((Math.abs(arc) * radius) / 0.65);
    for (let j = 0; j <= steps; j++) {
      const angle = start + (arc * j) / (steps || 1);
      points.push({
        x: center.x + radius * Math.cos(angle),
        z: center.z + radius * Math.sin(angle),
        signal: j === 0 && center.signal ? center : undefined,
      });
    }
  }
  points.push(points[0]);
  const lengths = new Array<number>(Math.max(0, points.length - 1));
  for (let i = 0; i < lengths.length; i += 1) {
    lengths[i] = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].z - points[i].z);
  }
  return { id: route.id, points, lengths };
}

interface Pose {
  x: number;
  z: number;
  fx: number;
  fz: number;
  segment: number;
  progress: number;
}

/** Muestrea la posición y dirección sobre `lane` avanzando `distance` metros desde `(segment, progress)`. */
function sampleLane(
  lane: RouteLane,
  startSegment: number,
  startProgress: number,
  distance: number,
  out: Pose,
): void {
  const count = lane.lengths.length;
  let segment = ((startSegment % count) + count) % count;
  let progress = startProgress + distance;
  let guard = 0;
  while (progress >= lane.lengths[segment] && guard < count) {
    progress -= lane.lengths[segment];
    segment = (segment + 1) % count;
    guard += 1;
  }
  const len = lane.lengths[segment] || 1;
  const a = lane.points[segment];
  const b = lane.points[segment + 1];
  const t = Math.max(0, Math.min(1, progress / len));
  out.x = a.x + (b.x - a.x) * t;
  out.z = a.z + (b.z - a.z) * t;
  out.fx = (b.x - a.x) / len;
  out.fz = (b.z - a.z) / len;
  out.segment = segment;
  out.progress = Math.max(0, progress);
}

/** Tráfico sobre las avenidas del plan urbano, con detención en cruces y sin colisiones OBB. */
export class HistoricTrafficSystem {
  readonly root = new THREE.Group();
  private readonly agents: VehicleAgent[] = [];
  private density = 0.5;
  private activeCount = -1;
  private relocateTick = 1;
  private readonly probe: Pose = { x: 0, z: 0, fx: 0, fz: 1, segment: 0, progress: 0 };
  private readonly otherProbe: Pose = { x: 0, z: 0, fx: 0, fz: 1, segment: 0, progress: 0 };
  private readonly nextPose: Pose = { x: 0, z: 0, fx: 0, fz: 1, segment: 0, progress: 0 };

  constructor(
    private readonly signals: TrafficSignalSystem,
    private readonly groundHeightAt: GroundHeightSampler = () => 0,
  ) {
    const eligible = MADRID_STREETS.filter((street) => street.width >= TRAFFIC_MIN_STREET_WIDTH);
    const lanes = (eligible.length > 0 ? eligible : MADRID_STREETS).map(trafficLane);
    for (let i = 0; i < AGENT_COUNT; i += 1) {
      const lane = lanes[i % lanes.length];
      const definition = VEHICLES[i % VEHICLES.length];
      const group = createTrafficCar(definition);
      const cruise = 4.6 + (i % 4) * 0.7;
      const agent: VehicleAgent = {
        id: i,
        group,
        definition,
        lane,
        segment: 0,
        progress: 0,
        speed: cruise * 0.65,
        cruise,
        steer: 0,
        active: true,
        held: false,
        respawnTimer: 0,
        stuckTimer: 0,
        x: 0,
        z: 0,
        fx: 0,
        fz: 1,
        exhaust: { accumulator: 0 },
      };
      this.placeOnFreeSegment(agent, i, undefined);
      this.sync(agent);
      this.root.add(group);
      this.agents.push(agent);
    }
    this.setDensity(0.5);
  }

  /** Coloca un agente en el segmento más despejado de su avenida (lejos de otros y de `near`). */
  private placeOnFreeSegment(
    agent: VehicleAgent,
    seed: number,
    near?: { x: number; z: number },
    minPlayerDist = 0,
  ): boolean {
    const count = agent.lane.lengths.length;
    const start = Math.abs(seed * Math.max(7, Math.floor(count / 5))) % count;
    let bestSegment = -1;
    let bestClearance = -Infinity;

    for (let step = 0; step < count; step += 1) {
      const seg = (start + step) % count;
      const a = agent.lane.points[seg];
      const b = agent.lane.points[seg + 1];
      const len = agent.lane.lengths[seg];
      if (len < 0.45 || a.signal || b.signal) continue;
      const x = a.x;
      const z = a.z;
      const fx = (b.x - a.x) / len;
      const fz = (b.z - a.z) / len;
      if (near && minPlayerDist > 0 && Math.hypot(x - near.x, z - near.z) < minPlayerDist) {
        continue;
      }
      // Evitar aparecer justo en medio de una rotonda.
      const inRoundabout = ROUNDABOUTS.some(
        (rb) => Math.hypot(x - rb.x, z - rb.z) < RING.outer + 2.0,
      );
      if (inRoundabout) continue;

      let minGap = Infinity;
      let minDist = Infinity;
      for (const other of this.agents) {
        if (other === agent || !other.active) continue;
        const dist = Math.hypot(x - other.x, z - other.z);
        if (dist < minDist) minDist = dist;
        if (dist < 14) {
          const gap = obbGap(
            x,
            z,
            fx,
            fz,
            agent.definition.length,
            agent.definition.width,
            other.x,
            other.z,
            other.fx,
            other.fz,
            other.definition.length,
            other.definition.width,
          );
          if (gap < minGap) minGap = gap;
        }
      }
      if (minDist >= SPAWN_MIN_GAP && minGap >= 2.5) {
        agent.segment = seg;
        agent.progress = 0;
        agent.x = x;
        agent.z = z;
        agent.fx = fx;
        agent.fz = fz;
        agent.stuckTimer = 0;
        return true;
      }
      if (minGap >= 1.5 && minDist > bestClearance) {
        bestClearance = minDist;
        bestSegment = seg;
      }
    }

    if (bestSegment >= 0) {
      sampleLane(agent.lane, bestSegment, 0, 0, this.probe);
      agent.segment = bestSegment;
      agent.progress = 0;
      agent.x = this.probe.x;
      agent.z = this.probe.z;
      agent.fx = this.probe.fx;
      agent.fz = this.probe.fz;
      agent.stuckTimer = 0;
      return true;
    }
    return false;
  }

  private desiredCount(): number {
    return this.density <= 0
      ? 0
      : Math.max(1, Math.min(this.agents.length, Math.round(this.agents.length * this.density)));
  }

  setDensity(density: number): void {
    this.density = THREE.MathUtils.clamp(density, 0, 1);
    const active = this.desiredCount();
    if (active === this.activeCount) return;
    this.activeCount = active;
    this.agents.forEach((agent, index) => {
      const shouldBeActive = index < active && agent.respawnTimer <= 0;
      if (shouldBeActive && !agent.active) {
        agent.active = this.placeOnFreeSegment(agent, index + 3, undefined);
        agent.speed = agent.cruise * 0.5;
        agent.held = false;
        this.sync(agent);
      } else if (!shouldBeActive) {
        agent.active = false;
        agent.held = false;
      }
      agent.group.visible = agent.active;
    });
  }

  /** Devuelve el vehículo de tráfico más cercano que pueda ser forzado por el jugador. */
  nearest(x: number, z: number, maxDistance: number, maxSpeed = 8.5): TrafficVehicleInfo | null {
    let best: TrafficVehicleInfo | null = null;
    for (const agent of this.agents) {
      if (!agent.active || agent.speed > maxSpeed) continue;
      const distance = Math.hypot(agent.x - x, agent.z - z);
      if (distance > maxDistance) continue;
      if (!best || distance < best.distance) {
        best = {
          id: agent.id,
          definition: agent.definition,
          x: agent.x,
          z: agent.z,
          yaw: headingYaw(agent.fx, agent.fz),
          speed: agent.speed,
          distance,
        };
      }
    }
    return best;
  }

  /** Detiene temporalmente un coche del tráfico mientras el jugador intenta forzarlo. */
  setHeld(id: number, held: boolean): void {
    const agent = this.agents[id];
    if (!agent) return;
    agent.held = held && agent.active;
    if (agent.held) agent.speed = 0;
  }

  /**
   * Retira un coche del tráfico al ser robado por el jugador y programa su reaparición futura
   * lejos de la vista para mantener viva la circulación.
   */
  hijack(id: number): TrafficVehicleInfo | null {
    const agent = this.agents[id];
    if (!agent || !agent.active) return null;
    const info: TrafficVehicleInfo = {
      id: agent.id,
      definition: agent.definition,
      x: agent.x,
      z: agent.z,
      yaw: headingYaw(agent.fx, agent.fz),
      speed: agent.speed,
      distance: 0,
    };
    agent.active = false;
    agent.held = false;
    agent.speed = 0;
    agent.stuckTimer = 0;
    agent.respawnTimer = RESPAWN_SECONDS;
    agent.group.visible = false;
    const driver = getTrafficDriver(agent.group);
    if (driver) driver.visible = false;
    return info;
  }

  update(
    delta: number,
    smoke?: ExhaustSmokeSystem,
    near?: { x: number; z: number },
    maxDistance = Infinity,
    driverMaxDistance = Infinity,
    obstacles?: readonly TrafficObstacle[],
  ): void {
    const dt = Math.min(delta, 0.05);
    const maxDistSq = Number.isFinite(maxDistance) ? maxDistance * maxDistance : Infinity;
    const driverDistSq = Number.isFinite(driverMaxDistance)
      ? driverMaxDistance * driverMaxDistance
      : Infinity;
    const desired = this.desiredCount();

    for (const agent of this.agents) {
      if (agent.respawnTimer > 0) {
        agent.respawnTimer = Math.max(0, agent.respawnTimer - dt);
        if (agent.respawnTimer === 0 && agent.id < desired) {
          const placed = this.placeOnFreeSegment(
            agent,
            agent.id + Math.floor(Math.random() * 11),
            near,
            near ? RESPAWN_MIN_PLAYER_DIST : 0,
          );
          if (placed) {
            agent.active = true;
            agent.speed = agent.cruise * 0.5;
            this.sync(agent);
          } else {
            agent.respawnTimer = 4;
          }
        }
      }
      if (!agent.active) {
        agent.group.visible = false;
        continue;
      }

      const targetSpeed = agent.held ? 0 : this.targetSpeed(agent, obstacles);
      const blockedByObstacle =
        !agent.held &&
        Boolean(obstacles && obstacles.length > 0 && this.obstacleAhead(agent, obstacles) < 0.25);

      if (targetSpeed < agent.speed) {
        agent.speed = Math.max(targetSpeed, agent.speed - BRAKE * dt);
      } else {
        agent.speed = Math.min(targetSpeed, agent.speed + ACCELERATION * dt);
      }

      const prevFx = agent.fx;
      const prevFz = agent.fz;
      const step = agent.speed * dt;
      let moved = 0;
      if (step > 1e-5) {
        sampleLane(agent.lane, agent.segment, agent.progress, step, this.nextPose);
        if (this.wouldCollide(agent, this.nextPose, obstacles)) {
          agent.speed = 0;
        } else {
          agent.segment = this.nextPose.segment;
          agent.progress = this.nextPose.progress;
          agent.x = this.nextPose.x;
          agent.z = this.nextPose.z;
          agent.fx = this.nextPose.fx;
          agent.fz = this.nextPose.fz;
          moved = step;
        }
      }

      const stoppedByTraffic =
        !agent.held && agent.speed < 0.12 && !this.redAhead(agent) && !blockedByObstacle;
      if (stoppedByTraffic) {
        agent.stuckTimer += dt;
        if (agent.stuckTimer >= DEADLOCK_SECONDS) {
          // Desempate de seguridad: recoloca al vehículo atascado (preferiblemente lejos de `near`)
          // para que el otro recupere el paso sin penetrar nunca.
          const canRelocate =
            !near || Math.hypot(agent.x - near.x, agent.z - near.z) > 42 || agent.stuckTimer >= 10;
          if (
            canRelocate &&
            this.placeOnFreeSegment(agent, agent.id + this.relocateTick++, near, near ? 48 : 0)
          ) {
            agent.speed = agent.cruise * 0.4;
          }
        }
      } else {
        agent.stuckTimer = 0;
      }

      const yawDelta = Math.atan2(
        prevFz * agent.fx - prevFx * agent.fz,
        prevFx * agent.fx + prevFz * agent.fz,
      );
      const targetSteer = dt > 1e-4 ? THREE.MathUtils.clamp((yawDelta / dt) * 0.45, -0.5, 0.5) : 0;
      agent.steer += (targetSteer - agent.steer) * (1 - Math.exp(-8 * dt));
      this.sync(agent);

      const distSq = near ? (agent.x - near.x) ** 2 + (agent.z - near.z) ** 2 : 0;
      const visible = distSq <= maxDistSq;
      agent.group.visible = visible;
      const driver = getTrafficDriver(agent.group);
      if (driver) driver.visible = visible && distSq <= driverDistSq;

      if (visible) {
        const wheels = getTrafficWheels(agent.group);
        if (wheels && wheels.length > 0) updateWheelRig(wheels, moved, agent.steer);
      }
      if (smoke && visible && (!near || distSq < SMOKE_RANGE * SMOKE_RANGE)) {
        smoke.emitVehicle(
          agent.definition,
          agent.x,
          agent.z,
          headingYaw(agent.fx, agent.fz),
          targetSpeed > agent.speed + 0.15 ? 0.55 : 0.08,
          agent.speed,
          dt,
          agent.exhaust,
        );
      }
    }
  }

  private redAhead(agent: VehicleAgent): boolean {
    const { points, lengths } = agent.lane;
    const count = lengths.length;
    const remaining = 9.5;
    let seg = agent.segment;
    let dist = -agent.progress;
    for (let guard = 0; guard < 24 && dist < remaining; guard += 1) {
      const nextIndex = (seg + 1) % count;
      dist += lengths[seg];
      const signal = points[nextIndex].signal;
      if (signal && dist >= 1.2 && dist <= remaining) {
        const a = points[seg];
        const b = points[nextIndex];
        const axis: 'x' | 'z' = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z) ? 'x' : 'z';
        return this.signals.phase(signal.x, signal.z, axis) === 'red';
      }
      seg = nextIndex;
    }
    return false;
  }

  private obstacleGap(
    x: number,
    z: number,
    fx: number,
    fz: number,
    length: number,
    width: number,
    obs: TrafficObstacle,
  ): number {
    if (obs.yaw !== undefined && obs.length !== undefined && obs.width !== undefined) {
      const { fx: ofx, fz: ofz } = vehicleForward(obs.yaw);
      return obbGap(x, z, fx, fz, length, width, obs.x, obs.z, ofx, ofz, obs.length, obs.width);
    }
    return circleObbGap(obs.x, obs.z, obs.radius, x, z, fx, fz, length, width);
  }

  private obstacleAhead(agent: VehicleAgent, obstacles: readonly TrafficObstacle[]): number {
    const aLen = agent.definition.length;
    const aWid = agent.definition.width;
    const halfLen = aLen * 0.5;
    const padWid = aWid + 0.36;
    let limit = agent.cruise;
    for (let i = 0; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      const dx = obs.x - agent.x;
      const dz = obs.z - agent.z;
      const maxExtent =
        obs.length !== undefined && obs.width !== undefined
          ? Math.hypot(obs.length, obs.width) * 0.5
          : obs.radius;
      const forward = dx * agent.fx + dz * agent.fz;
      if (forward <= -halfLen * 0.5 || forward > halfLen + maxExtent + 9.0) continue;
      if (dx * dx + dz * dz > (halfLen + maxExtent + 9.5) ** 2) continue;

      const gapNow = this.obstacleGap(agent.x, agent.z, agent.fx, agent.fz, aLen, aWid, obs);
      if (gapNow <= 1.2 && forward > 0) return 0;

      for (let s = 0; s < LOOKAHEAD_STEPS.length; s += 1) {
        const d = LOOKAHEAD_STEPS[s];
        sampleLane(agent.lane, agent.segment, agent.progress, d, this.probe);
        const gap = this.obstacleGap(
          this.probe.x,
          this.probe.z,
          this.probe.fx,
          this.probe.fz,
          aLen + 0.55,
          padWid,
          obs,
        );
        if (gap < 0) {
          if (d <= 2.8) return 0;
          limit = Math.min(limit, agent.cruise * Math.max(0, (d - 2.4) / 6.2));
          break;
        }
      }
    }
    return limit;
  }

  private targetSpeed(agent: VehicleAgent, obstacles?: readonly TrafficObstacle[]): number {
    let limit = agent.cruise;
    if (this.redAhead(agent)) limit = 0;
    if (obstacles && obstacles.length > 0 && limit > 0) {
      limit = Math.min(limit, this.obstacleAhead(agent, obstacles));
    }
    if (limit <= 0) return 0;

    const aLen = agent.definition.length;
    const aWid = agent.definition.width;
    const padLen = aLen + 0.85;
    const padWid = aWid + 0.42;

    for (const other of this.agents) {
      if (other === agent || !other.active) continue;
      const dx = other.x - agent.x;
      const dz = other.z - agent.z;
      if (dx * dx + dz * dz > 20 * 20) continue;

      const bLen = other.definition.length;
      const bWid = other.definition.width;
      const headingDot = agent.fx * other.fx + agent.fz * other.fz;
      const forward = dx * agent.fx + dz * agent.fz;

      // 1. Mismo sentido en el mismo carril: mantener distancia de seguridad.
      if (headingDot > 0.5 && forward > 0) {
        const lateral = Math.abs(-dx * agent.fz + dz * agent.fx);
        if (lateral < (aWid + bWid) * 0.5 + 0.45) {
          const gap = forward - (aLen + bLen) * 0.5;
          if (gap <= 1.35) return 0;
          if (gap < SAFE_GAP + 4.0) {
            const match = other.speed + Math.max(0, (gap - 1.35) * 0.9);
            limit = Math.min(limit, match);
          }
          continue;
        }
      }

      // 2. Comprobación OBB proyectada sobre la propia trayectoria (cruces, rotondas, giros en U).
      let hitDist = Infinity;
      for (let s = 0; s < LOOKAHEAD_STEPS.length; s += 1) {
        const d = LOOKAHEAD_STEPS[s];
        sampleLane(agent.lane, agent.segment, agent.progress, d, this.probe);
        // Comprobar contra la posición actual y la inmediata futura de `other`.
        const gapNow = obbGap(
          this.probe.x,
          this.probe.z,
          this.probe.fx,
          this.probe.fz,
          padLen,
          padWid,
          other.x,
          other.z,
          other.fx,
          other.fz,
          bLen,
          bWid,
        );
        if (gapNow < 0) {
          hitDist = d;
          break;
        }
        if (other.speed > 0.3 && d >= 2.8) {
          sampleLane(
            other.lane,
            other.segment,
            other.progress,
            Math.min(5.0, other.speed * 0.65),
            this.otherProbe,
          );
          const gapFuture = obbGap(
            this.probe.x,
            this.probe.z,
            this.probe.fx,
            this.probe.fz,
            padLen,
            padWid,
            this.otherProbe.x,
            this.otherProbe.z,
            this.otherProbe.fx,
            this.otherProbe.fz,
            bLen,
            bWid,
          );
          if (gapFuture < 0) {
            hitDist = d;
            break;
          }
        }
      }

      if (hitDist === Infinity) continue;

      // ¿Ya está `other` ocupando el espacio delante? Si es así, frenar siempre.
      const otherAlreadyClose =
        obbGap(
          this.probe.x,
          this.probe.z,
          this.probe.fx,
          this.probe.fz,
          aLen + 0.5,
          aWid + 0.3,
          other.x,
          other.z,
          other.fx,
          other.fz,
          bLen,
          bWid,
        ) < 0 && hitDist <= 3.0;

      // Prioridad en cruces: quien tiene el obstáculo más cerca despeja primero; empate → id menor.
      const otherForwardToMe = -dx * other.fx - dz * other.fz;
      const iAmAhead = otherForwardToMe > forward + 0.8;
      const mutual = !iAmAhead && Math.abs(otherForwardToMe - forward) <= 1.2;
      const hasPriority =
        !otherAlreadyClose &&
        (iAmAhead || (mutual && agent.id < other.id && other.stuckTimer < agent.stuckTimer + 1.5));

      if (!hasPriority) {
        if (hitDist <= 3.0) return 0;
        limit = Math.min(limit, agent.cruise * Math.max(0, (hitDist - 2.6) / 6.2));
      }
    }
    return limit;
  }

  private wouldCollide(
    agent: VehicleAgent,
    next: Pose,
    obstacles?: readonly TrafficObstacle[],
  ): boolean {
    const aLen = agent.definition.length;
    const aWid = agent.definition.width;
    for (const other of this.agents) {
      if (other === agent || !other.active) continue;
      if ((other.x - next.x) ** 2 + (other.z - next.z) ** 2 > 10 * 10) continue;
      const gap = obbGap(
        next.x,
        next.z,
        next.fx,
        next.fz,
        aLen,
        aWid,
        other.x,
        other.z,
        other.fx,
        other.fz,
        other.definition.length,
        other.definition.width,
      );
      if (gap < HARD_MIN_OBB_GAP) return true;
    }
    if (obstacles && obstacles.length > 0) {
      for (let i = 0; i < obstacles.length; i += 1) {
        const obs = obstacles[i];
        const maxExtent =
          obs.length !== undefined && obs.width !== undefined
            ? Math.hypot(obs.length, obs.width) * 0.5
            : obs.radius;
        const limit = aLen * 0.6 + maxExtent + 1.5;
        if ((obs.x - next.x) ** 2 + (obs.z - next.z) ** 2 > limit * limit) continue;
        const nextGap = this.obstacleGap(next.x, next.z, next.fx, next.fz, aLen, aWid, obs);
        if (nextGap < 0.14) {
          // Si ya había un ligero roce (p. ej. el jugador golpeó al coche), permitir alejarse.
          const currentGap = this.obstacleGap(
            agent.x,
            agent.z,
            agent.fx,
            agent.fz,
            aLen,
            aWid,
            obs,
          );
          if (nextGap <= currentGap + 1e-4) return true;
        }
      }
    }
    return false;
  }

  private sync(agent: VehicleAgent): void {
    agent.group.position.set(agent.x, this.groundHeightAt(agent.x, agent.z), agent.z);
    agent.group.rotation.y = headingYaw(agent.fx, agent.fz);
  }

  /**
   * Comprueba si un círculo `(x, z, radius)` choca contra la carrocería OBB de algún coche activo.
   * Si se proporciona `footY`, permite pasar por encima cuando los pies superan la superficie del
   * vehículo (para saltar sobre el capó o el techo).
   */
  collides(x: number, z: number, radius: number, footY = -Infinity, stepClearance = 0.26): boolean {
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const reach = agent.definition.length * 0.55 + radius + 0.5;
      if ((agent.x - x) ** 2 + (agent.z - z) ** 2 > reach * reach) continue;
      const gap = circleObbGap(
        x,
        z,
        radius,
        agent.x,
        agent.z,
        agent.fx,
        agent.fz,
        agent.definition.length,
        agent.definition.width,
      );
      if (gap >= 0) continue;
      if (footY > -Infinity) {
        const yaw = headingYaw(agent.fx, agent.fz);
        const topY =
          agent.group.position.y +
          vehicleSurfaceHeight(agent.definition, vehicleLocalZ(x, z, agent.x, agent.z, yaw));
        if (topY <= footY + stepClearance) continue;
      }
      return true;
    }
    return false;
  }

  /** Comprobación OBB exacta (SAT 2D) entre un vehículo externo y el tráfico activo. */
  collidesObb(
    x: number,
    z: number,
    yaw: number,
    length: number,
    width: number,
    margin = 0,
  ): boolean {
    const { fx, fz } = vehicleForward(yaw);
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const reach = (length + agent.definition.length) * 0.6 + 1.5;
      if ((agent.x - x) ** 2 + (agent.z - z) ** 2 > reach * reach) continue;
      const gap = obbGap(
        x,
        z,
        fx,
        fz,
        length,
        width,
        agent.x,
        agent.z,
        agent.fx,
        agent.fz,
        agent.definition.length,
        agent.definition.width,
      );
      if (gap < margin) return true;
    }
    return false;
  }

  /** Altura de la superficie más alta del tráfico pisable bajo `(x, z)` y su `id` de agente. */
  supportAt(
    x: number,
    z: number,
    radius: number,
    footY: number,
    stepClearance = 0.26,
  ): { y: number; id: number; x: number; z: number } | null {
    let best: { y: number; id: number; x: number; z: number } | null = null;
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const reach = agent.definition.length * 0.55 + radius + 0.5;
      if ((agent.x - x) ** 2 + (agent.z - z) ** 2 > reach * reach) continue;
      const gap = circleObbGap(
        x,
        z,
        radius,
        agent.x,
        agent.z,
        agent.fx,
        agent.fz,
        agent.definition.length,
        agent.definition.width,
      );
      if (gap >= 0) continue;
      const yaw = headingYaw(agent.fx, agent.fz);
      const topY =
        agent.group.position.y +
        vehicleSurfaceHeight(agent.definition, vehicleLocalZ(x, z, agent.x, agent.z, yaw));
      if (topY <= footY + stepClearance && (!best || topY > best.y)) {
        best = { y: topY, id: agent.id, x: agent.x, z: agent.z };
      }
    }
    return best;
  }

  /** Posición actual de un agente activo (para arrastrar al jugador si viaja subido encima). */
  positionOf(id: number): { x: number; z: number } | null {
    const agent = this.agents[id];
    return agent && agent.active ? { x: agent.x, z: agent.z } : null;
  }

  /** Vector mínimo de empuje para expulsar al jugador si un coche en marcha lo alcanza lateralmente. */
  pushCircleOut(
    x: number,
    z: number,
    radius: number,
    footY: number,
    stepClearance = 0.26,
  ): PushVector2D | null {
    let px = 0;
    let pz = 0;
    let hit = false;
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const reach = agent.definition.length * 0.55 + radius + 0.5;
      if ((agent.x - x) ** 2 + (agent.z - z) ** 2 > reach * reach) continue;
      const push = circleObbPush(
        x + px,
        z + pz,
        radius,
        agent.x,
        agent.z,
        agent.fx,
        agent.fz,
        agent.definition.length,
        agent.definition.width,
      );
      if (!push) continue;
      const yaw = headingYaw(agent.fx, agent.fz);
      const topY =
        agent.group.position.y +
        vehicleSurfaceHeight(
          agent.definition,
          vehicleLocalZ(x + px, z + pz, agent.x, agent.z, yaw),
        );
      if (topY <= footY + stepClearance) continue;
      px += push.x;
      pz += push.z;
      hit = true;
    }
    return hit ? { x: px, z: pz } : null;
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (!object.userData.sharedGeometry) geometries.add(object.geometry);
      const list = Array.isArray(object.material) ? object.material : [object.material];
      list.forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
  }
}
