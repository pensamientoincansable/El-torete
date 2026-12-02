import * as THREE from 'three';
import { VEHICLES } from '../data/vehicles';
import { createTrafficCar } from './vehicle';

interface TrafficAgent {
  group: THREE.Group;
  x: number;
  z: number;
  direction: 1 | -1;
  speed: number;
  active: boolean;
}

/** Pool fijo de vehículos de tráfico: cambiar densidad solo activa/desactiva miembros. */
export class TrafficSystem {
  readonly root = new THREE.Group();
  private readonly agents: TrafficAgent[] = [];
  private density = 0.5;

  constructor() {
    const definitions = [
      VEHICLES[0],
      VEHICLES[1],
      VEHICLES[8],
      VEHICLES[6],
      VEHICLES[2],
      VEHICLES[0],
      VEHICLES[7],
      VEHICLES[1],
    ];
    for (let index = 0; index < 8; index += 1) {
      const group = createTrafficCar(definitions[index]);
      const direction = index % 2 === 0 ? 1 : -1;
      const x = -82 + ((index * 23) % 160);
      const z = index % 4 < 2 ? -38 : 34;
      group.position.set(x, 0, z + (direction > 0 ? 2.2 : -2.2));
      group.rotation.y = direction > 0 ? -Math.PI / 2 : Math.PI / 2;
      this.root.add(group);
      this.agents.push({ group, x, z, direction, speed: 5 + (index % 3) * 1.6, active: true });
    }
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

  update(delta: number): void {
    for (const agent of this.agents) {
      if (!agent.active) continue;
      agent.x += agent.direction * agent.speed * delta;
      if (agent.x > 88) agent.x = -88;
      if (agent.x < -88) agent.x = 88;
      agent.group.position.x = agent.x;
    }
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
