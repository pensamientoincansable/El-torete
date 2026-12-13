import * as THREE from 'three';
import { MADRID_JUNCTIONS, MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { createTrafficCar } from './vehicle';
import type { ExhaustEmitterState, ExhaustSmokeSystem } from './exhaust-smoke';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

const LANE_OFFSET = 2.15;
const BRAKE = 6.5;
const ACCELERATION = 2.8;
const SAFE_GAP = 5;
const SMOKE_RANGE = 58;

interface RouteLane {
  id: string;
  points: Array<{ x: number; z: number; signal: boolean }>;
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

/** Tráfico sobre las polilíneas del plan urbano, con detención en cruces señalizados. */
export class HistoricTrafficSystem {
  readonly root = new THREE.Group();
  private readonly agents: VehicleAgent[] = [];
  private density = 0.5;

  constructor(private readonly signals: TrafficSignalSystem) {
    const routes: RouteLane[] = MADRID_STREETS.map((route) => {
      const forward = route.points.map((id) => {
        const junction = streetJunction(id);
        return {
          x: junction.x,
          z: junction.z,
          signal: Boolean(MADRID_JUNCTIONS.find((item) => item.id === id)?.signal),
        };
      });
      // Continua por el mismo trazado en sentido contrario y vuelve al inicio sin teletransportes.
      return { id: route.id, points: [...forward, ...forward.slice(1, -1).reverse(), forward[0]] };
    });
    const fleet = [
      VEHICLES[0],
      VEHICLES[1],
      VEHICLES[8],
      VEHICLES[6],
      VEHICLES[2],
      VEHICLES[7],
      VEHICLES[9],
      VEHICLES[4],
      VEHICLES[3],
      VEHICLES[5],
      VEHICLES[2],
      VEHICLES[8],
      VEHICLES[1],
      VEHICLES[0],
    ];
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
        const phase = this.signals.phase(end.x, end.z, axis);
        if (phase === 'red')
          targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * BRAKE * Math.max(0, remaining - 2.2)));
      }
      // Sigue al vehículo precedente que comparte exactamente la misma polilínea y tramo.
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
      agent.progress += (agent.speed * step) / length;
      while (agent.progress >= 1) {
        agent.progress -= 1;
        agent.segment += 1;
        if (agent.segment >= agent.lane.points.length - 1) agent.segment = 0;
      }
      this.place(agent);
      agent.group.position.set(agent.x, 0, agent.z);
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
    const length = Math.hypot(dx, dz) || 1;
    const nx = dz / length;
    const nz = -dx / length;
    agent.x = start.x + dx * agent.progress + nx * LANE_OFFSET;
    agent.z = start.z + dz * agent.progress + nz * LANE_OFFSET;
    agent.group.rotation.y = Math.atan2(-dx, -dz);
  }
}
