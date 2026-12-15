import * as THREE from 'three';
import {
  CHARACTER_VARIANTS,
  createCharacter,
  loadCharacterAssets,
  type CharacterModel,
} from './character-model';

type MovementInput = { x: number; z: number };

/**
 * Jugador principal.
 *
 * La malla es el aventurero nuevo, texturizado y comprimido sin simplificar (ver
 * `adventurer-model.ts`), cargada en segundo plano: mientras llega, la escena ya tiene un grupo
 * vacío con la posición y la orientación correctas, así que el resto del juego no necesita saber
 * si el modelo está listo. No tiene esqueleto; sus clips mueven un grupo hijo como cuerpo rígido
 * para conservar la forma de frente, de perfil y de espalda.
 */
export class PlayerEntity {
  readonly root: THREE.Group;
  readonly position: THREE.Vector3;
  private character: CharacterModel | null = null;
  private sitting = false;
  private phase = 0;
  private punchTimer = 0;
  private verticalVelocity = 0;
  private jumpHeight = 0;
  /** Tiempo de vuelo que queda del último salto, para no repetir el clip en el aire. */
  private jumping = false;
  /** `true` durante el primer fotograma del salto: lanza el clip una sola vez. */
  private jumpClipPending = false;
  private velocityX = 0;
  private velocityZ = 0;

  constructor(position: { x: number; z: number; yaw: number }) {
    this.root = new THREE.Group();
    this.root.name = 'player';
    this.position = this.root.position;
    this.position.set(position.x, 0, position.z);
    this.root.rotation.y = position.yaw;
    void loadCharacterAssets()
      .then((loaded) => {
        const character = createCharacter(CHARACTER_VARIANTS.player, loaded);
        this.character = character;
        this.root.add(character.root);
        character.root.visible = !this.sitting;
      })
      .catch(() => {
        // Sin modelo el jugador sigue siendo un grupo vacío: se mueve y colisiona igual.
      });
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
    this.animate(actualSpeed, running);
    this.updateJump(delta);
    return actualSpeed * delta;
  }

  /**
   * Elige el clip según el estado: salto en el aire, parado, andando o corriendo.
   *
   * El salto es un clip de un solo disparo (`LoopOnce`): se lanza **una vez** al despegar y, si el
   * clip acaba antes de tocar el suelo, se queda sujeto en su último fotograma. Antes se llamaba a
   * `play('jump')` en cada fotograma, lo que reiniciaba el clip sin parar y dejaba al jugador
   * saltando en bucle; y sin `LoopOnce` el clip se repetía hasta el infinito. El avance del clip
   * lo hace `update(delta)`, no este método: aquí solo se cambia de acción.
   */
  private animate(speed: number, running: boolean): void {
    const character = this.character;
    if (!character) return;
    if (this.jumping) {
      // El clip se lanza **una sola vez** al despegar: si se pidiera en cada fotograma se
      // reiniciaría sin parar (y con `LoopOnce` se quedaría clavado en el primer fotograma).
      if (this.jumpClipPending) {
        character.play('jump', 0.08, true);
        this.jumpClipPending = false;
      }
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
  }

  jump(): void {
    if (this.jumpHeight !== 0 || this.verticalVelocity !== 0) return;
    this.verticalVelocity = 5.2;
    this.jumping = true;
    this.jumpClipPending = true;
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

  private updateJump(delta: number): void {
    this.verticalVelocity -= 18 * delta;
    this.jumpHeight = Math.max(0, this.jumpHeight + this.verticalVelocity * delta);
    if (this.jumpHeight === 0) {
      this.verticalVelocity = 0;
      // El salto dura ~0,58 s (5,2 / 18); el clip del aventurero mide lo mismo y se corta
      // al aterrizar si el estado cambia un fotograma antes.
      this.jumping = false;
      this.jumpClipPending = false;
    }
    this.root.position.y = this.jumpHeight;
  }

  serialize(): { x: number; z: number; yaw: number } {
    return {
      x: this.position.x,
      z: this.position.z,
      yaw: this.root.rotation.y,
    };
  }

  dispose(): void {
    // La geometría y la textura son compartidas por todas las instancias del personaje: aquí solo
    // se libera el material propio de esta.
    this.character?.dispose();
    this.character = null;
    this.root.removeFromParent();
  }
}
