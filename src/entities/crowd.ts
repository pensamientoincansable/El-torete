import * as THREE from 'three';
import { soundFX } from '../core/sound';
import { CROSSWALK_OFFSET, ROAD_POSITIONS, isRoundabout } from '../scenes/city-layout';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';

/** Distancia a la que el peatón empieza a esperar antes de la banda de cebra. */
const WAIT_DISTANCE = 2.6;

interface PedestrianAgent {
  x: number;
  z: number;
  axis: 'x' | 'z';
  direction: 1 | -1;
  speed: number;
  phase: number;
  clothing: number;
  trousers: number;
  squashed: boolean;
  squashCount: number;
  squashFactor: number;
  dead: boolean;
}

/** Peatones de bajo coste: seis InstancedMesh comparten la pose de una multitud. */
export class CrowdSystem {
  readonly root = new THREE.Group();
  private readonly capacity = 24;
  private readonly agents: PedestrianAgent[] = [];
  private readonly torso: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly leftArm: THREE.InstancedMesh;
  private readonly rightArm: THREE.InstancedMesh;
  private readonly leftLeg: THREE.InstancedMesh;
  private readonly rightLeg: THREE.InstancedMesh;
  private activeCount = 17;
  private readonly rotation = new THREE.Quaternion();
  private readonly localRotation = new THREE.Quaternion();
  private readonly finalRotation = new THREE.Quaternion();
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private readonly axisX = new THREE.Vector3(1, 0, 0);

  constructor(private readonly signals: TrafficSignalSystem) {
    const skin = new THREE.MeshStandardMaterial({
      color: 0xc88e6e,
      roughness: 0.95,
    });
    const clothes = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
    });
    const pants = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
    });
    this.torso = this.makeMesh(new THREE.BoxGeometry(0.43, 0.68, 0.29), clothes);
    this.head = this.makeMesh(new THREE.SphereGeometry(0.205, 10, 8), skin);
    this.leftArm = this.makeMesh(new THREE.BoxGeometry(0.13, 0.52, 0.15), clothes);
    this.rightArm = this.makeMesh(new THREE.BoxGeometry(0.13, 0.52, 0.15), clothes);
    this.leftLeg = this.makeMesh(new THREE.BoxGeometry(0.16, 0.58, 0.18), pants);
    this.rightLeg = this.makeMesh(new THREE.BoxGeometry(0.16, 0.58, 0.18), pants);
    this.initializeAgents();
    this.updateMatrices();
  }

  setDensity(density: number): void {
    this.activeCount = Math.round(this.capacity * THREE.MathUtils.clamp(density, 0, 1));
    for (const mesh of this.meshes()) mesh.count = this.activeCount;
    this.updateMatrices();
  }

  scareNear(x: number, z: number): boolean {
    let nearest: PedestrianAgent | null = null;
    let nearestDistance = 3.2;
    for (let index = 0; index < this.activeCount; index += 1) {
      const agent = this.agents[index];
      const distance = Math.hypot(agent.x - x, agent.z - z);
      if (distance < nearestDistance) {
        nearest = agent;
        nearestDistance = distance;
      }
    }
    if (!nearest) return false;
    nearest.direction = nearest.direction === 1 ? -1 : 1;
    nearest.speed = Math.min(1.8, nearest.speed + 0.4);
    return true;
  }

  collides(x: number, z: number, radius: number): boolean {
    return this.agents
      .slice(0, this.activeCount)
      .some((agent) => Math.hypot(agent.x - x, agent.z - z) < radius + 0.32);
  }

  update(
    delta: number,
    player?: { x: number; z: number; radius?: number },
    canMoveTo: (x: number, z: number) => boolean = () => true,
    onPedestrianKilled?: () => void,
  ): void {
    const colliderRadius = player?.radius ?? 0.55;
    for (let index = 0; index < this.activeCount; index += 1) {
      const agent = this.agents[index];
      if (agent.dead) {
        agent.squashFactor = 1;
        continue;
      }

      const isColliding =
        !!player && Math.hypot(agent.x - player.x, agent.z - player.z) < colliderRadius + 0.35;

      if (isColliding) {
        if (!agent.squashed) {
          agent.squashed = true;
          agent.squashCount += 1;
          soundFX.playSquash();
          if (agent.squashCount >= 3) {
            agent.dead = true;
            agent.squashFactor = 1;
            onPedestrianKilled?.();
            continue;
          }
        }
        agent.squashFactor = Math.min(1, agent.squashFactor + delta * 14);
      } else {
        agent.squashed = false;
        agent.squashFactor = Math.max(0, agent.squashFactor - delta * 8);
      }

      agent.phase += delta * agent.speed * 5;
      if (player && Math.hypot(agent.x - player.x, agent.z - player.z) < 1.2) {
        const along = agent.axis === 'x' ? agent.x - player.x : agent.z - player.z;
        agent.direction = along >= 0 ? 1 : -1;
      }
      const nextX = agent.x + (agent.axis === 'x' ? agent.direction * agent.speed * delta : 0);
      const nextZ = agent.z + (agent.axis === 'z' ? agent.direction * agent.speed * delta : 0);
      // Semáforo: el peatón espera en la acera si la calle que va a cruzar tiene tráfico en movimiento.
      if (this.mustWaitAtSignal(agent)) continue;
      if (Math.abs(nextX) > 84 || Math.abs(nextZ) > 84 || !canMoveTo(nextX, nextZ)) {
        agent.direction = agent.direction === 1 ? -1 : 1;
      } else {
        agent.x = nextX;
        agent.z = nextZ;
      }
    }
    this.updateMatrices();
  }

  /**
   * Un peatón que camina por una acera cruza la calle transversal en el siguiente cruce.
   * Solo puede cruzar cuando el semáforo de los vehículos de esa calle está en rojo.
   * Las rotondas no tienen paso de cebra, así que nunca son cruces con espera.
   */
  private mustWaitAtSignal(agent: PedestrianAgent): boolean {
    const alongTrack = agent.axis === 'z' ? agent.z : agent.x;
    const side = agent.axis === 'z' ? agent.x : agent.z;
    const road = ROAD_POSITIONS.reduce((best, line) =>
      Math.abs(line - side) < Math.abs(best - side) ? line : best,
    );
    // Solo caminan por las aceras de la calle (a CROSSWALK_OFFSET del eje).
    if (Math.abs(Math.abs(side - road) - CROSSWALK_OFFSET) > 0.6) return false;
    for (const crossing of ROAD_POSITIONS) {
      if (agent.axis === 'z' ? isRoundabout(road, crossing) : isRoundabout(crossing, road))
        continue;
      const distance = (crossing - alongTrack) * agent.direction;
      if (distance <= 0 || distance > WAIT_DISTANCE) continue;
      const crossedAxis = agent.axis === 'z' ? 'x' : 'z';
      const [x, z] = agent.axis === 'z' ? [road, crossing] : [crossing, road];
      const phase = this.signals.phase(x, z, crossedAxis);
      // Sin semáforo en este cruce, el peatón cruza sin esperar.
      if (phase === 'none') continue;
      if (phase === 'red') continue;
      this.signals.requestCrossing(x, z, crossedAxis);
      return true;
    }
    return false;
  }

  private initializeAgents(): void {
    const clothes = [
      0x385d63, 0xc57955, 0x84734f, 0x665178, 0x49654b, 0x9b4543, 0x49718d, 0xd0ad52,
    ];
    const trousers = [0x393842, 0x4d4a46, 0x414c52, 0x665c50];
    for (let index = 0; index < this.capacity; index += 1) {
      const axis = index % 2 === 0 ? 'x' : 'z';
      const road = ((Math.floor(index / 2) % 5) - 2) * 36;
      const side = index % 4 < 2 ? 5.5 : -5.5;
      this.agents.push({
        x: axis === 'x' ? -78 + ((index * 17) % 155) : road + side,
        z: axis === 'x' ? road + side : -78 + ((index * 29) % 155),
        axis,
        direction: index % 3 === 0 ? -1 : 1,
        speed: 0.8 + (index % 4) * 0.11,
        phase: index * 0.65,
        clothing: clothes[index % clothes.length],
        trousers: trousers[index % trousers.length],
        squashed: false,
        squashCount: 0,
        squashFactor: 0,
        dead: false,
      });
    }
    this.agents.forEach((agent, index) => {
      this.torso.setColorAt(index, new THREE.Color(agent.clothing));
      this.leftArm.setColorAt(index, new THREE.Color(agent.clothing));
      this.rightArm.setColorAt(index, new THREE.Color(agent.clothing));
      this.leftLeg.setColorAt(index, new THREE.Color(agent.trousers));
      this.rightLeg.setColorAt(index, new THREE.Color(agent.trousers));
    });
    for (const mesh of this.meshes()) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private makeMesh(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    this.root.add(mesh);
    return mesh;
  }

  private meshes(): THREE.InstancedMesh[] {
    return [this.torso, this.head, this.leftArm, this.rightArm, this.leftLeg, this.rightLeg];
  }

  private updateMatrices(): void {
    for (let index = 0; index < this.activeCount; index += 1) {
      const agent = this.agents[index];
      const yaw =
        agent.axis === 'x'
          ? agent.direction > 0
            ? -Math.PI / 2
            : Math.PI / 2
          : agent.direction > 0
            ? Math.PI
            : 0;
      this.rotation.setFromAxisAngle(this.axisY, yaw);
      const swing = Math.sin(agent.phase) * 0.34;
      this.write(this.torso, index, agent, 0, 1.02, 0, 0);
      this.write(this.head, index, agent, 0, 1.56, 0, 0, 0.95);
      this.write(this.leftArm, index, agent, -0.32, 1.04, 0, -swing, 0.95);
      this.write(this.rightArm, index, agent, 0.32, 1.04, 0, swing, 0.95);
      this.write(this.leftLeg, index, agent, -0.13, 0.48, 0, swing, 0.93);
      this.write(this.rightLeg, index, agent, 0.13, 0.48, 0, -swing, 0.93);
    }
    for (const mesh of this.meshes()) mesh.instanceMatrix.needsUpdate = true;
  }

  private write(
    mesh: THREE.InstancedMesh,
    index: number,
    agent: PedestrianAgent,
    offsetX: number,
    y: number,
    offsetZ: number,
    swing: number,
    scaleFactor = 1,
  ): void {
    const s = agent.squashFactor;
    const scaleY = scaleFactor * (1 - 0.88 * s);
    const scaleXZ = scaleFactor * (1 + 0.52 * s);
    const finalY = y * (1 - 0.88 * s) + 0.04 * s;
    this.position.set(agent.x, finalY, agent.z);
    this.offset
      .set(offsetX * (1 + 0.52 * s), 0, offsetZ * (1 + 0.52 * s))
      .applyQuaternion(this.rotation);
    this.position.add(this.offset);
    this.localRotation.setFromAxisAngle(this.axisX, swing * (1 - s));
    this.finalRotation.copy(this.rotation).multiply(this.localRotation);
    this.scale.set(scaleXZ, scaleY, scaleXZ);
    this.matrix.compose(this.position, this.finalRotation, this.scale);
    mesh.setMatrixAt(index, this.matrix);
  }

  dispose(): void {
    for (const mesh of this.meshes()) {
      mesh.geometry.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((material) => material.dispose());
    }
  }
}
