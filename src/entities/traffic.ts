import * as THREE from 'three';
import { VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { createTrafficCar } from './vehicle';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import {
  LANE_OFFSET,
  ROAD_POSITIONS,
  RING,
  ROUNDABOUTS,
  STOP_LINE,
  isRoundabout,
  laneOffsetFor,
  type Axis,
} from '../scenes/city-layout';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

/** Más allá de esta distancia el tráfico no emite humo: no se aprecia y ahorra partículas. */
const SMOKE_RANGE = 58;
const CRUISE_ROUNDABOUT = 6;
const COMFORT_BRAKE = 6.5;
const ACCELERATION = 2.8;
const SAFE_GAP = 4.6;
const SPAWN_LIMIT = 92;

interface RingState {
  cx: number;
  cz: number;
  /** Ángulo actual sobre el anillo y arco que queda por recorrer hasta la salida. */
  theta: number;
  arcLeft: number;
}

interface TrafficAgent {
  group: THREE.Group;
  definition: VehicleDefinition;
  axis: Axis;
  dir: 1 | -1;
  /** Coordenada de la calle transversal (la otra coordenada es el carril). */
  road: number;
  /** Posición a lo largo del eje de marcha. */
  s: number;
  x: number;
  z: number;
  speed: number;
  cruise: number;
  active: boolean;
  ring: RingState | null;
  exhaust: ExhaustEmitterState;
}

interface AgentSpec {
  axis: Axis;
  road: number;
  dir: 1 | -1;
  start: number;
}

/** Circulación por la derecha: cada sentido ocupa su carril, a LANE_OFFSET del centro de la calle. */
const AGENT_SPECS: AgentSpec[] = [
  { axis: 'x', road: -36, dir: 1, start: -80 },
  { axis: 'x', road: 36, dir: -1, start: 84 },
  { axis: 'x', road: 0, dir: 1, start: -60 },
  { axis: 'x', road: 72, dir: -1, start: 30 },
  { axis: 'x', road: -72, dir: 1, start: -20 },
  { axis: 'x', road: 36, dir: 1, start: -50 },
  { axis: 'x', road: -72, dir: -1, start: 60 },
  { axis: 'z', road: -36, dir: 1, start: -84 },
  { axis: 'z', road: 36, dir: -1, start: 80 },
  { axis: 'z', road: 0, dir: -1, start: 50 },
  { axis: 'z', road: 72, dir: 1, start: -50 },
  { axis: 'z', road: -72, dir: -1, start: 26 },
  { axis: 'z', road: 36, dir: 1, start: -28 },
  { axis: 'z', road: -36, dir: -1, start: 40 },
];

/**
 * Coche de tráfico: circula por su carril, respeta el semáforo y la cola de vehículos,
 * y entra en las rotondas por el anillo en sentido antihorario hasta su salida.
 */
export class TrafficSystem {
  readonly root = new THREE.Group();
  private readonly agents: TrafficAgent[] = [];
  private density = 0.5;

  constructor(private readonly signals: TrafficSignalSystem) {
    const definitions = Array.from({ length: 14 }, (_, index) => VEHICLES[index % VEHICLES.length]);
    AGENT_SPECS.forEach((spec, index) => {
      const group = createTrafficCar(definitions[index % definitions.length]);
      this.root.add(group);
      const agent: TrafficAgent = {
        group,
        definition: definitions[index % definitions.length],
        axis: spec.axis,
        dir: spec.dir,
        road: spec.road,
        s: this.safeStart(spec),
        x: 0,
        z: 0,
        speed: 0,
        cruise: 6 + (index % 3) * 1.5,
        active: true,
        ring: null,
        exhaust: { accumulator: 0 },
      };
      this.placeOnLane(agent);
      this.agents.push(agent);
    });
    this.setDensity(this.density);
  }

  setDensity(density: number): void {
    this.density = THREE.MathUtils.clamp(density, 0, 1);
    const activeCount = Math.round(this.agents.length * this.density);
    this.agents.forEach((agent, index) => {
      agent.active = index < activeCount;
      agent.group.visible = agent.active;
    });
  }

  collides(x: number, z: number, radius: number): boolean {
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const vehicleRadius = 1.02;
      if (Math.hypot(agent.x - x, agent.z - z) < radius + vehicleRadius) return true;
    }
    return false;
  }

  update(delta: number, smoke?: ExhaustSmokeSystem, near?: { x: number; z: number }): void {
    const step = Math.min(delta, 0.05);
    for (const agent of this.agents) {
      if (!agent.active) continue;
      if (agent.ring) this.stepRing(agent, step);
      else this.stepRoad(agent, step);
      this.placeOnLane(agent);
      agent.group.position.set(agent.x, 0, agent.z);
      if (!smoke || !near) continue;
      const nearby = Math.hypot(agent.x - near.x, agent.z - near.z) < SMOKE_RANGE;
      if (!nearby) {
        agent.exhaust.accumulator = 0;
        continue;
      }
      smoke.emitVehicle(
        agent.definition,
        agent.x,
        agent.z,
        agent.group.rotation.y,
        0.3,
        agent.speed,
        delta,
        agent.exhaust,
      );
    }
  }

  dispose(): void {
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        if (!object.userData.sharedGeometry) object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
  }

  /** Evita arrancar dentro de una rotonda o demasiado cerca de otro vehículo del mismo carril. */
  private safeStart(spec: AgentSpec): number {
    let s = spec.start;
    for (let guard = 0; guard < 8; guard += 1) {
      const blocked = ROUNDABOUTS.some((roundabout) => {
        const center = spec.axis === 'x' ? roundabout.x : roundabout.z;
        const crossRoad = spec.axis === 'x' ? roundabout.z : roundabout.x;
        return crossRoad === spec.road && Math.abs(center - s) < 12;
      });
      if (!blocked) break;
      s += 14;
    }
    return Math.max(-SPAWN_LIMIT, Math.min(SPAWN_LIMIT, s));
  }

  private placeOnLane(agent: TrafficAgent): void {
    if (agent.ring) return;
    const lane = laneOffsetFor(agent.axis, agent.dir);
    if (agent.axis === 'x') {
      agent.x = agent.s;
      agent.z = agent.road + lane.z;
      agent.group.rotation.y = agent.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    } else {
      agent.z = agent.s;
      agent.x = agent.road + lane.x;
      agent.group.rotation.y = agent.dir > 0 ? Math.PI : 0;
    }
  }

  private stepRoad(agent: TrafficAgent, delta: number): void {
    let target = agent.cruise;
    const stop = this.nearestStop(agent);
    if (stop !== null) {
      if (stop.phase === 'red') {
        const distance = stop.distance;
        target = Math.min(target, Math.sqrt(2 * COMFORT_BRAKE * Math.max(0, distance - 0.6)));
      }
    }
    const leader = this.gapToLeader(agent);
    if (leader !== null) {
      target = Math.min(target, Math.max(0, leader - SAFE_GAP) * 1.4);
    }
    this.accelerate(agent, target, delta);
    agent.s += agent.dir * agent.speed * delta;

    if (agent.s > SPAWN_LIMIT + 6) agent.s -= (SPAWN_LIMIT + 6) * 2;
    if (agent.s < -SPAWN_LIMIT - 6) agent.s += (SPAWN_LIMIT + 6) * 2;

    const roundabout = this.roundaboutAhead(agent);
    if (roundabout) {
      this.enterRing(agent, roundabout.x, roundabout.z);
    }
  }

  private stepRing(agent: TrafficAgent, delta: number): void {
    const ring = agent.ring;
    if (!ring) return;
    this.accelerate(agent, Math.min(agent.cruise, CRUISE_ROUNDABOUT), delta);
    const travelled = (agent.speed * delta) / RING.lane;
    ring.theta -= travelled;
    ring.arcLeft -= travelled;
    if (ring.arcLeft <= 0) {
      // Salida: el coche retoma su carril en la calle que queda enfrente de la entrada.
      agent.ring = null;
      const exitCoordinate =
        (agent.axis === 'x' ? ring.cx : ring.cz) + agent.dir * this.ringEntryOffset();
      agent.s = exitCoordinate;
      return;
    }
    agent.x = ring.cx + RING.lane * Math.cos(ring.theta);
    agent.z = ring.cz + RING.lane * Math.sin(ring.theta);
    // Tangente del movimiento (θ decreciente): (sin θ, -cos θ).
    const hx = Math.sin(ring.theta);
    const hz = -Math.cos(ring.theta);
    agent.group.rotation.y = Math.atan2(-hx, -hz);
  }

  private accelerate(agent: TrafficAgent, target: number, delta: number): void {
    if (agent.speed < target) agent.speed = Math.min(target, agent.speed + ACCELERATION * delta);
    else agent.speed = Math.max(target, agent.speed - COMFORT_BRAKE * delta);
    agent.speed = Math.max(0, agent.speed);
  }

  /** Semáforo más próximo delante del vehículo en su calle. */
  private nearestStop(agent: TrafficAgent): { distance: number; phase: 'green' | 'red' } | null {
    let best: { distance: number; phase: 'green' | 'red' } | null = null;
    for (const crossing of ROAD_POSITIONS) {
      if (
        agent.axis === 'x' ? isRoundabout(crossing, agent.road) : isRoundabout(agent.road, crossing)
      ) {
        continue;
      }
      const stopCoordinate = crossing - agent.dir * STOP_LINE;
      const distance = (stopCoordinate - agent.s) * agent.dir;
      if (distance <= 0 || distance > 30) continue;
      const [x, z] = agent.axis === 'x' ? [crossing, agent.road] : [agent.road, crossing];
      const phase = this.signals.phase(x, z, agent.axis);
      // Cruce sin semáforo: el vehículo no se detiene.
      if (phase === 'none') continue;
      if (!best || distance < best.distance) {
        best = { distance, phase };
      }
    }
    return best && best.phase !== 'green' ? best : null;
  }

  /** Distancia libre hasta el vehículo de delante (mismo carril, cruce o anillo de rotonda). */
  private gapToLeader(agent: TrafficAgent): number | null {
    const fx = agent.axis === 'x' ? agent.dir : 0;
    const fz = agent.axis === 'z' ? agent.dir : 0;
    const ax = agent.group.position.x;
    const az = agent.group.position.z;
    let best: number | null = null;
    for (const other of this.agents) {
      if (other === agent || !other.active) continue;
      if (
        !other.ring &&
        other.axis === agent.axis &&
        other.dir === agent.dir &&
        other.road === agent.road
      ) {
        const gap = (other.s - agent.s) * agent.dir;
        if (gap > 0 && gap <= 14 && (best === null || gap < best)) best = gap;
        continue;
      }
      const rx = other.group.position.x - ax;
      const rz = other.group.position.z - az;
      const ahead = rx * fx + rz * fz;
      const side = Math.abs(-rz * fx + rx * fz);
      if (ahead > 0.2 && ahead <= 12 && side < 3.1 && (best === null || ahead < best)) {
        best = ahead;
      }
    }
    return best;
  }

  private roundaboutAhead(agent: TrafficAgent): { x: number; z: number } | null {
    for (const roundabout of ROUNDABOUTS) {
      const crossRoad = agent.axis === 'x' ? roundabout.z : roundabout.x;
      if (crossRoad !== agent.road) continue;
      const center = agent.axis === 'x' ? roundabout.x : roundabout.z;
      const distance = (center - agent.s) * agent.dir;
      if (distance > 0 && distance <= this.ringEntryOffset()) {
        return roundabout;
      }
    }
    return null;
  }

  private ringEntryOffset(): number {
    return Math.sqrt(RING.lane * RING.lane - LANE_OFFSET * LANE_OFFSET);
  }

  /**
   * Calcula el arco entre la entrada y la salida opuesta. Entrada y salida se obtienen con el
   * mismo vector de marcha, así que el recorrido siempre va por el carril derecho del anillo.
   */
  private enterRing(agent: TrafficAgent, cx: number, cz: number): void {
    const sE = this.ringEntryOffset();
    const fx = agent.axis === 'x' ? agent.dir : 0;
    const fz = agent.axis === 'x' ? 0 : agent.dir;
    // Vector derecho respecto al sentido: r = (-fz, fx); el carril queda a LANE_OFFSET.
    const rx = -fz * LANE_OFFSET;
    const rz = fx * LANE_OFFSET;
    const entryX = cx - fx * sE + rx;
    const entryZ = cz - fz * sE + rz;
    const exitX = cx + fx * sE + rx;
    const exitZ = cz + fz * sE + rz;
    const thetaIn = Math.atan2(entryZ - cz, entryX - cx);
    const thetaOut = Math.atan2(exitZ - cz, exitX - cx);
    let arc = thetaIn - thetaOut;
    while (arc < 0) arc += Math.PI * 2;
    while (arc >= Math.PI * 2) arc -= Math.PI * 2;
    agent.ring = { cx, cz, theta: thetaIn, arcLeft: arc };
    agent.x = cx + RING.lane * Math.cos(thetaIn);
    agent.z = cz + RING.lane * Math.sin(thetaIn);
  }
}
