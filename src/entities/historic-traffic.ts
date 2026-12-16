import * as THREE from 'three';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { createTrafficCar, getTrafficDriver, getTrafficWheels } from './vehicle';
import { updateWheelRig } from './vehicle-wheels';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import { LANE_OFFSET, RING, ROUNDABOUTS } from '../scenes/city-layout';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

const BRAKE = 7.5;
const ACCELERATION = 2.8;
const SAFE_GAP = 3.4;
const SPAWN_MIN_GAP = 9.5;
const SMOKE_RANGE = 58;

interface RouteLane {
  id: string;
  points: Array<{ x: number; z: number; signal?: { x: number; z: number } }>;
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
  x: number;
  z: number;
  fx: number;
  fz: number;
  exhaust: ExhaustEmitterState;
}

// El desplazamiento se aplica una sola vez, antes de interpolar el recorrido cerrado.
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
    const start = Math.atan2(center.z - previous.z, center.x - previous.x) - Math.PI / 2 - approach;
    const end = Math.atan2(next.z - center.z, next.x - center.x) - Math.PI / 2 + approach;
    const turn = Math.atan2(Math.sin(end - start), Math.cos(end - start));
    const arc = ring ? (turn < 0 ? turn + 2 * Math.PI : turn) : previous === next ? Math.PI : turn;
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
  return { id: route.id, points };
}

/** Tráfico sobre las polilíneas del plan urbano, con detención en cruces señalizados. */
export class HistoricTrafficSystem {
  readonly root = new THREE.Group();
  private readonly agents: VehicleAgent[] = [];
  private density = 0.5;
  private activeCount = -1;

  constructor(private readonly signals: TrafficSignalSystem) {
    const routes = MADRID_STREETS.map(trafficLane);
    const fleet = Array.from({ length: 14 }, (_, index) => VEHICLES[index % VEHICLES.length]);
    fleet.forEach((definition, index) => {
      const lane = routes[index % routes.length];
      const group = createTrafficCar(definition);
      this.root.add(group);
      const { segment, progress } = this.pickSpawn(lane, index);
      const agent: VehicleAgent = {
        id: index,
        group,
        definition,
        lane,
        segment,
        progress,
        speed: 0,
        cruise: 5.5 + (index % 4) * 1.1,
        steer: 0,
        active: true,
        x: 0,
        z: 0,
        fx: 0,
        fz: -1,
        exhaust: { accumulator: 0 },
      };
      this.place(agent);
      this.agents.push(agent);
    });
    this.setDensity(this.density);
  }

  /** Busca un punto del carril separado de todos los coches ya desplegados para evitar solapes iniciales. */
  private pickSpawn(lane: RouteLane, index: number): { segment: number; progress: number } {
    const segmentCount = Math.max(1, lane.points.length - 1);
    const baseSegment = Math.floor(((index * 0.61803398875) % 1) * segmentCount);
    let best = { segment: baseSegment, progress: 0.35 };
    let bestClearance = -1;
    for (let attempt = 0; attempt < segmentCount; attempt += 1) {
      const segment = (baseSegment + attempt * 7) % segmentCount;
      const progress = ((index * 0.37 + attempt * 0.19) % 0.7) + 0.15;
      const a = lane.points[segment];
      const b = lane.points[segment + 1];
      const x = a.x + (b.x - a.x) * progress;
      const z = a.z + (b.z - a.z) * progress;
      let clearance = Infinity;
      for (const other of this.agents) {
        clearance = Math.min(clearance, Math.hypot(other.x - x, other.z - z));
      }
      if (clearance >= SPAWN_MIN_GAP) return { segment, progress };
      if (clearance > bestClearance) {
        bestClearance = clearance;
        best = { segment, progress };
      }
    }
    return best;
  }

  setDensity(density: number): void {
    const next = THREE.MathUtils.clamp(density, 0, 1);
    const activeCount = Math.round(this.agents.length * next);
    this.density = next;
    if (activeCount === this.activeCount) return;
    this.activeCount = activeCount;
    this.agents.forEach((agent, index) => {
      agent.active = index < activeCount;
      agent.group.visible = agent.active && Boolean(agent.definition.modelUrl);
    });
  }

  collides(x: number, z: number, radius: number): boolean {
    return this.agents.some(
      (agent) => agent.active && Math.hypot(agent.x - x, agent.z - z) < radius + 1.02,
    );
  }

  update(
    delta: number,
    smoke?: ExhaustSmokeSystem,
    near?: { x: number; z: number },
    maxDistance = Infinity,
    driverRange = Infinity,
  ): void {
    const step = Math.min(delta, 0.05);
    const maxDistSq = maxDistance * maxDistance;
    const driverDistSq = driverRange * driverRange;
    for (const agent of this.agents) {
      if (!agent.active) continue;
      const start = agent.lane.points[agent.segment];
      const end = agent.lane.points[agent.segment + 1];
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const length = Math.hypot(dx, dz) || 1;
      const remaining = (1 - agent.progress) * length;
      let targetSpeed = agent.cruise;
      if (end.signal && remaining < 18) {
        const axis = Math.abs(dx) >= Math.abs(dz) ? 'x' : 'z';
        const phase = this.signals.phase(end.signal.x, end.signal.z, axis);
        if (phase === 'red')
          targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * BRAKE * Math.max(0, remaining - 2.2)));
      }
      const fx = dx / length;
      const fz = dz / length;
      agent.fx = fx;
      agent.fz = fz;
      const halfLen = agent.definition.length * 0.5;
      const halfWid = agent.definition.width * 0.5;
      for (const other of this.agents) {
        if (other === agent || !other.active) continue;
        const rx = other.x - agent.x;
        const rz = other.z - agent.z;
        const distSq = rx * rx + rz * rz;
        if (distSq > 22 * 22) continue;
        const ahead = rx * fx + rz * fz;
        if (ahead <= -0.5) continue;
        const side = Math.abs(-rz * fx + rx * fz);
        const headingDot = fx * other.fx + fz * other.fz;
        const otherHalfLen = other.definition.length * 0.5;
        const otherHalfWid = other.definition.width * 0.5;
        const crossing = headingDot < 0.45;
        const opposing = headingDot < -0.55;
        // Ignora tráfico en sentido contrario que va bien abierto por su propio carril.
        if (opposing && side > halfWid + otherHalfWid + 0.55) continue;
        const lateralEnvelope = crossing
          ? halfWid + otherHalfLen * 0.85 + 0.85
          : halfWid + otherHalfWid * 0.85 + 0.45;
        if (side > lateralEnvelope) continue;
        const minCenterDist = crossing
          ? halfLen + otherHalfWid + SAFE_GAP + 0.8
          : halfLen + otherHalfLen + SAFE_GAP;
        // Desempate determinista si dos coches se cruzan de frente/esquina para evitar bloqueos.
        if (crossing) {
          const otherAhead = -rx * other.fx - rz * other.fz;
          const otherSide = Math.abs(rz * other.fx - rx * other.fz);
          const mutual = otherAhead > 0.2 && otherSide <= otherHalfWid + halfLen * 0.85 + 0.85;
          if (
            mutual &&
            ahead > minCenterDist * 0.7 &&
            agent.id < other.id &&
            otherAhead > ahead * 0.85
          ) {
            continue;
          }
        }
        const bumperGap = ahead - minCenterDist;
        if (bumperGap <= 0) {
          targetSpeed = 0;
          break;
        }
        if (bumperGap < 12) {
          targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * BRAKE * bumperGap * 0.8));
        }
      }
      agent.speed =
        agent.speed < targetSpeed
          ? Math.min(targetSpeed, agent.speed + ACCELERATION * step)
          : Math.max(targetSpeed, agent.speed - BRAKE * step);
      const proposedAdvance = agent.speed * step;
      let moved = 0;
      if (
        proposedAdvance > 0 &&
        this.wouldOverlap(agent, agent.x + fx * proposedAdvance, agent.z + fz * proposedAdvance)
      ) {
        agent.speed = 0;
      } else {
        moved = proposedAdvance;
        let distance = agent.progress * length + proposedAdvance;
        let span = length;
        const points = agent.lane.points;
        while (distance >= span) {
          distance -= span;
          agent.segment = (agent.segment + 1) % (points.length - 1);
          const a = points[agent.segment];
          const b = points[agent.segment + 1];
          span = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        }
        agent.progress = distance / span;
        this.place(agent);
      }

      let distSq = 0;
      let visible = Boolean(agent.definition.modelUrl);
      if (near && visible) {
        const ndx = agent.x - near.x;
        const ndz = agent.z - near.z;
        distSq = ndx * ndx + ndz * ndz;
        visible = distSq <= maxDistSq;
      }
      if (agent.group.visible !== visible) agent.group.visible = visible;
      if (!visible) {
        agent.exhaust.accumulator = 0;
        continue;
      }

      const driver = getTrafficDriver(agent.group);
      if (driver) {
        const showDriver = !near || distSq <= driverDistSq;
        if (driver.visible !== showDriver) driver.visible = showDriver;
      }

      const wheels = getTrafficWheels(agent.group);
      if (wheels) {
        const steerTarget = this.estimateSteer(agent);
        agent.steer += (steerTarget - agent.steer) * Math.min(1, 8 * step);
        updateWheelRig(wheels, moved, agent.steer);
      }

      if (!smoke || !near || distSq >= SMOKE_RANGE * SMOKE_RANGE) {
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
      if (!(object instanceof THREE.Mesh)) return;
      if (!object.userData.sharedGeometry) object.geometry.dispose();
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) =>
        material.dispose(),
      );
    });
  }

  private wouldOverlap(agent: VehicleAgent, nextX: number, nextZ: number): boolean {
    const rA = Math.max(agent.definition.width * 0.55, agent.definition.length * 0.34);
    for (const other of this.agents) {
      if (other === agent || !other.active) continue;
      const rB = Math.max(other.definition.width * 0.55, other.definition.length * 0.34);
      const minDist = rA + rB + 0.65;
      const nextDist = Math.hypot(other.x - nextX, other.z - nextZ);
      if (nextDist >= minDist) continue;
      const curDist = Math.hypot(other.x - agent.x, other.z - agent.z);
      // Permite separarse si ya partían pegados, pero impide penetrar más.
      if (nextDist < curDist) return true;
    }
    return false;
  }

  private place(agent: VehicleAgent): void {
    const start = agent.lane.points[agent.segment];
    const end = agent.lane.points[agent.segment + 1];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz) || 1;
    agent.x = start.x + dx * agent.progress;
    agent.z = start.z + dz * agent.progress;
    agent.fx = dx / length;
    agent.fz = dz / length;
    agent.group.position.set(agent.x, 0, agent.z);
    agent.group.rotation.y = Math.atan2(-dx, -dz);
  }

  /** Estima el giro de las ruedas delanteras mirando unos metros por delante en el carril. */
  private estimateSteer(agent: VehicleAgent): number {
    const points = agent.lane.points;
    const count = points.length - 1;
    let look = 2.8;
    let seg = agent.segment;
    let a = points[seg];
    let b = points[seg + 1];
    let segLen = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    look -= (1 - agent.progress) * segLen;
    while (look > 0) {
      seg = (seg + 1) % count;
      a = points[seg];
      b = points[seg + 1];
      segLen = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      look -= segLen;
    }
    const nextYaw = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    const curYaw = agent.group.rotation.y;
    const diff = Math.atan2(Math.sin(nextYaw - curYaw), Math.cos(nextYaw - curYaw));
    return THREE.MathUtils.clamp(diff * 1.4, -0.38, 0.38);
  }
}
