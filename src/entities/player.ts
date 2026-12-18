import * as THREE from 'three';
import { DEFAULT_CHARACTER, type PlayableCharacter } from '../core/types';
import {
  createProtagonistModel,
  loadProtagonistAssets,
  type CharacterModel,
} from './character-model';

type MovementInput = { x: number; z: number };

/**
 * Jugador principal.
 *
 * La malla es el aventurero riggeado, texturizado y comprimido sin simplificar (ver
 * `adventurer-model.ts`), cargada en segundo plano: mientras llega, la escena ya tiene un grupo
 * vacío con la posición y la orientación correctas, así que el resto del juego no necesita saber
 * si el modelo está listo. Usa sus 22 huesos Mixamo para andar, correr, saltar, agacharse,
 * golpear, sentarse y saludar.
 */
export class PlayerEntity {
  readonly root: THREE.Group;
  readonly position: THREE.Vector3;
  readonly playableCharacter: PlayableCharacter;
  private character: CharacterModel | null = null;
  private disposed = false;
  private sitting = false;
  private phase = 0;
  private punchTimer = 0;
  /** `true` durante el primer fotograma del golpe: lanza el clip una sola vez. */
  private punchClipPending = false;
  private verticalVelocity = 0;
  private jumpHeight = 0;
  /** Elevación actual del suelo bajo los pies del jugador (en metros). */
  private groundY = 0;
  /** Tiempo de vuelo que queda del último salto, para no repetir el clip en el aire. */
  private jumping = false;
  /** `true` durante el primer fotograma del salto: lanza el clip una sola vez. */
  private jumpClipPending = false;
  private velocityX = 0;
  private velocityZ = 0;
  /**
   * Se resuelve cuando el modelo del personaje está adosado al grupo (o cuando la carga falla).
   * La pantalla de carga de la escena espera esta promesa: así, al cerrar el mensaje de entrada el
   * personaje ya está en pantalla y no aparece con retraso descartando assets en segundo plano.
   */
  private readonly readyPromise: Promise<void>;

  constructor(
    position: { x: number; z: number; yaw: number },
    character: PlayableCharacter = DEFAULT_CHARACTER,
  ) {
    this.playableCharacter = character;
    this.root = new THREE.Group();
    this.root.name = 'player';
    this.position = this.root.position;
    this.position.set(position.x, 0, position.z);
    this.root.rotation.y = position.yaw;
    this.readyPromise = loadProtagonistAssets(character)
      .then((loaded) => {
        if (this.disposed) return;
        const model = createProtagonistModel(character, loaded);
        this.character = model;
        this.root.add(model.root);
        model.root.visible = !this.sitting;
      })
      .catch(() => {
        // Sin modelo el jugador sigue siendo un grupo vacío: se mueve y colisiona igual.
      });
  }

  /** Espera a que el modelo del personaje esté listo y adosado al grupo. */
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  /** Modelo cargado (para pruebas y para el HUD de depuración). */
  get model(): CharacterModel | null {
    return this.character;
  }

  move(
    delta: number,
    movement: MovementInput,
    cameraYaw: number,
    running: boolean,
    canMoveTo: (x: number, z: number) => boolean,
    crouching = false,
  ): number {
    const length = Math.min(1, Math.hypot(movement.x, movement.z));
    const forwardX = -Math.sin(cameraYaw);
    const forwardZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);
    const dirX = rightX * movement.x + forwardX * -movement.z;
    const dirZ = rightZ * movement.x + forwardZ * -movement.z;
    const magnitude = Math.hypot(dirX, dirZ) || 1;
    const speed = (running ? 6.4 : 3.9) * length;
    const blend = 1 - Math.exp(-(length > 0.02 ? 10 : 14) * delta);
    this.velocityX += ((dirX / magnitude) * speed - this.velocityX) * blend;
    this.velocityZ += ((dirZ / magnitude) * speed - this.velocityZ) * blend;
    const oldX = this.position.x;
    const oldZ = this.position.z;
    const nextX = oldX + this.velocityX * delta;
    const nextZ = oldZ + this.velocityZ * delta;
    if (canMoveTo(nextX, oldZ)) this.position.x = nextX;
    else this.velocityX = 0;
    if (canMoveTo(this.position.x, nextZ)) this.position.z = nextZ;
    else this.velocityZ = 0;
    const actualSpeed =
      Math.hypot(this.position.x - oldX, this.position.z - oldZ) / Math.max(delta, 0.001);
    if (length > 0.02) {
      // El modelo mira a **+z** (la nariz está en el +z de su malla), así que el giro que lo
      // alinea con la marcha es `atan2(dirX, dirZ)`. Con `atan2(−x, −z)` el personaje anda de
      // espaldas, que es lo que venía heredado de los muñecos de cajas (miraban a −z).
      const target = Math.atan2(dirX, dirZ);
      const difference = Math.atan2(
        Math.sin(target - this.root.rotation.y),
        Math.cos(target - this.root.rotation.y),
      );
      this.root.rotation.y += difference * (1 - Math.exp(-12 * delta));
    }
    this.phase += delta * actualSpeed * 2.1;
    this.punchTimer = Math.max(0, this.punchTimer - delta);
    this.animate(actualSpeed, running, crouching);
    this.updateJump(delta);
    return actualSpeed * delta;
  }

  /**
   * Elige el clip según el estado: salto, golpe, agachado, parado, andando o corriendo.
   *
   * Salto y golpe son clips de un solo disparo (`LoopOnce`): se lanzan **una vez** y, si acaban
   * antes de que cambie el estado, se quedan sujetos en su último fotograma. Antes se llamaba a
   * `play('jump')` en cada fotograma, lo que reiniciaba el clip sin parar y dejaba al jugador
   * saltando en bucle. El avance del clip lo hace `update(delta)`; aquí solo se cambia de acción.
   */
  private animate(speed: number, running: boolean, crouching: boolean): void {
    const character = this.character;
    if (!character) return;
    if (this.jumping) {
      if (this.jumpClipPending) {
        character.play('jump', 0.08, true);
        this.jumpClipPending = false;
      }
      character.mixer.timeScale = 1;
      return;
    }
    if (this.punchTimer > 0) {
      if (this.punchClipPending) {
        character.play('punch', 0.05, true);
        this.punchClipPending = false;
      }
      character.mixer.timeScale = 1;
      return;
    }
    if (crouching) {
      character.play('crouch');
      character.mixer.timeScale = 1;
      return;
    }
    if (speed < 0.25) character.play('idle');
    else character.play(running && speed > 4.6 ? 'run' : 'walk');
    // El clip avanza con la velocidad: andar a 3,9 m/s reproduce el ciclo a su ritmo natural y
    // correr a 6,4 m/s acelera el de carrera, en vez de patinar.
    const reference = running ? 6.4 : 3.9;
    character.mixer.timeScale = THREE.MathUtils.clamp(speed / reference, 0.55, 1.6);
  }

  /** Avanza la animación. Se llama siempre, también cuando el jugador está parado. */
  update(delta: number): void {
    this.character?.update(delta);
  }

  punch(): void {
    this.punchTimer = 0.32;
    this.punchClipPending = true;
  }

  jump(): void {
    if (this.jumpHeight > 0.001 || this.verticalVelocity !== 0) return;
    // 7,1² / (2 * 18) ≈ 1,40 m: alcanza bancos, brocales, capós, motos y techos bajos de un salto.
    this.verticalVelocity = 7.1;
    this.jumping = true;
    this.jumpClipPending = true;
  }

  /** Cota mundial actual de las plantas de los pies (suelo/soporte + altura de salto). */
  get feetY(): number {
    return this.groundY + this.jumpHeight;
  }

  /** Indica si el personaje está en el aire (saltando o cayendo de un coche/banco). */
  get isAirborne(): boolean {
    return this.jumping || this.jumpHeight > 0.01;
  }

  face(yaw: number): void {
    this.root.rotation.y = yaw;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  /** Se sienta al entrar en un coche: oculta el modelo (el conductor lo pone el vehículo). */
  setSeated(seated: boolean): void {
    this.sitting = seated;
    if (this.character) this.character.root.visible = !seated;
  }

  /**
   * Ajusta la cota del suelo/soporte bajo los pies. Suaviza desniveles pequeños (bordillos),
   * aterriza limpiamente sobre plataformas elevadas (bancos, vehículos, fuentes) y convierte
   * bajadas bruscas (al salir andando de un techo o banco) en una caída con gravedad.
   */
  setGroundHeight(y: number, snap = false, delta = 1 / 60): void {
    if (snap) {
      this.groundY = y;
      this.jumpHeight = 0;
      this.verticalVelocity = 0;
      this.jumping = false;
      this.jumpClipPending = false;
      this.root.position.y = y;
      return;
    }
    const STEP_THRESHOLD = 0.24;
    const currentFeetY = this.groundY + this.jumpHeight;
    if (y > this.groundY + STEP_THRESHOLD) {
      // Subida a plataforma elevada: solo adoptamos `y` si los pies ya la superan (o casi al caer).
      if (currentFeetY >= y || (this.verticalVelocity <= 0 && currentFeetY >= y - STEP_THRESHOLD)) {
        this.groundY = y;
        this.jumpHeight = Math.max(0, currentFeetY - y);
        if (this.jumpHeight === 0 && this.verticalVelocity <= 0) {
          this.verticalVelocity = 0;
          this.jumping = false;
          this.jumpClipPending = false;
        }
      }
    } else if (y < this.groundY - STEP_THRESHOLD) {
      // Bajada brusca desde un coche o banco: iniciar caída conservando la cota actual de los pies.
      this.jumpHeight = Math.max(0, currentFeetY - y);
      this.groundY = y;
      if (this.jumpHeight > 0.01) {
        this.jumping = true;
      }
    } else {
      this.groundY += (y - this.groundY) * (1 - Math.exp(-22 * Math.min(delta, 0.1)));
    }
    this.root.position.y = this.groundY + this.jumpHeight;
  }

  private updateJump(delta: number): void {
    this.verticalVelocity -= 18 * delta;
    this.jumpHeight = Math.max(0, this.jumpHeight + this.verticalVelocity * delta);
    if (this.jumpHeight === 0) {
      this.verticalVelocity = 0;
      this.jumping = false;
      this.jumpClipPending = false;
    }
    this.root.position.y = this.groundY + this.jumpHeight;
  }

  serialize(): { x: number; z: number; yaw: number } {
    return {
      x: this.position.x,
      z: this.position.z,
      yaw: this.root.rotation.y,
    };
  }

  dispose(): void {
    this.disposed = true;
    // La geometría y la textura son compartidas por todas las instancias del personaje: aquí solo
    // se libera el material propio de esta.
    this.character?.dispose();
    this.character = null;
    this.root.removeFromParent();
  }
}
