import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { soundFX } from '../core/sound';
import { CROSSWALK_OFFSET, ROAD_POSITIONS, isRoundabout } from '../scenes/city-layout';
import type { TrafficSignalSystem } from '../scenes/traffic-signals';
import crowdStats from '../assets/personajes/optimized/crowd-stats.json';
import colorUrl from '../assets/personajes/optimized/color.webp?url';
import armLeftUrl from '../assets/personajes/optimized/crowd-armLeft.glb?url';
import armRightUrl from '../assets/personajes/optimized/crowd-armRight.glb?url';
import headUrl from '../assets/personajes/optimized/crowd-head.glb?url';
import legLeftUrl from '../assets/personajes/optimized/crowd-legLeft.glb?url';
import legRightUrl from '../assets/personajes/optimized/crowd-legRight.glb?url';
import torsoUrl from '../assets/personajes/optimized/crowd-torso.glb?url';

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
 * Peatones con la silueta del personaje principal.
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
  private activeCount = 17;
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

  constructor(private readonly signals: TrafficSignalSystem) {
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
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.9,
        metalness: 0,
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

  setDensity(density: number): void {
    const count = Math.round(this.capacity * THREE.MathUtils.clamp(density, 0, 1));
    // Nunca más agentes que los creados: `update` los recorre por índice.
    this.activeCount = Math.min(count, Math.max(1, this.agents.length));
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
    const hair = [0xffffff, 0xd9b48f, 0x8a5a3b, 0xffffff];
    if (this.agents.length === 0) {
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
    this.agents.forEach((agent, index) => {
      const tone = hair[index % hair.length];
      head.setColorAt(index, this.tint.setHex(tone === 0xffffff ? 0x2b201d : tone));
      torso.setColorAt(index, this.tint.setHex(agent.clothing));
      armLeft.setColorAt(index, this.tint.setHex(agent.clothing));
      armRight.setColorAt(index, this.tint.setHex(agent.clothing));
      legLeft.setColorAt(index, this.tint.setHex(agent.trousers));
      legRight.setColorAt(index, this.tint.setHex(agent.trousers));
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
      const yaw =
        agent.axis === 'x'
          ? agent.direction > 0
            ? Math.PI / 2
            : -Math.PI / 2
          : agent.direction > 0
            ? 0
            : Math.PI;
      this.rotation.setFromAxisAngle(this.axisY, yaw);
      const swing = Math.sin(agent.phase) * 0.42;
      const squash = agent.squashFactor;
      const scaleY = 1 - 0.88 * squash;
      const scaleXZ = 1 + 0.52 * squash;
      // El agente entero: posición en el suelo, giro de la marcha y aplastado.
      this.position.set(agent.x, 0.02 * squash, agent.z);
      this.scale.set(scaleXZ, scaleY, scaleXZ);
      this.agentMatrix.compose(this.position, this.rotation, this.scale);
      this.writePiece('torso', index, 0);
      this.writePiece('head', index, 0);
      this.writePiece('armLeft', index, -swing);
      this.writePiece('armRight', index, swing);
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
