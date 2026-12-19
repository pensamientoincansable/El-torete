import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { soundFX } from '../core/sound';
import { isMobileDevice } from '../core/quality';
import type { GroundHeightSampler } from '../scenes/ground-height';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';
import type { TrafficObstacle } from './historic-traffic';
import type { SidewalkGraph } from './sidewalk-graph';
import crowdStats from '../assets/personajes/optimized/crowd-stats.json';
import colorUrl from '../assets/personajes/optimized/color.webp?url';
import armLeftUrl from '../assets/personajes/optimized/crowd-armLeft.glb?url';
import armRightUrl from '../assets/personajes/optimized/crowd-armRight.glb?url';
import headUrl from '../assets/personajes/optimized/crowd-head.glb?url';
import legLeftUrl from '../assets/personajes/optimized/crowd-legLeft.glb?url';
import legRightUrl from '../assets/personajes/optimized/crowd-legRight.glb?url';
import torsoUrl from '../assets/personajes/optimized/crowd-torso.glb?url';

/** Radio del cuerpo para apartarse entre peatones y no pisarse. */
const SEPARATION = 0.7;
/**
 * Cuánto se desvía un peatón para esquivar a otro. Pequeño a propósito: la acera mide 2,2 m y
 * con un desvío mayor se saldría de ella (o pisaría la calzada, que está prohibido).
 */
const AVOID_STRENGTH = 0.22;
/** Coste extra de un tramo de cebra al calcular la ruta (un peatón no cruza a cada paso). */
const CROSSWALK_PENALTY = 70;
/** Cada cuánto, como mucho, se replantea el rumbo para apartarse de otro peatón. */
const AVOID_SECONDS = 0.9;

/** Un obstáculo de la acera (farola, árbol) que los peatones no deben atravesar. */
export interface CrowdObstacle {
  x: number;
  z: number;
  radius: number;
}

/** Lado de la celda de la rejilla de obstáculos de la acera. */
const OBSTACLE_CELL = 6;
/** Cuánto se aparta un peatón para dejar pasar al jugador cuando se le acerca. */
const YIELD_DISTANCE = 1.9;
/** Tiempo que tarda en rendirse y esquivarlo de verdad si el jugador insiste. */
const YIELD_PATIENCE = 1.6;

interface PedestrianAgent {
  x: number;
  z: number;
  /** Último punto confirmado fuera de la calzada; evita deriva acumulativa por desvíos laterales. */
  safeX: number;
  safeZ: number;
  /** Ruta que está siguiendo, como índices de nodo. Vacía hasta que se calcula la primera. */
  path: number[];
  /** Posición dentro de la ruta. */
  step: number;
  speed: number;
  /** Distancia acumulada; permite verificar que camina aunque termine cerca del punto de salida. */
  traveled: number;
  /** Velocidad de paseo, sin el pico de la huida: se usa para volver a su ritmo. */
  baseSpeed: number;
  phase: number;
  clothing: number;
  trousers: number;
  squashed: boolean;
  squashCount: number;
  squashFactor: number;
  dead: boolean;
  /** Dirección normalizada de la marcha, en el plano. */
  headingX: number;
  headingZ: number;
  /** Desvío temporal para esquivar a otro peatón (se disipa solo). */
  avoidX: number;
  avoidZ: number;
  avoidTimer: number;
  /** Mientras el reloj no llegue aquí, huye del jugador (le han asustado). */
  fleeUntil: number;
  /** De dónde viene el susto, para huir hacia el lado contrario. */
  fleeFromX: number;
  fleeFromZ: number;
  /** Segundos que lleva el jugador pegado sin dejarlo avanzar. */
  blockTimer: number;
  /** Enfriamiento del atropello: cuánto tarda en contar otro toque del jugador. */
  hitCooldown: number;
  /** Mientras el reloj no llegue aquí, rodea al jugador en vez de esperar. */
  slipUntil: number;
  /** `true` cuando el peatón acaba de ser sacado de un coche y huye hacia la acera más cercana. */
  returningToSidewalk: boolean;
}

/** Nombre de las piezas del LOD de multitud, en el orden que escribe `build-character-mesh.mjs`. */
const PIECES = ['head', 'torso', 'armLeft', 'armRight', 'legLeft', 'legRight'] as const;
type PieceName = (typeof PIECES)[number];
const PIECE_URLS: Record<PieceName, string> = {
  head: headUrl,
  torso: torsoUrl,
  armLeft: armLeftUrl,
  armRight: armRightUrl,
  legLeft: legLeftUrl,
  legRight: legRightUrl,
};
interface PieceInfo {
  pivot: number[];
}
const piecePivots: Record<PieceName, PieceInfo> = crowdStats.pieces as Record<PieceName, PieceInfo>;

/**
 * Peatones con la silueta del reparto (el protagonista usa el aventurero).
 *
 * La malla del jugador es un `SkinnedMesh` y eso no se puede instanciar: cada instancia tendría su
 * propia pila de matrices de huesos y WebGL2 no tiene `drawElementsInstanced` con huesos por
 * instancia sin extensiones. Así que el horneado sirve los peatones **en seis piezas rígidas**
 * (cabeza, torso, dos brazos, dos piernas) y cada pieza es una `InstancedMesh` para los 24 agentes.
 *
 * El resultado: **seis draw calls para los 24 peatones** (los mismos que el muñeco de cajas de
 * antes), pero con la silueta del personaje real, y el balanceo de brazos y piernas se hace
 * girando cada instancia alrededor de su articulación (hombro, cadera), que el horneado guarda.
 */
export class CrowdSystem {
  readonly root = new THREE.Group();
  private readonly capacity = 24;
  private readonly agents: PedestrianAgent[] = [];
  private readonly pieces = new Map<PieceName, THREE.InstancedMesh>();
  /** Doce personas repartidas por el barrio mantienen 2–4 visibles por ámbito urbano. */
  private activeCount = 12;
  private readonly rotation = new THREE.Quaternion();
  private readonly localRotation = new THREE.Quaternion();
  private readonly matrix = new THREE.Matrix4();
  private readonly agentMatrix = new THREE.Matrix4();
  private readonly pivotMatrix = new THREE.Matrix4();
  private readonly inversePivotMatrix = new THREE.Matrix4();
  private readonly swingMatrix = new THREE.Matrix4();
  private readonly origin = new THREE.Vector3();
  private readonly unitScale = new THREE.Vector3(1, 1, 1);
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private readonly axisX = new THREE.Vector3(1, 0, 0);
  /** Color temporal para `setColorAt` (se reutiliza para no crear un `Color` por instancia). */
  private readonly tint = new THREE.Color();
  private loaded = false;

  constructor(
    private readonly signals: TrafficSignalSystem,
    private readonly graph: SidewalkGraph,
    private readonly groundHeightAt: GroundHeightSampler = () => 0,
  ) {
    this.initializeAgents();
    void this.loadModel();
  }

  /**
   * Carga las seis piezas y la textura una sola vez. Mientras llegan, los peatones no se dibujan:
   * preferible a enseñar cajas que no pegan con el resto del juego.
   */
  private async loadModel(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const texture = await new THREE.TextureLoader().loadAsync(colorUrl);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = false;
      texture.anisotropy = isMobileDevice() ? 1 : 4;
      // Mismo sombreado opaco que los NPCs (`character-model.ts`): `color.webp` no tiene canal
      // alfa, y las seis piezas re-horneadas son herméticas con normales exteriores coherentes.
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.84,
        metalness: 0,
        emissive: 0x28231d,
        emissiveIntensity: 0.28,
        transparent: false,
        depthWrite: true,
        side: THREE.FrontSide,
      });
      const models = await Promise.all(PIECES.map((piece) => loader.loadAsync(PIECE_URLS[piece])));
      models.forEach((model, index) => {
        const piece = PIECES[index];
        const sources: THREE.Mesh[] = [];
        model.scene.traverse((object) => {
          if (object instanceof THREE.Mesh) sources.push(object);
        });
        const source = sources[0];
        if (!source) return;
        const geometry = source.geometry;
        // El atributo de región no hace falta en los peatones: cada pieza tiñe un solo color.
        geometry.deleteAttribute('aregion');
        const mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
        mesh.name = `crowd-${piece}`;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.pieces.set(piece, mesh);
        this.root.add(mesh);
      });
      this.loaded = this.pieces.size === PIECES.length;
      // Los colores por instancia solo existen tras el primer `setColorAt`; se pintan ahora.
      this.initializeAgents();
      this.setDensity(this.activeCount / this.capacity);
      this.updateMatrices();
    } catch {
      // Sin assets, la ciudad sigue funcionando sin peatones.
      this.loaded = false;
    }
  }

  /**
   * Fija los obstáculos de las aceras (farolas y troncos de árbol). Se llama al arrancar y cuando
   * terminan de planificarse los árboles, que llegan por red.
   */
  setObstacles(obstacles: CrowdObstacle[]): void {
    this.obstacleGrid = new Map();
    for (const obstacle of obstacles) {
      const cell = `${Math.floor(obstacle.x / OBSTACLE_CELL)},${Math.floor(obstacle.z / OBSTACLE_CELL)}`;
      const bucket = this.obstacleGrid.get(cell);
      if (bucket) bucket.push(obstacle);
      else this.obstacleGrid.set(cell, [obstacle]);
    }
  }

  /**
   * Empuja al peatón fuera de las farolas y los troncos que tenga al alcance. Se trabaja celda a
   * celda sin montar una lista con todos los obstáculos cercanos: eso creaba un array por peatón y
   * fotograma, y en un móvil la basura del recolector se nota.
   */
  private pushOutOfObstacles(
    step: { x: number; z: number },
    targetX: number,
    targetZ: number,
  ): void {
    let stepX = targetX;
    let stepZ = targetZ;
    if (this.obstacleGrid.size === 0) return;
    const cellX = Math.floor(stepX / OBSTACLE_CELL);
    const cellZ = Math.floor(stepZ / OBSTACLE_CELL);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = this.obstacleGrid.get(`${cellX + dx},${cellZ + dz}`);
        if (!bucket) continue;
        for (let index = 0; index < bucket.length; index += 1) {
          const obstacle = bucket[index];
          const gapX = stepX - obstacle.x;
          const gapZ = stepZ - obstacle.z;
          const gap = Math.hypot(gapX, gapZ);
          const clearance = obstacle.radius + 0.32;
          if (gap >= clearance || gap < 0.001) continue;
          const push = (clearance - gap) * 0.9;
          stepX += (gapX / gap) * push;
          stepZ += (gapZ / gap) * push;
        }
      }
    }
    step.x = stepX;
    step.z = stepZ;
  }

  /** El mundo avisa aquí de cada atropello mortal (para la puntuación). */
  setOnPedestrianKilled(callback: (() => void) | null): void {
    this.onPedestrianKilled = callback;
  }

  setDensity(density: number): void {
    const count = Math.round(this.capacity * THREE.MathUtils.clamp(density, 0, 1));
    // Nunca más agentes que los creados: `update` los recorre por índice.
    // La densidad gráfica nunca debe crear aglomeraciones de seis o siete personas en un cruce.
    this.activeCount = Math.min(12, count, Math.max(1, this.agents.length));
    for (const mesh of this.meshes()) mesh.count = this.activeCount;
    this.updateMatrices();
  }

  /**
   * Obstáculos móviles para el tráfico. Los coches frenan ante cualquier peatón que esté entrando
   * o circulando por una cebra en vez de atravesarlo; se reutiliza una lista pequeña por fotograma.
   */
  trafficObstacles(): TrafficObstacle[] {
    const obstacles: TrafficObstacle[] = [];
    for (let index = 0; index < this.activeCount; index += 1) {
      const agent = this.agents[index];
      if (agent.dead || !this.onRoadway(agent.x, agent.z)) continue;
      obstacles.push({ x: agent.x, z: agent.z, radius: 0.55 });
    }
    return obstacles;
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
    // Le cambia el destino: se va a la otra punta del barrio y aprieta el paso. Al recalcular la
    // ruta desde donde está, sale corriendo en dirección contraria, que es lo que se espera.
    nearest.path = [];
    nearest.step = 0;
    // El pico de la huida no se acumula: se mide desde su paso normal, y al acabar vuelve a él.
    nearest.speed = Math.min(2.2, nearest.baseSpeed + 0.7);
    nearest.fleeUntil = this.clock + 6;
    // Se guarda de dónde viene el susto: `repath` elegirá un destino **al otro lado** del mapa.
    nearest.fleeFromX = x;
    nearest.fleeFromZ = z;
    return true;
  }

  /**
   * ¿Hay un peatón pisando al jugador? Se usa para no dejarlo atrapado entre dos: si ya está
   * encima de uno, se le permite moverse para salir, aunque su destino quede ocupado.
   */
  underfoot(radius: number): boolean {
    if (!this.playerPosition) return false;
    return this.collides(this.playerPosition.x, this.playerPosition.z, radius);
  }

  /**
   * Hace salir a pie a un conductor al que el jugador acaba de robar el coche. Reutiliza el
   * agente menos visible (más lejano) para mantener las seis `InstancedMesh` de tamaño fijo, lo
   * coloca junto a la puerta y lo hace huir hacia la acera más cercana.
   */
  spawnEjectedPedestrian(x: number, z: number, awayFromX: number, awayFromZ: number): void {
    if (this.agents.length === 0 || this.graph.nodes.length === 0) return;
    if (this.activeCount === 0) {
      this.activeCount = 1;
      for (const mesh of this.meshes()) mesh.count = this.activeCount;
    }
    let chosenIndex = 0;
    let bestScore = -Infinity;
    for (let index = 0; index < this.activeCount; index += 1) {
      const candidate = this.agents[index];
      if (candidate.dead) {
        chosenIndex = index;
        break;
      }
      const dist = Math.hypot(candidate.x - awayFromX, candidate.z - awayFromZ);
      const score = candidate.returningToSidewalk ? dist - 200 : dist;
      if (score > bestScore) {
        bestScore = score;
        chosenIndex = index;
      }
    }
    const agent = this.agents[chosenIndex];
    const awayX = x - awayFromX;
    const awayZ = z - awayFromZ;
    const awayLen = Math.hypot(awayX, awayZ) || 1;
    const dirX = awayX / awayLen;
    const dirZ = awayZ / awayLen;

    let targetNode = 0;
    let bestNodeScore = Infinity;
    for (let index = 0; index < this.graph.nodes.length; index += 1) {
      const node = this.graph.nodes[index];
      if (this.onRoadway(node.x, node.z)) continue;
      const dist = Math.hypot(node.x - x, node.z - z);
      const align = ((node.x - x) * dirX + (node.z - z) * dirZ) / (dist || 1);
      // Prefiere una acera cercana y situada en el sentido de huida (alejándose del coche).
      const score = dist - align * 4;
      if (score < bestNodeScore) {
        bestNodeScore = score;
        targetNode = index;
      }
    }
    const safe = this.graph.nodes[targetNode];
    agent.x = x;
    agent.z = z;
    agent.safeX = safe.x;
    agent.safeZ = safe.z;
    agent.path = [targetNode];
    agent.step = 0;
    agent.dead = false;
    agent.squashed = false;
    agent.squashCount = 0;
    agent.squashFactor = 0;
    agent.hitCooldown = 1.4;
    agent.blockTimer = 0;
    agent.avoidTimer = 0;
    agent.slipUntil = 0;
    agent.headingX = dirX;
    agent.headingZ = dirZ;
    agent.fleeFromX = awayFromX;
    agent.fleeFromZ = awayFromZ;
    agent.fleeUntil = this.clock + 11;
    agent.speed = agent.baseSpeed * 1.35;
    agent.returningToSidewalk = this.onRoadway(x, z);
    this.updateMatrices();
  }

  collides(x: number, z: number, radius: number): boolean {
    return this.agents
      .slice(0, this.activeCount)
      .some(
        (agent) =>
          !(agent.returningToSidewalk && agent.hitCooldown > 0) &&
          Math.hypot(agent.x - x, agent.z - z) < radius + 0.32,
      );
  }

  update(
    delta: number,
    player?: { x: number; z: number; radius?: number },
    canMoveTo: (x: number, z: number) => boolean = () => true,
  ): void {
    void canMoveTo;
    this.clock += delta;
    this.playerPosition = player ? { x: player.x, z: player.z } : null;
    const colliderRadius = player?.radius ?? 0.55;
    for (let index = 0; index < this.activeCount; index += 1) {
      const agent = this.agents[index];
      if (agent.dead) {
        agent.squashFactor = 1;
        continue;
      }

      const isColliding =
        !!player &&
        !(agent.returningToSidewalk && agent.hitCooldown > 0) &&
        Math.hypot(agent.x - player.x, agent.z - player.z) < colliderRadius + 0.35;

      if (isColliding) {
        agent.hitCooldown = 0.45;
        if (!agent.squashed) {
          agent.squashed = true;
          agent.squashCount += 1;
          soundFX.playSquash();
          if (agent.squashCount >= 3) {
            agent.dead = true;
            agent.squashFactor = 1;
            this.onPedestrianKilled?.();
            continue;
          }
        }
        agent.squashFactor = Math.min(1, agent.squashFactor + delta * 14);
      } else {
        // Se cuenta como "ya no está aplastado" solo cuando el jugador lleva un rato sin tocarlo:
        // con un margen corto, un coche que pasa por encima contaba un solo toque aunque lo
        // hubiera pillado tres veces seguidas.
        agent.hitCooldown = Math.max(0, (agent.hitCooldown ?? 0) - delta);
        if (agent.hitCooldown <= 0) agent.squashed = false;
        agent.squashFactor = Math.max(0, agent.squashFactor - delta * 8);
      }

      // Sin ruta no hay a dónde ir: se calcula una nueva.
      if (agent.step >= agent.path.length) this.repath(agent);

      const targetIndex = agent.path[Math.min(agent.step, agent.path.length - 1)];
      const target = this.graph.nodes[targetIndex];
      if (!target) continue;
      const dx = target.x - agent.x;
      const dz = target.z - agent.z;
      const distance = Math.hypot(dx, dz);

      if (distance < 0.3) {
        // Nodo alcanzado: si queda ruta, se sigue; si no, se pide otra.
        agent.step += 1;
        if (agent.step >= agent.path.length) this.repath(agent);
        continue;
      }

      // Paso de cebra: se espera en la acera si el semáforo tiene verde para los coches.
      const previousIndex = agent.path[Math.max(0, agent.step - 1)];
      const prevNode = this.graph.nodes[previousIndex] ?? target;
      const segmentLength = Math.hypot(target.x - prevNode.x, target.z - prevNode.z) || 1;
      if (
        this.isCrossing(previousIndex, targetIndex) &&
        this.waitForSignal(previousIndex, targetIndex)
      ) {
        agent.phase += delta * 0.5;
        continue;
      }

      let moveX = dx / distance;
      let moveZ = dz / distance;
      if (agent.avoidTimer > 0) {
        agent.avoidTimer = Math.max(0, agent.avoidTimer - delta);
        const fade = Math.min(1, agent.avoidTimer / AVOID_SECONDS);
        // Desvío corto: la acera mide 2,2 m y el peatón no puede salirse de ella para esquivar.
        moveX += agent.avoidX * AVOID_STRENGTH * fade;
        moveZ += agent.avoidZ * AVOID_STRENGTH * fade;
        const length = Math.hypot(moveX, moveZ) || 1;
        moveX /= length;
        moveZ /= length;
      }

      /**
       * El jugador está delante: el peatón se aparta a un lado para dejarle pasar, en vez de
       * seguir de frente y chocar (que es lo que hacía, y con el jugador bloqueado por los
       * peatones se quedaban los dos trabados como dos coches de choque).
       *
       * Si el jugador insiste durante más de un segundo y medio sin moverse, el peatón se rinde y
       * le rodea: nadie se queda atascado en una acera por un peatón que no se aparta.
       */
      const playerDistance = player ? Math.hypot(agent.x - player.x, agent.z - player.z) : 99;
      let towardsPlayerX = 0;
      let towardsPlayerZ = 0;
      if (player && playerDistance < YIELD_DISTANCE) {
        agent.blockTimer += delta;
        towardsPlayerX = (player.x - agent.x) / (playerDistance || 1);
        towardsPlayerZ = (player.z - agent.z) / (playerDistance || 1);
        const approaching = agent.headingX * towardsPlayerX + agent.headingZ * towardsPlayerZ;
        // Se aparta hacia el lado contrario al jugador (perpendicular a la marcha).
        agent.avoidX = -towardsPlayerZ;
        agent.avoidZ = towardsPlayerX;
        agent.avoidTimer = AVOID_SECONDS;
        // Rodear al jugador es el último recurso y solo para no quedarse trabado: si se rindiera
        // siempre, el peatón esquivaría al coche que lo va a atropellar y no habría atropellos
        // (era el fallo: el muñeco se escabullía justo antes del golpe).
        if (agent.blockTimer > YIELD_PATIENCE && approaching > 0.3) {
          agent.slipUntil = this.clock + 1.2;
          agent.blockTimer = 0;
        }
      } else {
        agent.blockTimer = Math.max(0, agent.blockTimer - delta * 1.5);
      }

      const fleeing = this.clock < agent.fleeUntil;
      // Se le pasa el susto: recupera su paso de paseo (sin bajar de su velocidad base).
      if (!fleeing && agent.speed > agent.baseSpeed) {
        agent.speed = Math.max(agent.baseSpeed, agent.speed - delta * 0.6);
      }
      const step = agent.speed * (fleeing ? 1.7 : 1) * delta;
      let nextX = agent.x + moveX * step;
      let nextZ = agent.z + moveZ * step;
      // Rodea el mobiliario de la acera: si el paso siguiente cae dentro de una farola o de un
      // tronco, se aparta hacia un lado. Es un empuje suave, no un choque, para que la marcha
      // siga viéndose natural y nadie se quede clavado contra un poste.
      this.pushed.x = nextX;
      this.pushed.z = nextZ;
      this.pushOutOfObstacles(this.pushed, nextX, nextZ);
      nextX = this.pushed.x;
      nextZ = this.pushed.z;

      // Si se ha rendido a rodear al jugador, se le deja acercarse: si no, seguiría apartándose
      // en el sitio y el atasco no se resolvería nunca.
      if (this.clock < agent.slipUntil && player && playerDistance < YIELD_DISTANCE) {
        nextX = agent.x + (agent.headingX * 0.9 + -towardsPlayerZ * 0.45) * step;
        nextZ = agent.z + (agent.headingZ * 0.9 + towardsPlayerX * 0.45) * step;
      }
      // Regla dura: fuera de un paso de cebra, el peatón no puede pisar la calzada. Si el desvío
      // lo saca, se vuelve a la línea del tramo. Es lo que garantiza el requisito del juego: los
      // peatones se ven por la acera y solo pisan asfalto donde está pintada la banda.
      const mayCrossRoad = agent.returningToSidewalk || this.isCrossing(previousIndex, targetIndex);
      if (!mayCrossRoad && this.onRoadway(nextX, nextZ)) {
        const t = Math.max(
          0,
          Math.min(
            1,
            ((agent.x - prevNode.x) * (target.x - prevNode.x) +
              (agent.z - prevNode.z) * (target.z - prevNode.z)) /
              (segmentLength * segmentLength),
          ),
        );
        const px = prevNode.x + (target.x - prevNode.x) * t;
        const pz = prevNode.z + (target.z - prevNode.z) * t;
        // Proyección exacta, no mezcla: esa mezcla dejaba un 15 % de la esquiva sobre el asfalto
        // y acumulaba deriva fotograma a fotograma en diagonales y esquinas.
        if (this.onRoadway(px, pz)) {
          nextX = agent.x;
          nextZ = agent.z;
        } else {
          nextX = px;
          nextZ = pz;
        }
      }
      if (!mayCrossRoad && this.onRoadway(nextX, nextZ)) {
        const safeNode = [prevNode, target]
          .filter((node) => !this.onRoadway(node.x, node.z))
          .sort(
            (a, b) =>
              Math.hypot(a.x - agent.x, a.z - agent.z) - Math.hypot(b.x - agent.x, b.z - agent.z),
          )[0];
        if (safeNode) {
          nextX = safeNode.x;
          nextZ = safeNode.z;
        } else {
          nextX = agent.x;
          nextZ = agent.z;
        }
      }
      agent.traveled += Math.hypot(nextX - agent.x, nextZ - agent.z);
      agent.x = nextX;
      agent.z = nextZ;
      if (!mayCrossRoad && this.onRoadway(agent.x, agent.z)) {
        // Never retain a stale safe point from another segment: choose the nearest endpoint
        // of the current sidewalk edge, then fall back to the saved position only if it is safe.
        const safeNode = [prevNode, target].find((node) => !this.onRoadway(node.x, node.z));
        if (safeNode) {
          agent.x = safeNode.x;
          agent.z = safeNode.z;
        } else if (!this.onRoadway(agent.safeX, agent.safeZ)) {
          agent.x = agent.safeX;
          agent.z = agent.safeZ;
        } else {
          agent.x = prevNode.x;
          agent.z = prevNode.z;
        }
      }
      if (!this.onRoadway(agent.x, agent.z)) {
        agent.safeX = agent.x;
        agent.safeZ = agent.z;
        agent.returningToSidewalk = false;
      }
      agent.headingX = moveX;
      agent.headingZ = moveZ;
      agent.phase += delta * agent.speed * (fleeing ? 8 : 5);

      // Apartarse de otros peatones: si hay uno pegado, se desvía un poco y lo deja pasar. Se
      // reparte el coste entre los agentes para no hacer un bucle interno de N por N cada fotograma.
      if ((index + this.sweep) % 7 === 0) {
        for (let other = 0; other < this.activeCount; other += 1) {
          if (other === index) continue;
          const mate = this.agents[other];
          if (mate.dead) continue;
          const gapX = agent.x - mate.x;
          const gapZ = agent.z - mate.z;
          const gap = Math.hypot(gapX, gapZ);
          if (gap > SEPARATION || gap < 0.001) continue;
          agent.avoidX = gapX / gap;
          agent.avoidZ = gapZ / gap;
          agent.avoidTimer = AVOID_SECONDS;
          break;
        }
      }
    }
    // Final invariant pass after all per-agent movement and obstacle avoidance. This also covers
    // agents whose path was just recalculated or whose crowd separation changed their heading.
    for (const agent of this.agents) {
      if (agent.dead || agent.returningToSidewalk || !this.onRoadway(agent.x, agent.z)) continue;
      const from = agent.path[Math.max(0, agent.step - 1)];
      const to = agent.path[agent.step];
      if (from !== undefined && to !== undefined && this.isCrossing(from, to)) continue;
      if (!this.onRoadway(agent.safeX, agent.safeZ)) {
        agent.x = agent.safeX;
        agent.z = agent.safeZ;
      } else {
        const safe = this.graph.nodes[agent.path[Math.max(0, agent.step - 1)]];
        if (safe && !this.onRoadway(safe.x, safe.z)) {
          agent.x = safe.x;
          agent.z = safe.z;
          agent.safeX = safe.x;
          agent.safeZ = safe.z;
        }
      }
    }
    this.sweep += 1;
    this.updateMatrices();
  }

  /**
   * ¿El punto cae sobre la calzada de alguna calle? Es la comprobación que impide que un peatón
   * pise asfalto fuera de un paso de cebra, aunque la esquiva o el camino lo empujen hacia allí.
   */
  private onRoadway(x: number, z: number): boolean {
    return this.graph.isRoad(x, z);
  }

  /** Reloj propio de la multitud, para las huidas y los enfriamientos. */
  private clock = 0;
  /** Contador de barridos para repartir el coste del apartado entre los agentes. */
  private sweep = 0;
  /** Callback de atropello, fijado por `world` en el constructor. */
  private onPedestrianKilled: (() => void) | null = null;
  /** Última posición del jugador: se guarda para saber si un peatón le está pisando. */
  private playerPosition: { x: number; z: number } | null = null;
  /**
   * Farolas y árboles de las aceras. Los peatones los rodean: sin esto, van pegados a la línea
   * de la acera y los atraviesan, porque están plantados justo en esa línea.
   *
   * Se guardan en una rejilla de 6 m para no recorrer los ~300 obstáculos de cada peatón en cada
   * fotograma: solo se miran los de su celda y las vecinas.
   */
  private obstacleGrid = new Map<string, CrowdObstacle[]>();
  /** Vector reutilizado para el empuje de obstáculos (no se crea uno por peatón y fotograma). */
  private readonly pushed = { x: 0, z: 0 };

  /**
   * Calcula una ruta nueva para el agente desde su nodo actual hasta un destino elegido al azar.
   * El destino se toma lejos (a más de 40 m) para que el paseo se note: los peatones del juego
   * tienen que verse recorriendo el barrio, no dando vueltas a una manzana.
   */
  private repath(agent: PedestrianAgent): void {
    const start = this.graph.nearest(agent.x, agent.z);
    const startNode = this.graph.nodes[start];
    let best: number[] | null = null;
    const fleeing = this.clock < agent.fleeUntil;
    // Se prueban varios destinos al azar y se queda con la ruta más larga que encuentre.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const goal = Math.floor(Math.random() * this.graph.nodes.length);
      // El destino no puede ser el nodo en el que ya está: una ruta de un solo punto lo dejaría
      // girando en el sitio sin avanzar (y repitiendo el cálculo en cada fotograma).
      if (goal === start) continue;
      const goalNode = this.graph.nodes[goal];
      if (Math.hypot(goalNode.x - agent.x, goalNode.z - agent.z) < 45) continue;
      // Huyendo: el destino tiene que estar más lejos del susto que el propio peatón, o volvería
      // a pasar por delante del jugador que lo ha espantado.
      if (
        fleeing &&
        Math.hypot(goalNode.x - agent.fleeFromX, goalNode.z - agent.fleeFromZ) <
          Math.hypot(agent.x - agent.fleeFromX, agent.z - agent.fleeFromZ) + 20
      ) {
        continue;
      }
      const path = this.findPath(start, goal);
      // Una ruta de menos de dos nodos no lleva a ninguna parte.
      if (!path || path.length < 2) continue;
      if (!best || path.length > best.length) best = path;
      if (best.length > 6) break;
    }
    if (!best) {
      // Sin destino lejano (por ejemplo, en una esquina aislada), se va al nodo de al lado.
      const neighbours = startNode.links;
      const pick = neighbours[Math.floor(Math.random() * neighbours.length)];
      best = pick ? [start, pick.to] : [start];
    }
    agent.path = best;
    agent.step = best.length > 1 ? 1 : 0;
  }

  /**
   * Camino más corto entre dos nodos con Dijkstra. El grafo es diminuto (140 nodos), así que
   * incluso con un `findMin` lineal es barato, y los peatones solo lo llaman al llegar al final
   * de su ruta, no cada fotograma.
   *
   * Los tramos de cebra llevan un coste extra: un peatón de verdad no cruza la calle a cada paso
   * si puede seguir por la misma acera, y así se reparten por el barrio en vez de quedarse todos
   * cerca de los cruces.
   */
  private findPath(from: number, to: number): number[] | null {
    if (from === to) return [from];
    const count = this.graph.nodes.length;
    const distance = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
    const previous = new Int32Array(count).fill(-1);
    const visited = new Uint8Array(count);
    distance[from] = 0;
    for (let iteration = 0; iteration < count; iteration += 1) {
      let current = -1;
      let best = Number.POSITIVE_INFINITY;
      for (let node = 0; node < count; node += 1) {
        if (!visited[node] && distance[node] < best) {
          best = distance[node];
          current = node;
        }
      }
      if (current === -1) break;
      if (current === to) break;
      visited[current] = 1;
      for (const link of this.graph.nodes[current].links) {
        // Cruzar la calle se penaliza: un peatón de verdad no cruza en cada esquina, y así se
        // reparten por todas las aceras del barrio en vez de quedarse orbitando los cruces.
        const cost = link.length + (link.crosswalk ? CROSSWALK_PENALTY : 0);
        const candidate = distance[current] + cost;
        if (candidate < distance[link.to]) {
          distance[link.to] = candidate;
          previous[link.to] = current;
        }
      }
    }
    if (!Number.isFinite(distance[to])) return null;
    const path: number[] = [];
    for (let node = to; node !== -1; node = previous[node]) {
      path.push(node);
      if (node === from) break;
    }
    if (path[path.length - 1] !== from) return null;
    return path.reverse();
  }

  /** ¿El tramo `from → to` cruza la calzada por un paso de cebra? */
  private isCrossing(from: number, to: number): boolean {
    if (from === to) return false;
    const link = this.graph.nodes[from]?.links.find((entry) => entry.to === to);
    return link?.crosswalk ?? false;
  }

  /**
   * ¿Tiene que esperar el peatón antes de cruzar? Solo espera si la calle que va a cruzar tiene
   * el semáforo en verde para los coches; pide el paso y, si no hay semáforo, cruza.
   */
  private waitForSignal(from: number, to: number): boolean {
    const crossing = this.graph.nodes[from]?.links.find((link) => link.to === to)?.crossing;
    if (!crossing) return false;
    // Los controladores se consultan por intersección. Para cruces no semaforizados
    // `phase` devuelve none y se cruza sin esperar, como en una calle residencial.
    const fromNode = this.graph.nodes[from];
    const toNode = this.graph.nodes[to];
    // Si el peatón cruza en X, los coches que debe detener circulan en Z, y viceversa.
    const roadAxis = Math.abs(toNode.x - fromNode.x) > Math.abs(toNode.z - fromNode.z) ? 'z' : 'x';
    const phase = this.signals.phase(crossing.x, crossing.z, roadAxis);
    if (phase === 'none' || phase === 'red') return false;
    this.signals.requestCrossing(crossing.x, crossing.z, roadAxis);
    return true;
  }

  /**
   * Crea los agentes una sola vez y, cuando las piezas ya están cargadas, pinta cada instancia con
   * el color de su región: la cabeza (pelo incluido) de un tono, la ropa de otro y el pantalón de
   * otro. Es el mismo reparto que el `aregion` del jugador, pero aquí cada pieza es un color plano
   * porque los peatones se ven de lejos.
   */
  private initializeAgents(): void {
    const clothes = [
      0x385d63, 0xc57955, 0x84734f, 0x665178, 0x49654b, 0x9b4543, 0x49718d, 0xd0ad52,
    ];
    const trousers = [0x393842, 0x4d4a46, 0x414c52, 0x665c50];
    if (this.agents.length === 0) {
      // Reparto por la red: cada agente empieza en un tramo distinto de acera, a mitad de camino,
      // y su ruta se calculará en el primer `update`.
      const candidates: Array<{ from: number; to: number }> = [];
      this.graph.nodes.forEach((node, from) => {
        for (const link of node.links) {
          if (link.crosswalk) continue;
          const target = this.graph.nodes[link.to];
          const midpointX = (node.x + target.x) / 2;
          const midpointZ = (node.z + target.z) / 2;
          if (!this.graph.isRoad(midpointX, midpointZ)) candidates.push({ from, to: link.to });
        }
      });
      for (let index = 0; index < this.capacity; index += 1) {
        // Se reparte en diagonal por la lista: da un punto de partida distinto a cada agente sin
        // que dos caigan en la misma acera.
        const pick = candidates[(index * 37) % Math.max(1, candidates.length)] ?? {
          from: 0,
          to: 0,
        };
        const node = this.graph.nodes[pick.from];
        const target = this.graph.nodes[pick.to];
        // Spawn sobre un nodo válido de acera. Iniciar a mitad del enlace y calcular después
        // una ruta desde el nodo más cercano creaba una diagonal inicial fuera de la red.
        const initialX = node.x;
        const initialZ = node.z;
        const length = Math.hypot(target.x - node.x, target.z - node.z) || 1;
        this.agents.push({
          x: initialX,
          z: initialZ,
          safeX: initialX,
          safeZ: initialZ,
          path: [],
          step: 0,
          speed: 1.3 + (index % 4) * 0.12,
          traveled: 0,
          baseSpeed: 1.3 + (index % 4) * 0.12,
          phase: index * 0.65,
          clothing: clothes[index % clothes.length],
          trousers: trousers[index % trousers.length],
          squashed: false,
          squashCount: 0,
          squashFactor: 0,
          dead: false,
          headingX: (target.x - node.x) / length,
          headingZ: (target.z - node.z) / length,
          avoidX: 0,
          avoidZ: 0,
          avoidTimer: 0,
          fleeUntil: 0,
          blockTimer: 0,
          hitCooldown: 0,
          slipUntil: 0,
          fleeFromX: 0,
          fleeFromZ: 0,
          returningToSidewalk: false,
        });
      }
    }
    // Las piezas se tiñen por instancia; `instanceColor` solo existe después del primer
    // `setColorAt`, y crearlo ya aquí (aunque las piezas aún no hayan llegado) deja el material
    // listo para el primer fotograma.
    if (!this.loaded) return;
    const head = this.pieces.get('head');
    const torso = this.pieces.get('torso');
    const armLeft = this.pieces.get('armLeft');
    const armRight = this.pieces.get('armRight');
    const legLeft = this.pieces.get('legLeft');
    const legRight = this.pieces.get('legRight');
    if (!head || !torso || !armLeft || !armRight || !legLeft || !legRight) return;
    this.agents.forEach((_agent, index) => {
      // El aventurero ya lleva piel y ropa en su atlas. Teñir cada pieza como se hacía con el niño
      // rizado multiplicaba la textura hasta dejarla casi negra y acentuaba visualmente las juntas.
      for (const piece of [head, torso, armLeft, armRight, legLeft, legRight]) {
        piece.setColorAt(index, this.tint.setHex(0xffffff));
      }
    });
    for (const mesh of this.meshes()) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private meshes(): THREE.InstancedMesh[] {
    return PIECES.map((piece) => this.pieces.get(piece)).filter(
      (mesh): mesh is THREE.InstancedMesh => mesh !== undefined,
    );
  }

  /**
   * Coloca las seis piezas de cada agente.
   *
   * Las piezas ya vienen en coordenadas de juego y **con la pose del `idle` horneada** (los pies en
   * y = 0, la coronilla en 1,73), así que no hay que recolocarlas: basta con girarlas alrededor de
   * su articulación. Sin esa pose salían con los brazos abiertos en A, que como peatón canta. El
   * horneado guarda la articulación de cada pieza en `crowd-stats.json` y aquí se aplica la
   * rotación como `T(pivote)·R·T(−pivote)`, que gira la pieza sin moverla de sitio.
   *
   * El balanceo de brazos y piernas y el aplastado por atropello entran en la misma matriz: el
   * aplastado es una escala que se aplica al agente entero (piernas, torso, brazos y cabeza) y
   * por eso se compone **antes** del pivote, para que todo baje junto contra el suelo.
   */
  private updateMatrices(): void {
    // Sin agentes creados o sin piezas cargadas no hay nada que escribir; los agentes se crean en
    // el constructor y las piezas llegan por red, así que puede haber llamadas en el intermedio.
    if (this.agents.length === 0 || this.pieces.size === 0) return;
    const count = Math.min(this.activeCount, this.agents.length);
    for (let index = 0; index < count; index += 1) {
      const agent = this.agents[index];
      // El modelo del personaje mira a **+z** (la nariz está en z = +0,28). Los muñecos de cajas
      // que había antes miraban a −z, así que con la tabla antigua los peatones andaban de
      // espaldas: girada media vuelta, la nariz va por delante.
      // El modelo mira a +z; para que mire hacia donde camina, se gira el rumbo a un ángulo.
      const yaw = Math.atan2(agent.headingX, agent.headingZ);
      this.rotation.setFromAxisAngle(this.axisY, yaw);
      // Un arco moderado mantiene un paso legible sin abrir las seis piezas rígidas en las juntas.
      // El valor anterior (0,42 rad) exageraba la zancada y daba la impresión de cuerpo fragmentado.
      const swing = Math.sin(agent.phase) * 0.18;
      const squash = agent.squashFactor;
      const scaleY = 1 - 0.88 * squash;
      const scaleXZ = 1 + 0.52 * squash;
      // El agente entero: posición a ras de la superficie real, giro de la marcha y aplastado.
      const groundY = this.groundHeightAt(agent.x, agent.z);
      const stepBob = Math.abs(Math.sin(agent.phase)) * 0.025 * (1 - squash);
      this.position.set(agent.x, groundY + 0.02 * squash + stepBob, agent.z);
      this.scale.set(scaleXZ, scaleY, scaleXZ);
      this.agentMatrix.compose(this.position, this.rotation, this.scale);
      // La marcha afecta a todo el cuerpo: pelvis/torso acompañan la zancada, la cabeza compensa
      // y los brazos oscilan en oposición. Así deja de parecer una imagen con piernas pegadas.
      this.writePiece('torso', index, -swing * 0.16);
      this.writePiece('head', index, swing * 0.06);
      this.writePiece('armLeft', index, -swing * 1.35);
      this.writePiece('armRight', index, swing * 1.35);
      this.writePiece('legLeft', index, swing);
      this.writePiece('legRight', index, -swing);
    }
    for (const mesh of this.meshes()) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Escribe la matriz de una pieza: pivote de su articulación, giro y el agente completo. */
  private writePiece(piece: PieceName, index: number, swing: number): void {
    const mesh = this.pieces.get(piece);
    if (!mesh) return;
    const pivot = piecePivots[piece].pivot;
    // El aplastado reduce también el giro: un peatón pisado deja de bracear.
    this.localRotation.setFromAxisAngle(this.axisX, swing * (1 - this.agents[index].squashFactor));
    this.pivotMatrix.makeTranslation(pivot[0], pivot[1], pivot[2]);
    // Vectores propios: `position` y `scale` acaban de usarse para la matriz del agente y no se
    // pueden pisar aquí, o todos los peatones acabarían amontonados en el origen.
    this.swingMatrix.compose(this.origin, this.localRotation, this.unitScale);
    this.inversePivotMatrix.makeTranslation(-pivot[0], -pivot[1], -pivot[2]);
    this.matrix
      .copy(this.agentMatrix)
      .multiply(this.pivotMatrix)
      .multiply(this.swingMatrix)
      .multiply(this.inversePivotMatrix);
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
