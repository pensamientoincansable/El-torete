import * as THREE from 'three';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { createTrafficCar } from './vehicle';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import { LANE_OFFSET, RING, ROUNDABOUTS } from '../scenes/city-layout';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

const BRAKE = 6.5;
const ACCELERATION = 2.8;
const SAFE_GAP = 5;
const SMOKE_RANGE = 58;

interface RouteLane {
  id: string;
  points: Array<{ x: number; z: number; signal?: { x: number; z: number } }>;
}
interface VehicleAgent {
  group: THREE.Group;
  definition: VehicleDefinition;
  lane: RouteLane;
  segment: number;
  progress: number;
  speed: number;
  cruise: number;
  active: boolean;
  x: number;
  z: number;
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

  constructor(private readonly signals: TrafficSignalSystem) {
    const routes = MADRID_STREETS.map(trafficLane);
    const fleet = Array.from({ length: 14 }, (_, index) => VEHICLES[index % VEHICLES.length]);
    fleet.forEach((definition, index) => {
      const lane = routes[index % routes.length];
      const group = createTrafficCar(definition);
      this.root.add(group);
      const segmentCount = lane.points.length - 1;
      const segment = index % segmentCount;
      const progress = ((index * 0.61803398875) % 1) * 0.72;
      const agent: VehicleAgent = {
        group,
        definition,
        lane,
        segment,
        progress,
        speed: 0,
        cruise: 5.5 + (index % 4) * 1.1,
        active: true,
        x: 0,
        z: 0,
        exhaust: { accumulator: 0 },
      };
      this.place(agent);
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
    return this.agents.some(
      (agent) => agent.active && Math.hypot(agent.x - x, agent.z - z) < radius + 1.02,
    );
  }

  update(delta: number, smoke?: ExhaustSmokeSystem, near?: { x: number; z: number }): void {
    const step = Math.min(delta, 0.05);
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
      for (const other of this.agents) {
        if (
          other === agent ||
          !other.active ||
          other.lane.id !== agent.lane.id ||
          other.segment !== agent.segment
        )
          continue;
        const gap = (other.progress - agent.progress) * length;
        if (gap > 0 && gap < 15)
          targetSpeed = Math.min(targetSpeed, Math.max(0, gap - SAFE_GAP) * 1.35);
      }
      agent.speed =
        agent.speed < targetSpeed
          ? Math.min(targetSpeed, agent.speed + ACCELERATION * step)
          : Math.max(targetSpeed, agent.speed - BRAKE * step);
      let distance = agent.progress * length + agent.speed * step;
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

      if (!smoke || !near) {
        agent.exhaust.accumulator = 0;
        continue;
      }
      if (Math.hypot(agent.x - near.x, agent.z - near.z) >= SMOKE_RANGE) {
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
      object.geometry.dispose();
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) =>
        material.dispose(),
      );
    });
  }

  private place(agent: VehicleAgent): void {
    const start = agent.lane.points[agent.segment];
    const end = agent.lane.points[agent.segment + 1];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    agent.x = start.x + dx * agent.progress;
    agent.z = start.z + dz * agent.progress;
    agent.group.position.set(agent.x, 0, agent.z);
    agent.group.rotation.y = Math.atan2(-dx, -dz);
  }
}
