import * as THREE from 'three';
import { soundFX } from '../core/sound';
import type { I18n } from '../core/i18n';
import { InputManager } from '../core/input';
import { isMobileDevice } from '../core/quality';
import { syncFullscreenClass } from '../core/fullscreen';
import {
  configureRenderer,
  createEnvironment,
  createRenderer,
  resizeRenderer,
} from '../core/engine';
import type {
  CameraMode,
  GameSave,
  GraphicsSettings,
  KeyBindings,
  PlayableCharacter,
} from '../core/types';
import { characterSlotRange, normalizeCharacter, saveManager, toLocalSlot } from '../core/save';
import { CHAPTERS, WORLD_MARKERS, type WorldMarkerDefinition } from '../data/missions';
import { TIME_SCALE_DEFAULT, TIME_SCALE_MAX, TIME_SCALE_MIN } from './world';
import { MARKET_ITEMS } from '../data/items';
import { obbGap, vehicleForward, vehicleLocalZ } from '../core/collision-2d';
import {
  VEHICLES,
  findVehicleDefinition,
  vehicleSurfaceHeight,
  vehicleValue,
} from '../data/vehicles';
import { PARKED_VEHICLE_LAYOUT } from './parking-lots';
import type { TrafficObstacle, TrafficVehicleInfo } from '../entities/historic-traffic';
import { makeCrateTexture } from '../core/procedural-textures';
import { isMadridRoad } from '../data/madrid-street-plan';
import { PlayerEntity } from '../entities/player';
import { VehicleEntity } from '../entities/vehicle';
import { loadVehicleTemplate } from '../entities/vehicle-model-cache';
import { EconomySystem } from '../systems/economy';
import { MissionSystem, type MissionTransition } from '../systems/mission-system';
import { PoliceSystem } from '../systems/police-system';
import { ReputationSystem } from '../systems/reputation';
import { GameHud, hotwireNeedleValue, type HudFrame } from '../ui/hud';
import { World } from './world';
import { PostPipeline } from '../core/post-pipeline';

export interface GameSceneCallbacks {
  onSettings: (save: GameSave) => void;
  onSlots: (save: GameSave) => void;
  onLoadSave: (save: GameSave) => void;
  onMenu: (save: GameSave) => void;
  /** Cuando la máquina arcade ya muestra su propia transición de carga al ampliarse. */
  externalLoading?: boolean;
  /** Se invoca una vez cuando terminan de cargar mundo, personaje y vehículos (o tras el timeout). */
  onReady?: () => void;
}

function shapeAxis(value: number, deadZone: number, exponent: number): number {
  const magnitude = Math.min(1, Math.abs(value));
  if (magnitude <= deadZone) return 0;
  const normalized = (magnitude - deadZone) / (1 - deadZone);
  return Math.sign(value) * Math.pow(normalized, exponent);
}

function lerpAngle(from: number, to: number, amount: number): number {
  const difference = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + difference * amount;
}

const CAMERA_MODE_KEY = 'bb85.cameraMode';
const TIME_SCALE_KEY = 'bb85.timeScale';
/** Límites del control de cámara en tercera persona: elevación (rad) y zoom (multiplicador). */
const ORBIT_PITCH_MIN = 0.1;
const ORBIT_PITCH_MAX = 1.25;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 2.6;
/** Teclas de cámara: flechas para girar y elevar, +/- para acercar y alejar. */
const CAMERA_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Equal',
  'NumpadAdd',
  'Minus',
  'NumpadSubtract',
]);
/** Límite de seguridad para la pantalla de carga: si una carga no resuelve, se retira a pesar de todo. */
const LOADING_FALLBACK_MS = 12000;

function readTimeScale(): number {
  try {
    const stored = Number(localStorage.getItem(TIME_SCALE_KEY));
    if (Number.isFinite(stored) && stored >= TIME_SCALE_MIN && stored <= TIME_SCALE_MAX) {
      return stored;
    }
  } catch {
    // Almacenamiento bloqueado: se usa el valor por defecto.
  }
  return TIME_SCALE_DEFAULT;
}

function readCameraMode(): CameraMode {
  try {
    return localStorage.getItem(CAMERA_MODE_KEY) === 'first' ? 'first' : 'third';
  } catch {
    return 'third';
  }
}

export class GameScene {
  private readonly sceneRoot: HTMLElement;
  private readonly overlayRoot: HTMLElement;
  private readonly i18n: I18n;
  private readonly callbacks: GameSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly environmentTarget: THREE.WebGLRenderTarget;
  private readonly world: World;
  private post: PostPipeline | null = null;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly input: InputManager;
  private readonly hud: GameHud;
  private readonly player: PlayerEntity;
  private readonly vehicles: VehicleEntity[] = [];
  private readonly crate = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.6),
    new THREE.MeshStandardMaterial({ color: 0x9c6a3a, roughness: 1 }),
  );
  private crateHeld = false;
  private crateBroken = false;
  private readonly crateVelocity = new THREE.Vector3();
  private readonly reputation = new ReputationSystem();
  private readonly economy = new EconomySystem(this.reputation);
  private readonly missions = new MissionSystem(this.reputation);
  private readonly police = new PoliceSystem(this.reputation);
  private settings: GraphicsSettings;
  private save: GameSave;
  private readonly character: PlayableCharacter;
  private readonly isMobile = isMobileDevice();
  private activeVehicle: VehicleEntity | null = null;
  private selectedVehicle: VehicleEntity | null = null;
  private selectedTraffic: TrafficVehicleInfo | null = null;
  private ridingTraffic: { id: number; x: number; z: number } | null = null;
  private trafficStealSeq = 1;
  private readonly trafficObstacles: TrafficObstacle[] = [];
  private hotwireAttempts = 1;
  private hotwireInZone = false;
  private hotwireStartedPerfMs = 0;
  private hotwireLastInZonePerfMs = -Infinity;
  private hotwireLastAttemptPerfMs = -Infinity;
  private elapsed = 0;
  private playerLives = 5;
  private playerHitCooldown = 0;
  private lastFrameTime = 0;
  private lastRenderTime = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsElapsed = 0;
  private autoSaveElapsed = 0;
  private resizing = false;
  private resizeTimer = 0;
  private animationFrame = 0;
  private introTimer = 0;
  /** Pantalla de carga que cubre el lienzo mientras cargan texturas y modelos. */
  private loadingScreen: HTMLElement | null = null;
  /** `true` mientras la carga inicial está en curso (incluye transición externa del menú arcade). */
  private loadingActive = false;
  /** Evita notificar `callbacks.onReady` más de una vez. */
  private readyNotified = false;
  /** Temporizador de seguridad: la pantalla de carga nunca se queda atrapada si una carga no resuelve. */
  private loadingTimeout = 0;
  private disposed = false;
  private cameraYaw = 0;
  private cameraPitch = 0;
  private cameraMode: CameraMode = readCameraMode();
  /** Elevación de la cámara en tercera persona (rad) y zoom sobre la distancia base. */
  private orbitPitch = 0.48;
  private zoom = 1;
  private dragging = false;
  private dragDistance = 0;
  private readonly heldCameraKeys = new Set<string>();
  private timeScale = readTimeScale();
  private controlledMotion = 0;
  private lastManualCameraAt = -10;
  private readonly cameraTarget = new THREE.Vector3();
  private readonly cameraDesired = new THREE.Vector3();
  private readonly firstPersonEye = new THREE.Vector3();
  private readonly maxFrameDelta = 0.06;
  private runtimeResolutionScale = 0;
  private dynamicCheckElapsed = 0;

  private readonly onResize = (): void => {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.resize(), 120);
  };

  /**
   * Cambio de pantalla completa u orientación.
   *
   * En varios móviles (iOS, sin ir más lejos) `resize` no llega al entrar en pantalla completa, o
   * llega antes de que el navegador haya aplicado el nuevo tamaño. El lienzo se quedaba con el
   * tamaño anterior y se veía estirado. Aquí se recalcula en el acto y otra vez con retraso, con
   * `requestAnimationFrame` y con un temporizador corto, para pillar el tamaño bueno seguro.
   */
  private readonly onViewportChange = (): void => {
    syncFullscreenClass();
    this.resize();
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      syncFullscreenClass();
      this.resize();
    }, 220);
    requestAnimationFrame(() => this.resize());
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.orbitCamera(-event.movementX * 0.0024, event.movementY * 0.0021);
    } else if (this.dragging) {
      this.dragDistance += Math.abs(event.movementX) + Math.abs(event.movementY);
      this.orbitCamera(-event.movementX * 0.0042, event.movementY * 0.0034);
    }
  };

  /**
   * Gira la cámara. En primera persona el pitch controla la mirada; en tercera persona
   * controla la elevación desde la que se ve al personaje. Cualquier giro manual suspende
   * el seguimiento automático durante un momento.
   */
  private orbitCamera(yawDelta: number, pitchDelta: number): void {
    this.cameraYaw += yawDelta;
    if (this.cameraMode === 'first') {
      this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch - pitchDelta, -0.82, 0.82);
    } else {
      this.orbitPitch = THREE.MathUtils.clamp(
        this.orbitPitch + pitchDelta,
        ORBIT_PITCH_MIN,
        ORBIT_PITCH_MAX,
      );
    }
    this.lastManualCameraAt = this.elapsed;
  }

  private readonly onCanvasPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    this.dragging = true;
    this.dragDistance = 0;
  };

  private readonly onPointerRelease = (): void => {
    this.dragging = false;
    this.heldCameraKeys.clear();
  };

  private readonly onCanvasWheel = (event: WheelEvent): void => {
    if (this.hud.activeModal !== 'none') return;
    event.preventDefault();
    this.zoom = THREE.MathUtils.clamp(
      this.zoom * Math.exp(event.deltaY * 0.0011),
      ZOOM_MIN,
      ZOOM_MAX,
    );
  };

  private readonly onCameraKeysDown = (event: KeyboardEvent): void => {
    if (!CAMERA_KEYS.has(event.code) || this.hud.activeModal !== 'none') return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    ) {
      return;
    }
    if (Object.values(this.input.getBindings()).includes(event.code)) return;
    event.preventDefault();
    this.heldCameraKeys.add(event.code);
  };

  private readonly onCameraKeysUp = (event: KeyboardEvent): void => {
    this.heldCameraKeys.delete(event.code);
  };

  /** Teclas de cámara mantenidas: flechas para girar/elevar y +/- para el zoom. */
  private applyKeyboardCamera(delta: number): void {
    if (!this.heldCameraKeys.size) return;
    const held = (code: string): number => (this.heldCameraKeys.has(code) ? 1 : 0);
    const yaw = (held('ArrowLeft') - held('ArrowRight')) * 2.2 * delta;
    const pitch = (held('ArrowDown') - held('ArrowUp')) * 1.2 * delta;
    if (yaw || pitch) this.orbitCamera(yaw, pitch);
    const zoomIn = held('Equal') + held('NumpadAdd');
    const zoomOut = held('Minus') + held('NumpadSubtract');
    if (zoomIn || zoomOut) {
      this.zoom = THREE.MathUtils.clamp(
        this.zoom * Math.exp((zoomOut - zoomIn) * 0.9 * delta),
        ZOOM_MIN,
        ZOOM_MAX,
      );
    }
  }

  /** Ajusta la velocidad del reloj (lo llama el deslizador de la pausa). */
  private setTimeScale(scale: number): void {
    this.timeScale = THREE.MathUtils.clamp(scale, TIME_SCALE_MIN, TIME_SCALE_MAX);
    this.world.setTimeScale(this.timeScale);
    try {
      localStorage.setItem(TIME_SCALE_KEY, String(this.timeScale));
    } catch {
      // Sin almacenamiento, el ajuste dura solo esta sesión.
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (document.hidden && this.hud.activeModal === 'none') this.pauseGame();
  };

  private readonly onCameraKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat || event.code !== 'KeyV') return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    ) {
      return;
    }
    if (this.hud.activeModal !== 'none') return;
    if (Object.values(this.input.getBindings()).includes(event.code)) return;
    this.toggleCameraMode();
  };

  private readonly onBeforeUnload = (): void => {
    void this.persistQuick();
  };

  constructor(
    sceneRoot: HTMLElement,
    overlayRoot: HTMLElement,
    i18n: I18n,
    save: GameSave,
    settings: GraphicsSettings,
    bindings: KeyBindings,
    callbacks: GameSceneCallbacks,
  ) {
    this.sceneRoot = sceneRoot;
    this.overlayRoot = overlayRoot;
    this.i18n = i18n;
    this.callbacks = callbacks;
    this.settings = { ...settings };
    this.save = save;
    this.character = normalizeCharacter(save.character);
    this.save.character = this.character;
    this.cameraYaw = save.player.yaw;
    this.save.vehicleStatus ??= {};
    this.save.vehiclePositions ??= {};
    this.save.garage ??= [];
    this.save.inventory ??= { bread: 0, soda: 0, sausage: 0, milk: 0 };
    this.input = new InputManager(bindings);
    this.sceneRoot.innerHTML = '';
    this.overlayRoot.innerHTML = '';
    this.sceneRoot.classList.add('game-scene-root');

    this.renderer = createRenderer(settings);
    this.environmentTarget = createEnvironment(this.renderer);
    this.renderer.domElement.className = 'game-canvas';
    this.renderer.domElement.setAttribute('aria-label', i18n.t('game.location'));
    this.sceneRoot.append(this.renderer.domElement);

    this.world = new World(settings, this.character);
    this.world.scene.environment = this.environmentTarget.texture;
    // El IBL del cielo sustituye al entorno de estudio en cuanto llega la primera cubemap.
    this.world.attachRenderer(this.renderer);
    // Pantalla de carga: cubre el lienzo mientras cargan las texturas y los modelos del mundo.
    this.showLoadingScreen();
    this.camera = new THREE.PerspectiveCamera(
      59,
      window.innerWidth / window.innerHeight,
      0.1,
      settings.drawDistance + 90,
    );
    this.syncPost();
    this.player = new PlayerEntity(save.player, this.character);
    this.player.setGroundHeight(this.groundY(save.player.x, save.player.z), true);
    this.world.add(this.player.root);
    const crate = save.crate;
    const crateMaterial = this.crate.material as THREE.MeshStandardMaterial;
    crateMaterial.color.setHex(0xffffff);
    crateMaterial.map = makeCrateTexture();
    crateMaterial.roughness = 0.88;
    crateMaterial.needsUpdate = true;
    const spawnCrate = this.resolveCrateSpawn(crate);
    this.crateHeld = Boolean(crate?.held);
    this.crateBroken = Boolean(crate?.broken);
    this.crate.scale.y = this.crateBroken ? 0.35 : 1;
    this.crate.position.set(
      spawnCrate.x,
      this.groundY(spawnCrate.x, spawnCrate.z) + (this.crateBroken ? 0.105 : 0.3),
      spawnCrate.z,
    );
    this.crate.castShadow = true;
    this.crate.receiveShadow = true;
    this.world.add(this.crate);
    this.createVehicles();
    this.hud = new GameHud(this.overlayRoot, i18n, this.input, {
      onPause: () => this.pauseGame(),
      onToggleCamera: () => this.toggleCameraMode(),
      onHotwireAttempt: () => this.tryHotwire(),
      onHotwireCancel: () => this.cancelHotwire(),
      onBuy: (itemId) => this.buyItem(itemId),
      onResume: () => this.resumeGame(),
      onSave: () => void this.openPauseSlots('save'),
      onLoad: () => void this.openPauseSlots('load'),
      onSlots: () => this.openSlots(),
      onSettings: () => this.openSettings(),
      onMainMenu: () => this.returnToMenu(),
    });
    this.hud.setEffect(settings.postEffect);
    this.hud.setCameraMode(this.cameraMode);
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    this.applyRenderScale();
    this.updateCamera(0, true);

    this.renderer.domElement.addEventListener('click', this.requestPointerLock);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.onResize);
    // Entrar o salir de pantalla completa, girar el móvil y mover la ventana táctil también
    // cambian el tamaño útil del lienzo, y `resize` no siempre llega.
    document.addEventListener('fullscreenchange', this.onViewportChange);
    document.addEventListener('webkitfullscreenchange', this.onViewportChange);
    window.addEventListener('orientationchange', this.onViewportChange);
    window.visualViewport?.addEventListener('resize', this.onViewportChange);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('keydown', this.onCameraKeyDown);
    window.addEventListener('keydown', this.onCameraKeysDown);
    window.addEventListener('keyup', this.onCameraKeysUp);
    window.addEventListener('blur', this.onPointerRelease);
    window.addEventListener('pointerup', this.onPointerRelease);
    this.renderer.domElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.renderer.domElement.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    this.world.setTimeScale(this.timeScale);

    this.lastFrameTime = performance.now();
    this.lastRenderTime = this.lastFrameTime;
    this.animationFrame = requestAnimationFrame(this.frame);
    // El mensaje de entrada no se muestra hasta que termine la carga: así, al cerrarlo el
    // personaje ya está en pantalla y no queda el retardo de aparecer descartando assets.
    this.introTimer = window.setTimeout(() => this.showIntroWhenReady(), 500);
    if (this.save.finished) this.hud.showFinish();
    // Se enciende la carga de texturas y modelos en paralelo al bucle de render; la pantalla se
    // retira en cuanto termina (o tras el temporizador de seguridad).
    void this.finishLoading();
  }

  /**
   * Muestra el mensaje de entrada (tutorial o capítulo) solo cuando la carga ya terminó. Si aún se
   * está cargando, lo pospone: `finishLoading` lo invoca al terminar, para que al cerrar el mensaje
   * el personaje y los materiales ya estén en pantalla.
   */
  private showIntroWhenReady(): void {
    if (this.disposed) return;
    if (this.loadingActive) {
      // Todavía cargando: se retrasa hasta que `finishLoading` lo llame de nuevo.
      return;
    }
    if (this.save.finished || this.hud.activeModal !== 'none') return;
    if (this.save.tutorialCompleted === false) this.showTutorial();
    else this.showCurrentChapterIntro();
  }

  /**
   * Muestra la pantalla de carga sobre el lienzo. Si el menú arcade ya cubre la pantalla con su
   * zoom de carga (`externalLoading`), solo activa el estado y el temporizador de seguridad.
   */
  private showLoadingScreen(): void {
    if (this.loadingActive) return;
    this.loadingActive = true;
    // Temporizador de seguridad: si una carga no resuelve (red lenta, recurso que falla), la pantalla
    // no se queda atrapada bloqueando el juego.
    this.loadingTimeout = window.setTimeout(() => this.hideLoadingScreen(), LOADING_FALLBACK_MS);
    if (this.callbacks.externalLoading) return;
    const screen = document.createElement('div');
    screen.className = 'loading-screen';
    screen.setAttribute('role', 'status');
    screen.setAttribute('aria-live', 'polite');

    const mark = document.createElement('div');
    mark.className = 'loading-screen__mark';
    mark.setAttribute('aria-hidden', 'true');
    const markMain = document.createElement('span');
    markMain.textContent = 'BB';
    const markYear = document.createElement('small');
    markYear.textContent = '1985';
    mark.append(markMain, markYear);

    const title = document.createElement('p');
    title.className = 'loading-screen__title';
    title.textContent = this.i18n.t('loading.title');

    const status = document.createElement('p');
    status.className = 'loading-screen__status';
    status.textContent = this.i18n.t('loading.subtitle');

    const bar = document.createElement('div');
    bar.className = 'loading-screen__bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.className = 'loading-screen__bar-fill';
    bar.append(fill);

    screen.append(mark, title, status, bar);
    this.overlayRoot.append(screen);
    this.loadingScreen = screen;
  }

  /** Retira la pantalla de carga con una transición suave y notifica `onReady`. */
  private hideLoadingScreen(): void {
    window.clearTimeout(this.loadingTimeout);
    this.loadingTimeout = 0;
    this.loadingActive = false;
    if (!this.readyNotified && !this.disposed) {
      this.readyNotified = true;
      this.callbacks.onReady?.();
    }
    const screen = this.loadingScreen;
    if (!screen) return;
    this.loadingScreen = null;
    screen.classList.add('is-leaving');
    const remove = (): void => screen.remove();
    screen.addEventListener('transitionend', remove, { once: true });
    window.setTimeout(remove, 400);
  }

  /**
   * Espera a que terminen de cargar los recursos asíncronos (texturas del mundo, árbol GLB, personaje
   * y modelos de vehículos) y luego retira la pantalla de carga. Los `catch` impiden que una carga
   * que falla deje la pantalla atrapada. Al terminar, si el mensaje de entrada aún no se ha mostrado
   * (porque la carga estaba en curso), se invoca para que aparezca justo cuando el personaje ya está
   * en pantalla.
   */
  private async finishLoading(): Promise<void> {
    if (!this.loadingActive) {
      this.showIntroWhenReady();
      return;
    }
    try {
      const vehicleLoads = VEHICLES.filter((vehicle) => vehicle.modelUrl).map((vehicle) =>
        loadVehicleTemplate(vehicle.modelUrl as string, vehicle.modelYaw ?? Math.PI).catch(
          () => undefined,
        ),
      );
      await Promise.all([this.world.whenReady(), this.player.whenReady(), ...vehicleLoads]);
    } catch {
      // Una carga que falla no debe bloquear el juego: se retira la pantalla de todos modos.
    } finally {
      if (this.loadingActive) this.hideLoadingScreen();
      this.showIntroWhenReady();
    }
  }

  getSaveSnapshot(): GameSave {
    this.captureSave();
    return JSON.parse(JSON.stringify(this.save)) as GameSave;
  }

  applySettings(settings: GraphicsSettings): void {
    this.settings = { ...settings };
    this.runtimeResolutionScale = settings.resolutionScale;
    this.world.setSettings(settings);
    configureRenderer(this.renderer, settings);
    this.hud.setEffect(settings.postEffect);
    this.syncPost();
    this.applyRenderScale();
  }

  /**
   * Coloca la caja de madera fuera de la calzada (en una acera/espacio libre) cuando no hay
   * posición guardada o cuando una partida anterior la tenía en el punto legado `(-29, -39)` que
   * cayó sobre el asfalto del trazado histórico.
   */
  private resolveCrateSpawn(crate: GameSave['crate']): { x: number; z: number } {
    if (crate && !crate.held) {
      const isLegacyRoad = Math.hypot(crate.x + 29, crate.z + 39) < 0.5;
      if (!isLegacyRoad && this.world.canMoveTo(crate.x, crate.z, 0.35)) {
        return { x: crate.x, z: crate.z };
      }
    }
    const candidates: ReadonlyArray<{ x: number; z: number }> = [
      { x: -10, z: 6 },
      { x: -32, z: -33 },
      { x: 10, z: 6 },
      { x: -12, z: -8 },
      { x: 6, z: 10 },
    ];
    for (const point of candidates) {
      if (!isMadridRoad(point.x, point.z, 0.8) && this.world.canMoveTo(point.x, point.z, 0.45)) {
        return point;
      }
    }
    return { x: -10, z: 6 };
  }

  /** Crea, reconfigura o libera la cadena de post-proceso según el perfil gráfico. */
  private syncPost(): void {
    const mobile = Boolean(this.isMobile);
    // En móvil `vignette` y `scanlines` ya se dibujan como superposición CSS ligera: evitar
    // `EffectComposer` HalfFloat + `DepthTexture` + 22 muestreos atmosféricos duplica los FPS
    // manteniendo el mismo acabado visual. Solo se activa la cadena completa con `bloom`.
    if (this.settings.postEffect === 'none' || (mobile && this.settings.postEffect !== 'bloom')) {
      this.post?.dispose();
      this.post = null;
      return;
    }
    const cinematic = this.settings.postEffect === 'bloom';
    const options = {
      cinematic,
      ambientOcclusion: !mobile && cinematic && this.settings.shadows === 'pcf',
      samples: !mobile && this.settings.resolutionScale >= 0.95 ? 4 : 0,
      lightweight: mobile,
    };
    if (this.post) {
      this.post.configure(options);
      return;
    }
    this.post = new PostPipeline(this.renderer, this.world.scene, this.camera, options);
  }

  private renderFrame(): void {
    // La cúpula del cielo se centra en la cámara en los dos caminos de render (con y sin
    // post-proceso): si no, al alejarse del origen la cámara sale de la esfera y el fondo
    // se vería negro.
    this.world.setViewPosition(this.camera.position);
    if (!this.post) {
      this.renderer.render(this.world.scene, this.camera);
      return;
    }
    const atmosphere = this.world.atmosphere;
    this.post.setLighting(
      atmosphere.sunDirection,
      atmosphere.sunColor,
      atmosphere.fogColor,
      atmosphere.nightness,
    );
    this.post.render(this.camera, this.elapsed);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.selectedTraffic) {
      this.world.holdTrafficVehicle?.(this.selectedTraffic.id, false);
      this.selectedTraffic = null;
    }
    cancelAnimationFrame(this.animationFrame);
    window.clearTimeout(this.resizeTimer);
    window.clearTimeout(this.introTimer);
    // Si se libera la escena a mitad de carga, la pantalla de carga no se queda atrapada.
    this.hideLoadingScreen();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('fullscreenchange', this.onViewportChange);
    document.removeEventListener('webkitfullscreenchange', this.onViewportChange);
    window.removeEventListener('orientationchange', this.onViewportChange);
    window.visualViewport?.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    window.removeEventListener('keydown', this.onCameraKeyDown);
    window.removeEventListener('keydown', this.onCameraKeysDown);
    window.removeEventListener('keyup', this.onCameraKeysUp);
    window.removeEventListener('blur', this.onPointerRelease);
    window.removeEventListener('pointerup', this.onPointerRelease);
    this.renderer.domElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.renderer.domElement.removeEventListener('wheel', this.onCanvasWheel);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('click', this.requestPointerLock);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.hud.dispose();
    this.input.dispose();
    this.post?.dispose();
    this.post = null;
    // La escena del mundo libera la geometría estática, pero no los materiales **por instancia**
    // del jugador y de los conductores: eso se libera aquí. Sin esto, cada partida dejaba un
    // material por personaje sin soltar hasta recargar la página.
    this.player.dispose();
    for (const vehicle of this.vehicles) vehicle.dispose();
    this.vehicles.length = 0;
    this.world.dispose();
    this.environmentTarget.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.sceneRoot.classList.remove('game-scene-root');
    this.sceneRoot.innerHTML = '';
    this.overlayRoot.innerHTML = '';
  }

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    this.animationFrame = requestAnimationFrame(this.frame);
    // En pantallas de 60 Hz, un margen de solo 1 ms descarta ticks tempranos (~32 ms) cuando el
    // objetivo es 30 FPS y hace caer el ritmo efectivo a 15–20 FPS. Con 5 ms de margen se alinea
    // con el vsync; a >= 60 FPS no se aplica recorte artificial.
    if (this.settings.fpsTarget < 60) {
      const frameLimit = 1000 / this.settings.fpsTarget;
      if (now - this.lastRenderTime < frameLimit - 5) return;
    }
    const delta = Math.min(this.maxFrameDelta, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.lastRenderTime = now;
    this.elapsed += delta;
    this.fpsFrames += 1;
    this.fpsElapsed += delta;
    this.dynamicCheckElapsed += delta;
    this.autoSaveElapsed += delta;

    const escapePressed = this.input.consumeCode('Escape');
    if (escapePressed) this.handleEscape();

    if (this.hud.activeModal === 'hotwire') {
      const perfNow = typeof performance !== 'undefined' ? performance.now() : now;
      const needle = hotwireNeedleValue((perfNow - this.hotwireStartedPerfMs) / 1000);
      this.hotwireInZone = this.hud.updateHotwireNeedle(needle);
      if (this.hotwireInZone) this.hotwireLastInZonePerfMs = perfNow;
      const attemptPressed =
        this.input.consume('jump') ||
        this.input.consume('steal') ||
        this.input.consume('interact') ||
        this.input.consumeCode('Enter') ||
        this.input.consumeCode('NumpadEnter');
      this.input.clear();
      if (attemptPressed) this.tryHotwire();
    } else if (this.hud.activeModal === 'none') {
      this.updateGameplay(delta);
    } else {
      // No se acumulan teclas de movimiento mientras hay una caja de diálogo o pausa.
      this.input.clear();
    }

    if (this.fpsElapsed >= 0.8) {
      this.fps = Math.round(this.fpsFrames / this.fpsElapsed);
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }
    if (this.settings.dynamicResolution && this.dynamicCheckElapsed >= 1.2) {
      this.adjustDynamicResolution();
      this.dynamicCheckElapsed = 0;
    }
    if (this.autoSaveElapsed >= 20 && this.hud.activeModal !== 'pause') {
      this.autoSaveElapsed = 0;
      void this.persistQuick().then((saved) => {
        if (saved && !this.disposed) this.hud.showToast(this.i18n.t('toast.autosave'), 1700);
      });
    }

    if (this.hud.activeModal === 'none') this.updateHud();
    else this.hud.releaseSticks();
    this.renderFrame();
  };

  private updateGameplay(delta: number): void {
    const movement = this.input.movement();
    if (this.input.consume('interact')) this.interact();
    if (this.input.consume('steal')) this.beginHotwire();
    if (this.input.consume('attack')) this.attack();
    if (this.input.consume('useItem')) this.useItem();
    if (this.input.consume('jump') && !this.activeVehicle) this.player.jump();

    if (this.activeVehicle) {
      this.ridingTraffic = null;
      if (this.crateHeld) {
        this.crateHeld = false;
        const dropX = this.activeVehicle.position.x + 2;
        const dropZ = this.activeVehicle.position.z;
        this.crate.position.set(dropX, this.groundY(dropX, dropZ) + 0.3, dropZ);
      }
      const pedals = this.input.driving();
      const stickThrottle = shapeAxis(-movement.z, 0.1, 1.05);
      const throttle = THREE.MathUtils.clamp(stickThrottle + pedals.throttle - pedals.brake, -1, 1);
      const steering = shapeAxis(movement.x, 0.065, 1.28);
      const car = this.activeVehicle;
      const carLen = car.definition.length;
      const carWid = car.definition.width;
      const result = car.drive(
        delta,
        throttle,
        steering,
        this.input.isDown('jump'),
        (x, z, yaw = car.yaw) => {
          const radius = Math.max(1, carWid * 0.55);
          const worldFree = this.world.canVehicleMoveTo
            ? this.world.canVehicleMoveTo(x, z, yaw, carLen, carWid)
            : this.world.canMoveTo(x, z, radius);
          if (!worldFree) return false;
          const trafficHit = this.world.vehicleObbCollision
            ? this.world.vehicleObbCollision(x, z, yaw, carLen, carWid)
            : this.world.vehicleCollision(x, z, radius * 0.64);
          if (trafficHit) return false;
          return !this.parkedVehicleObbCollision(x, z, yaw, carLen, carWid, car);
        },
      );
      this.activeVehicle.setGroundHeight(
        this.groundY(this.activeVehicle.position.x, this.activeVehicle.position.z),
        false,
        delta,
      );
      this.activeVehicle.animateDriver(delta);
      this.activeVehicle.updateExhaust(delta, this.world.exhaust);
      this.controlledMotion = Math.min(
        1,
        Math.abs(this.activeVehicle.speed) / this.activeVehicle.definition.maxSpeed,
      );
      if (result.collided) {
        const speedRatio = THREE.MathUtils.clamp(
          (Math.abs(result.speed) - 2) / Math.max(1, this.activeVehicle.definition.maxSpeed - 2),
          0,
          1,
        );
        const damage = 0.05 + speedRatio * 0.05;
        if (this.activeVehicle.takeDamage(this.elapsed, damage)) {
          this.hud.showToast(this.i18n.t('vehicle.damage'), 1700);
          this.syncGarageCondition();
        }
        if (this.activeVehicle.condition <= 0) {
          soundFX.playExplosion();
          const destroyed = this.activeVehicle;
          this.exitVehicle();
          destroyed.setVisible(false);
        }
      }
      this.save.player = {
        x: this.activeVehicle.position.x,
        z: this.activeVehicle.position.z,
        yaw: this.activeVehicle.yaw,
      };
    } else {
      // Si el jugador viaja subido al capó o techo de un coche de tráfico, lo acompañamos.
      if (this.ridingTraffic) {
        const pos = this.world.traffic?.positionOf?.(this.ridingTraffic.id);
        if (pos) {
          const carryX = this.player.position.x + (pos.x - this.ridingTraffic.x);
          const carryZ = this.player.position.z + (pos.z - this.ridingTraffic.z);
          if (this.world.canMoveTo(carryX, carryZ, 0.36, this.player.position.y)) {
            this.player.position.x = carryX;
            this.player.position.z = carryZ;
          }
          this.ridingTraffic.x = pos.x;
          this.ridingTraffic.z = pos.z;
        } else {
          this.ridingTraffic = null;
        }
      }
      const footY = this.player.position.y;
      this.player.move(
        delta,
        movement,
        this.cameraYaw,
        this.input.isDown('run'),
        (x, z) =>
          this.world.canMoveTo(x, z, 0.36, footY) &&
          !this.parkedVehicleCollision(x, z, 0.36, null, footY) &&
          !this.world.vehicleCollision(x, z, 0.36, footY) &&
          // Los peatones bloquean salvo cuando el jugador ya está encima de uno (`underfoot`),
          // sin saltar nunca las colisiones de edificios, bancos, fuentes ni vehículos.
          (!this.world.crowd.collides(x, z, 0.36) || this.world.crowd.underfoot(0.36)),
        this.input.isDown('crouch'),
      );
      this.updatePlayerSupport(delta);
      this.player.update(delta);
      this.controlledMotion = Math.min(1, Math.hypot(movement.x, movement.z));
    }

    this.updateCrate(delta);
    const playerPosition = this.currentPosition();
    this.playerHitCooldown = Math.max(0, this.playerHitCooldown - delta);
    this.collectTrafficObstacles(playerPosition);
    this.world.update(delta, playerPosition, this.save.heat, {
      colliderRadius: this.activeVehicle ? 1.15 : 0.55,
      trafficObstacles: this.trafficObstacles,
      onPedestrianKilled: () => {
        this.police.reportCrime(this.save, playerPosition);
        this.hud.showToast(this.i18n.t('toast.heat', { stars: this.save.heat }));
      },
    });
    if (!this.activeVehicle && this.world.pushCircleOutOfVehicles) {
      const push = this.world.pushCircleOutOfVehicles(
        this.player.position.x,
        this.player.position.z,
        0.36,
        this.player.position.y,
      );
      if (push) {
        const nextX = this.player.position.x + push.x;
        const nextZ = this.player.position.z + push.z;
        if (this.world.canMoveTo(nextX, nextZ, 0.32, this.player.position.y)) {
          this.player.position.x = nextX;
          this.player.position.z = nextZ;
        } else if (
          this.world.canMoveTo(nextX, this.player.position.z, 0.32, this.player.position.y)
        ) {
          this.player.position.x = nextX;
        } else if (
          this.world.canMoveTo(this.player.position.x, nextZ, 0.32, this.player.position.y)
        ) {
          this.player.position.z = nextZ;
        }
      }
    }
    const heatDropped = this.police.update(this.save, playerPosition, delta, this.world.isNight);
    if (heatDropped) this.hud.showToast(this.i18n.t('toast.heatGone'));
    if (this.activeVehicle) this.syncGarageCondition();
    this.save.playTimeSeconds += delta;
    this.applyLookStick(delta);
    this.applyKeyboardCamera(delta);
    this.updateCamera(delta);
  }

  /** Stick táctil derecho: la deflexión gira la cámara a velocidad proporcional (yaw y, en 1ª persona, pitch). */
  private applyLookStick(delta: number): void {
    const look = this.input.look();
    const yawAxis = shapeAxis(look.x, 0.09, 1.45);
    const pitchAxis = shapeAxis(look.y, 0.09, 1.45);
    if (yawAxis === 0 && pitchAxis === 0) return;
    this.orbitCamera(-yawAxis * 3.1 * delta, pitchAxis * 2.1 * delta);
  }

  private updateCamera(delta: number, snap = false): void {
    const target = this.currentPosition();
    const driving = Boolean(this.activeVehicle);
    const actorYaw = this.activeVehicle ? this.activeVehicle.yaw : this.player.root.rotation.y;
    this.syncCameraPerspective();

    if (this.cameraMode === 'first') {
      this.updateFirstPersonCamera(target, driving, actorYaw, delta);
    } else {
      const manualCamera = this.elapsed - this.lastManualCameraAt < 1.1;
      const yawDifference = Math.abs(
        Math.atan2(Math.sin(actorYaw - this.cameraYaw), Math.cos(actorYaw - this.cameraYaw)),
      );
      const canFollow = driving || yawDifference < Math.PI * 0.58;
      if (this.controlledMotion > 0.035 && !manualCamera && canFollow) {
        const followRate = driving ? 2.1 + this.controlledMotion * 1.8 : 3.4;
        this.cameraYaw = lerpAngle(
          this.cameraYaw,
          actorYaw,
          snap ? 1 : 1 - Math.exp(-delta * followRate),
        );
      }

      const forwardX = -Math.sin(this.cameraYaw);
      const forwardZ = -Math.cos(this.cameraYaw);
      const actorForwardX = -Math.sin(actorYaw);
      const actorForwardZ = -Math.cos(actorYaw);
      const distance = (driving ? 8.4 + this.controlledMotion * 2.1 : 6.2) * this.zoom;
      const height =
        distance * Math.tan(this.orbitPitch) + (driving ? this.controlledMotion * 0.4 : 0);
      const lead = driving ? this.controlledMotion * 4.2 : this.controlledMotion * 0.55;
      this.cameraTarget.set(
        target.x + actorForwardX * lead,
        target.y + (driving ? 0.95 : 1.2),
        target.z + actorForwardZ * lead,
      );

      let clearDistance = distance;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const testX = target.x - forwardX * clearDistance;
        const testZ = target.z - forwardZ * clearDistance;
        if (this.world.canMoveTo(testX, testZ, 0.45)) break;
        clearDistance = Math.max(2.4, clearDistance - 1.05);
      }
      this.cameraDesired.set(
        target.x - forwardX * clearDistance,
        target.y + height,
        target.z - forwardZ * clearDistance,
      );
      if (snap) this.camera.position.copy(this.cameraDesired);
      else this.camera.position.lerp(this.cameraDesired, 1 - Math.exp(-delta * 6.2));
      this.camera.lookAt(this.cameraTarget);
    }

    const desiredFov =
      this.cameraMode === 'first'
        ? (driving ? 70 : 68) + this.controlledMotion * (driving ? 7 : 2)
        : 58 + (driving ? this.controlledMotion * 10 : 0);
    if (Math.abs(this.camera.fov - desiredFov) > 0.04) {
      this.camera.fov += (desiredFov - this.camera.fov) * (1 - Math.exp(-delta * 4));
      this.camera.updateProjectionMatrix();
    }
    const far = this.settings.drawDistance + 90;
    if (this.camera.far !== far) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
    const near = this.cameraMode === 'first' ? 0.045 : 0.1;
    if (this.camera.near !== near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateFirstPersonCamera(
    target: THREE.Vector3,
    driving: boolean,
    actorYaw: number,
    delta: number,
  ): void {
    const manualCamera = this.elapsed - this.lastManualCameraAt < 1.1;
    if (driving && this.controlledMotion > 0.02 && !manualCamera) {
      this.cameraYaw = lerpAngle(
        this.cameraYaw,
        actorYaw,
        1 - Math.exp(-delta * (2.4 + this.controlledMotion * 2)),
      );
      this.cameraPitch += (-0.03 - this.cameraPitch) * (1 - Math.exp(-delta * 3));
    }

    if (this.activeVehicle) {
      this.activeVehicle.firstPersonPosition(this.firstPersonEye);
    } else {
      const stride = this.input.isDown('run') ? 13 : 9;
      const bob = Math.sin(this.elapsed * stride) * 0.025 * this.controlledMotion;
      this.firstPersonEye.copy(target);
      this.firstPersonEye.y += (this.character === 'madrilena' ? 1.56 : 1.62) + bob;
    }

    const horizontal = Math.cos(this.cameraPitch);
    this.cameraTarget.set(
      this.firstPersonEye.x - Math.sin(this.cameraYaw) * horizontal * 12,
      this.firstPersonEye.y + Math.sin(this.cameraPitch) * 12,
      this.firstPersonEye.z - Math.cos(this.cameraYaw) * horizontal * 12,
    );
    this.camera.position.copy(this.firstPersonEye);
    this.camera.lookAt(this.cameraTarget);
  }

  private syncCameraPerspective(): void {
    const first = this.cameraMode === 'first';
    this.player.setVisible(!first && !this.activeVehicle);
    for (const vehicle of this.vehicles) {
      vehicle.setFirstPerson(first && vehicle === this.activeVehicle);
    }
  }

  private toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
    try {
      localStorage.setItem(CAMERA_MODE_KEY, this.cameraMode);
    } catch {
      // La cámara sigue funcionando aunque el navegador bloquee el almacenamiento.
    }
    this.cameraYaw = this.activeVehicle ? this.activeVehicle.yaw : this.player.root.rotation.y;
    this.cameraPitch = this.cameraMode === 'first' ? -0.03 : 0;
    this.lastManualCameraAt = -10;
    this.hud.setCameraMode(this.cameraMode);
    this.hud.showToast(
      this.i18n.t(this.cameraMode === 'first' ? 'game.firstPerson' : 'game.thirdPerson'),
      1400,
    );
    this.updateCamera(0, true);
  }

  private updateHud(): void {
    const position = this.currentPosition();
    const mission = this.missions.current(this.save);
    const action = this.getNearbyAction(position);
    const vehicleDefinition = this.activeVehicle?.definition;
    const value =
      this.activeVehicle && vehicleDefinition
        ? vehicleValue(
            vehicleDefinition,
            this.activeVehicle.condition,
            this.save.heat,
            this.save.chapter,
          )
        : null;
    const vehicles = this.vehicles.map((vehicle) => ({
      x: vehicle.position.x,
      z: vehicle.position.z,
      active: vehicle.root.visible,
      stolen: this.save.vehicleStatus[vehicle.id] === 'stolen',
    }));
    const activeMarker = this.missions.activeMarker(this.save);
    const markerPosition = this.world.markerPosition(activeMarker);
    const objectiveDistance = markerPosition
      ? Math.round(Math.hypot(markerPosition.x - position.x, markerPosition.z - position.z))
      : 0;
    const frame: HudFrame = {
      save: this.save,
      position,
      objectiveTitle: this.i18n.t(mission.titleKey),
      objective: this.i18n.t(mission.objectiveKey),
      activeMarker,
      objectiveDistance,
      time: this.world.timeLabel,
      weather: this.world.weather,
      isNight: this.world.isNight,
      vehicleName: vehicleDefinition ? this.i18n.t(vehicleDefinition.nameKey) : null,
      vehicleValue: value,
      vehicleCondition: this.activeVehicle?.condition ?? null,
      fuel: this.activeVehicle?.fuel ?? null,
      fuelCapacity: this.activeVehicle?.fuelCapacity ?? null,
      speed: this.activeVehicle?.speed ?? 0,
      heading: this.activeVehicle?.yaw ?? this.player.root.rotation.y,
      nearestAction: action,
      vehicles,
      police: this.world.policePositions(),
      fps: this.fps,
      drawCalls: this.renderer.info.render.calls,
      debug: this.settings.debug,
    };
    this.hud.setDriving(Boolean(this.activeVehicle));
    this.hud.update({ ...frame, lives: this.playerLives });
    if (this.activeVehicle) {
      const nearService = ['scrapyard', 'fuel', 'workshop'].some((id) =>
        this.nearMarker(id as WorldMarkerDefinition['id'], position, 7),
      );
      this.hud.updateInteractLabel(nearService ? 'game.mobileInteract' : 'game.mobileExit');
    } else if (action?.labelKey === 'game.market') {
      this.hud.updateInteractLabel('game.market');
    } else if (action?.labelKey === 'game.deliver') {
      this.hud.updateInteractLabel('game.deliver');
    } else if (action?.labelKey === 'game.enterCar') {
      this.hud.updateInteractLabel('game.mobileDrive');
    } else {
      this.hud.updateInteractLabel('game.mobileInteract');
    }
  }

  private getNearbyAction(position: THREE.Vector3): HudFrame['nearestAction'] {
    if (this.activeVehicle) {
      const service = WORLD_MARKERS.find(
        (marker) =>
          (marker.id === 'fuel' || marker.id === 'workshop') &&
          this.markerDistance(marker.id, position) < 7,
      );
      if (service)
        return {
          labelKey: 'game.interact',
          key: this.keyLabel('interact'),
          name: this.i18n.t(service.titleKey),
          action: 'interact',
        };
      const scrapyard = this.markerDistance('scrapyard', position);
      if (scrapyard <= 7) {
        return {
          labelKey: 'game.sell',
          key: this.keyLabel('interact'),
          name: this.i18n.t('npc.scrapyard'),
          action: 'interact',
        };
      }
      const nearest = this.world.nearestMarker(position);
      if (nearest && nearest.distance < 4.8) {
        return {
          labelKey: 'game.exitCar',
          key: this.keyLabel('interact'),
          name: this.i18n.t(nearest.marker.titleKey),
          action: 'interact',
        };
      }
      return null;
    }

    if (this.crateHeld || this.crate.position.distanceTo(position) < 2) {
      return {
        labelKey: 'game.interact',
        key: this.keyLabel('interact'),
        name: this.i18n.t(
          this.crateBroken ? 'object.repair' : this.crateHeld ? 'object.drop' : 'object.pickup',
        ),
        action: 'interact',
      };
    }
    const nearVehicle = this.nearestUsableVehicle(position);
    const nearTraffic = this.world.nearestTrafficVehicle?.(position, 4.6) ?? null;
    const nearest = this.world.nearestMarker(position);
    const markerInRange = nearest && nearest.distance <= nearest.marker.radius + 2;
    const parkedDist = nearVehicle && nearVehicle.distance < 4.3 ? nearVehicle.distance : Infinity;
    const trafficDist = nearTraffic ? nearTraffic.distance : Infinity;
    const bestVehicleDist = Math.min(parkedDist, trafficDist);
    if (
      Number.isFinite(bestVehicleDist) &&
      (!markerInRange || bestVehicleDist < nearest.distance)
    ) {
      if (trafficDist < parkedDist && nearTraffic) {
        return {
          labelKey: 'game.steal',
          key: this.keyLabel('steal'),
          name: this.i18n.t(nearTraffic.definition.nameKey),
          action: 'steal',
        };
      }
      if (nearVehicle) {
        const isStolen = nearVehicle.status === 'stolen';
        return {
          labelKey: isStolen ? 'game.enterCar' : 'game.steal',
          key: this.keyLabel(isStolen ? 'interact' : 'steal'),
          name: this.i18n.t(nearVehicle.vehicle.definition.nameKey),
          action: isStolen ? 'interact' : 'steal',
        };
      }
    }

    if (!markerInRange) return null;
    let labelKey = 'game.interact';
    if (nearest.marker.id === 'market') labelKey = 'game.market';
    if (nearest.marker.id === 'orphanage')
      labelKey = this.save.chapter === 3 ? 'game.deliver' : 'game.interact';
    return {
      labelKey,
      key: this.keyLabel('interact'),
      name: this.i18n.t(nearest.marker.titleKey),
      action: 'interact',
    };
  }

  private interact(): void {
    const position = this.currentPosition();
    if (this.activeVehicle) {
      const service = WORLD_MARKERS.find(
        (marker) =>
          (marker.id === 'fuel' || marker.id === 'workshop') &&
          this.markerDistance(marker.id, position) < 7,
      );
      if (service) {
        if (Math.abs(this.activeVehicle.speed) > 1) this.hud.showToast(this.i18n.t('service.stop'));
        else this.openVehicleService(service.id);
        return;
      }
      if (this.nearMarker('scrapyard', position, 7)) {
        if (Math.abs(this.activeVehicle.speed) > 1) {
          this.hud.showToast(this.i18n.t('service.stop'));
          return;
        }
        this.hud.showChoices(this.i18n.t('npc.scrapyard'), this.i18n.t('service.scrapyardInfo'), [
          { label: this.i18n.t('service.sell'), action: () => this.sellVehicle() },
          { label: this.i18n.t('service.exitVehicle'), action: () => this.exitVehicle() },
        ]);
        return;
      }
      this.exitVehicle();
      return;
    }

    if (this.crateHeld || this.crate.position.distanceTo(position) < 2) {
      if (this.crateBroken) {
        this.crateBroken = false;
        this.crate.scale.y = 1;
        this.crate.position.y = this.groundY(this.crate.position.x, this.crate.position.z) + 0.3;
        this.hud.showToast(this.i18n.t('object.repaired'));
      } else {
        this.crateHeld = !this.crateHeld;
        this.crateVelocity.set(0, 0, 0);
        if (!this.crateHeld)
          this.crate.position.y = this.groundY(this.crate.position.x, this.crate.position.z) + 0.3;
        this.hud.showToast(
          this.i18n.t(this.crateHeld ? 'object.held' : 'object.dropped', {
            attack: this.input.getBindings().attack.replace('Key', ''),
            interact: this.keyLabel('interact'),
          }),
        );
      }
      void this.persistQuick();
      return;
    }
    const landmark = this.world.nearestLandmark?.(position) ?? null;
    if (landmark && landmark.distance <= 2.8) {
      this.hud.showToast(landmark.landmark.note, 5000);
      return;
    }
    const nearbyVehicle = this.nearestUsableVehicle(position, 'stolen');
    const nearest = this.world.nearestMarker(position);
    const markerInRange = nearest && nearest.distance <= nearest.marker.radius + 2;
    if (
      nearbyVehicle &&
      nearbyVehicle.distance < 4.3 &&
      (!markerInRange || nearbyVehicle.distance < nearest.distance)
    ) {
      this.enterStolenVehicle(nearbyVehicle.vehicle);
      return;
    }
    if (!markerInRange) return;
    this.interactWithMarker(nearest.marker);
  }

  private interactWithMarker(marker: WorldMarkerDefinition): void {
    if (marker.id === 'fuel' || marker.id === 'workshop') {
      this.hud.showToast(this.i18n.t('service.needCar'));
      return;
    }
    if (marker.id === 'bank' || marker.id === 'jewelry') {
      this.openRobbery(marker.id);
      return;
    }
    if (marker.id === 'courier' || marker.id === 'neighbor') {
      this.interactSideJob(marker.id);
      return;
    }
    if (marker.id === 'townhall') {
      this.hud.showToast(this.i18n.t('townhall.info'), 3600);
      return;
    }
    if (marker.id === 'market') {
      this.hud.openMarket(this.save);
      return;
    }
    if (marker.id === 'scrapyard') {
      this.hud.showToast(this.i18n.t('vehicle.noSale'));
      return;
    }
    if (marker.id === 'orphanage') {
      if (this.save.chapter !== 3) {
        this.hud.showToast(this.i18n.t('npc.notNow'));
        return;
      }
      if (!this.economy.deliverGroceries(this.save)) {
        this.hud.showToast(this.i18n.t('shop.missing'));
        return;
      }
      this.hud.showToast(this.i18n.t('shop.delivered'), 3200);
      const transition = this.missions.onGroceriesDelivered(this.save);
      this.applyTransition(transition);
      void this.persistQuick();
      return;
    }

    const transition = this.missions.interact(this.save, marker.id);
    if (transition.status === 'advance') {
      this.applyTransition(transition);
      void this.persistQuick();
    } else if (transition.status === 'finish') {
      this.finishStory();
    } else if (transition.status === 'hint') {
      this.hud.showToast(this.i18n.t('npc.notNow'));
    }
  }

  private beginHotwire(): void {
    if (this.activeVehicle || this.hud.isModalOpen) return;
    const nearestParked = this.nearestParkedVehicle(this.player.position);
    const nearestTraffic = this.world.nearestTrafficVehicle?.(this.player.position, 4.6) ?? null;
    const parkedDist =
      nearestParked && nearestParked.distance <= 4.3 ? nearestParked.distance : Infinity;
    const trafficDist = nearestTraffic ? nearestTraffic.distance : Infinity;
    if (!Number.isFinite(Math.min(parkedDist, trafficDist))) return;
    if (trafficDist < parkedDist && nearestTraffic) {
      this.selectedVehicle = null;
      this.selectedTraffic = nearestTraffic;
      this.world.holdTrafficVehicle?.(nearestTraffic.id, true);
    } else if (nearestParked) {
      this.selectedVehicle = nearestParked.vehicle;
      this.selectedTraffic = null;
    } else {
      return;
    }
    this.hotwireAttempts = 1;
    this.hotwireInZone = false;
    this.hotwireStartedPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
    this.hotwireLastInZonePerfMs = -Infinity;
    this.hotwireLastAttemptPerfMs = -Infinity;
    if (
      typeof document !== 'undefined' &&
      document.pointerLockElement &&
      document.pointerLockElement === this.renderer?.domElement
    ) {
      document.exitPointerLock?.();
    }
    this.input.clear?.();
    this.hud.openHotwire(this.hotwireAttempts, 0);
  }

  private tryHotwire(): void {
    if ((!this.selectedVehicle && !this.selectedTraffic) || this.hud.activeModal !== 'hotwire')
      return;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now - (this.hotwireLastAttemptPerfMs ?? -Infinity) < 120) return;
    this.hotwireLastAttemptPerfMs = now;
    let hit = this.hotwireInZone || now - (this.hotwireLastInZonePerfMs ?? -Infinity) <= 115;
    if (!hit && typeof this.hud.isHotwireNeedleInZone === 'function') {
      const liveNeedle = hotwireNeedleValue((now - (this.hotwireStartedPerfMs ?? 0)) / 1000);
      hit = this.hud.isHotwireNeedleInZone(liveNeedle);
      if (hit) this.hud.updateHotwireNeedle?.(liveNeedle);
    }
    if (hit) {
      this.stealSelectedVehicle();
      return;
    }
    if (this.hotwireAttempts >= 3) {
      this.cancelHotwire();
      this.hud.showToast(this.i18n.t('hotwire.fail'));
      return;
    }
    this.hotwireAttempts += 1;
    this.hotwireInZone = false;
    this.hotwireLastInZonePerfMs = -Infinity;
    this.hud.updateHotwireAttempt(this.hotwireAttempts);
    this.hud.showToast(this.i18n.t('hotwire.fail'), 1200);
  }

  private cancelHotwire(): void {
    if (this.selectedTraffic) {
      this.world.holdTrafficVehicle?.(this.selectedTraffic.id, false);
      this.selectedTraffic = null;
    }
    this.selectedVehicle = null;
    this.hud.closeModal();
  }

  /** Crea la instancia conducible de un coche robado del tráfico y saca al conductor a pie. */
  private hijackSelectedTraffic(): VehicleEntity | null {
    const target = this.selectedTraffic;
    this.selectedTraffic = null;
    if (!target) return null;
    const hijacked = this.world.hijackTrafficVehicle?.(target.id) ?? target;
    if (!hijacked) return null;
    this.pruneAbandonedTrafficVehicles(hijacked.x, hijacked.z);
    const id = this.nextTrafficVehicleId(hijacked.definition.id);
    const character = this.character ?? normalizeCharacter(this.save?.character);
    const vehicle = new VehicleEntity(
      hijacked.definition,
      { x: hijacked.x, z: hijacked.z, yaw: hijacked.yaw },
      character,
      { id, fromTraffic: true },
    );
    vehicle.setGroundHeight(this.groundY(hijacked.x, hijacked.z), true);
    this.world.add?.(vehicle.root);
    this.vehicles.push(vehicle);

    // Expulsar al transeúnte por la puerta del conductor (o un lateral despejado) huyendo a pie.
    const side = hijacked.definition.width / 2 + 0.85;
    const preferredSign = (hijacked.definition.driver?.seatX ?? -0.4) <= 0 ? -1 : 1;
    const cos = Math.cos(hijacked.yaw);
    const sin = Math.sin(hijacked.yaw);
    const preferredX = hijacked.x + cos * (preferredSign * side);
    const preferredZ = hijacked.z - sin * (preferredSign * side);
    const preferredClear =
      this.world.canMoveTo(preferredX, preferredZ, 0.45) &&
      !this.parkedVehicleCollision(preferredX, preferredZ, 0.45, vehicle);
    const fallback = preferredClear ? null : this.findVehicleExit(vehicle, false);
    const ejectX = preferredClear ? preferredX : (fallback?.x ?? preferredX);
    const ejectZ = preferredClear ? preferredZ : (fallback?.z ?? preferredZ);
    this.world.ejectTrafficDriver?.(ejectX, ejectZ, hijacked.x, hijacked.z);
    return vehicle;
  }

  private nextTrafficVehicleId(baseId: string): string {
    const used = new Set(this.vehicles.map((vehicle) => vehicle.id));
    let candidate = `${baseId}#t${this.trafficStealSeq || 1}`;
    while (used.has(candidate) || candidate in this.save.vehicleStatus) {
      this.trafficStealSeq = (this.trafficStealSeq || 1) + 1;
      candidate = `${baseId}#t${this.trafficStealSeq}`;
    }
    this.trafficStealSeq = (this.trafficStealSeq || 1) + 1;
    return candidate;
  }

  private pruneAbandonedTrafficVehicles(refX: number, refZ: number): void {
    const extras = this.vehicles.filter(
      (vehicle) => vehicle.fromTraffic && vehicle !== this.activeVehicle,
    );
    if (extras.length < 4) return;
    extras.sort(
      (a, b) =>
        Math.hypot(b.position.x - refX, b.position.z - refZ) -
        Math.hypot(a.position.x - refX, a.position.z - refZ),
    );
    const oldest = extras[0];
    const index = this.vehicles.indexOf(oldest);
    if (index >= 0) this.vehicles.splice(index, 1);
    delete this.save.vehicleStatus[oldest.id];
    if (this.save.vehiclePositions) delete this.save.vehiclePositions[oldest.id];
    if (this.save.vehicleDetails) delete this.save.vehicleDetails[oldest.id];
    this.save.garage = this.save.garage.filter((entry) => entry.vehicleId !== oldest.id);
    oldest.dispose();
  }

  private stealSelectedVehicle(): void {
    const vehicle = this.selectedVehicle ?? this.hijackSelectedTraffic();
    if (!vehicle) return;
    const vehicleId = vehicle.id;
    this.save.vehicleStatus[vehicleId] = 'stolen';
    this.save.activeVehicleId = vehicleId;
    vehicle.speed = 0;
    vehicle.condition = 1;
    this.save.garage.push({ vehicleId, condition: vehicle.condition });
    this.activeVehicle = vehicle;
    this.cameraYaw = vehicle.yaw;
    this.lastManualCameraAt = -10;
    vehicle.setDriverActive(true);
    this.player.setVisible(false);
    this.player.setSeated(true);
    this.selectedVehicle = null;
    this.selectedTraffic = null;
    this.hud.closeModal();
    const position = this.currentPosition();
    this.police.reportCrime(this.save, position);
    this.world.crimeReported(position);
    this.hud.showToast(
      `${this.i18n.t('hotwire.success')} · ${this.i18n.t('toast.heat', { stars: this.save.heat })}`,
      4200,
    );
    void this.persistQuick();
  }

  private sellVehicle(): void {
    const vehicle = this.activeVehicle;
    if (!vehicle) {
      this.hud.showToast(this.i18n.t('vehicle.noSale'));
      return;
    }
    const exit = this.findVehicleExit(vehicle, true);
    if (!exit) {
      this.hud.showToast(this.i18n.t('service.noExit'));
      return;
    }
    const policeClose = this.world.nearestPoliceDistance(vehicle.position) < 5.5;
    if (policeClose && this.save.heat >= 2) {
      this.hud.showToast(this.i18n.t('vehicle.policeNearby'));
      return;
    }
    const result = this.economy.sellCurrentVehicle(this.save);
    if (result.status === 'police-nearby') {
      this.hud.showToast(this.i18n.t('vehicle.policeNearby'));
      return;
    }
    if (result.status !== 'sold') {
      this.hud.showToast(this.i18n.t('vehicle.noSale'));
      return;
    }

    vehicle.setDriverActive(false);
    vehicle.setVisible(false);
    this.activeVehicle = null;
    // El personaje entró en el coche con `setSeated(true)`, que además lo oculta: hay que soltar
    // las dos marcas o el jugador reaparece invisible al bajar.
    this.player.setSeated(false);
    this.player.setVisible(true);
    this.player.position.set(exit.x, this.groundY(exit.x, exit.z), exit.z);
    this.player.setGroundHeight(this.groundY(exit.x, exit.z), true);
    this.player.face(Math.PI / 2);
    this.cameraYaw = this.player.root.rotation.y;
    this.save.player = this.player.serialize();
    this.hud.showToast(this.i18n.t('vehicle.sold', { amount: result.amount }), 3600);
    const transition = this.missions.onVehicleSold(this.save);
    if (transition) this.applyTransition(transition);
    void this.persistQuick();
  }

  private findVehicleExit(
    vehicle: VehicleEntity,
    allowCenter = false,
  ): { x: number; z: number } | null {
    const side = vehicle.definition.width / 2 + 0.7;
    const end = vehicle.definition.length / 2 + 0.7;
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);
    const offsets = [
      [side, 0],
      [-side, 0],
      [0, end],
      [0, -end],
    ];
    if (allowCenter) offsets.push([0, 0]);
    for (const [localX, localZ] of offsets) {
      const x = vehicle.position.x + cos * localX + sin * localZ;
      const z = vehicle.position.z - sin * localX + cos * localZ;
      if (
        this.world.canMoveTo(x, z, 0.5) &&
        !this.parkedVehicleCollision(x, z, 0.5, vehicle) &&
        !this.world.vehicleCollision(x, z, 0.5)
      )
        return { x, z };
    }
    return null;
  }

  private exitVehicle(): void {
    if (!this.activeVehicle) return;
    const vehicle = this.activeVehicle;
    if (Math.abs(vehicle.speed) > 1) {
      this.hud.showToast(this.i18n.t('service.stop'));
      return;
    }
    const exit = this.findVehicleExit(vehicle);
    if (!exit) {
      this.hud.showToast(this.i18n.t('service.noExit'));
      return;
    }
    vehicle.setDriverActive(false);
    if (vehicle.definition.drift && vehicle.id === vehicle.definition.id) {
      const spawn = vehicle.definition.spawn;
      vehicle.position.set(spawn.x, this.groundY(spawn.x, spawn.z), spawn.z);
      vehicle.setYaw(spawn.yaw);
      delete this.save.vehiclePositions[vehicle.id];
    }
    this.activeVehicle = null;
    this.cameraYaw = vehicle.yaw;
    this.lastManualCameraAt = -10;
    this.save.activeVehicleId = null;
    this.player.setVisible(true);
    this.player.setSeated(false);
    this.player.position.set(exit.x, this.groundY(exit.x, exit.z), exit.z);
    this.player.setGroundHeight(this.groundY(exit.x, exit.z), true);
    this.player.face(vehicle.yaw);
    vehicle.speed = 0;
    this.save.player = this.player.serialize();
    void this.persistQuick();
  }

  private enterStolenVehicle(vehicle: VehicleEntity): void {
    if (this.save.vehicleStatus[vehicle.id] !== 'stolen') return;
    if (!this.save.garage.some((entry) => entry.vehicleId === vehicle.id)) return;
    this.activeVehicle = vehicle;
    this.cameraYaw = vehicle.yaw;
    this.lastManualCameraAt = -10;
    vehicle.setDriverActive(true);
    this.save.activeVehicleId = vehicle.id;
    this.player.setVisible(false);
    this.player.setSeated(true);
    vehicle.speed = 0;
    void this.persistQuick();
  }

  private attack(): void {
    if (this.activeVehicle) return;
    if (this.crateHeld) {
      this.crateHeld = false;
      const yaw = this.player.root.rotation.y;
      this.crateVelocity.set(-Math.sin(yaw) * 8, 4, -Math.cos(yaw) * 8);
      this.hud.showToast(this.i18n.t('object.thrown'));
      void this.persistQuick();
      return;
    }
    this.player.punch();
    if (this.world.scarePedestrians(this.player.position.x, this.player.position.z)) {
      this.reputation.add(this.save, 'barrioReputation', -1);
      this.police.reportCrime(this.save, this.player.position);
      this.world.crimeReported(this.player.position);
      this.hud.showToast(this.i18n.t('toast.attack'));
    }
  }

  private updateCrate(delta: number): void {
    if (this.crateHeld) {
      const yaw = this.player.root.rotation.y;
      this.crate.position.set(
        this.player.position.x - Math.sin(yaw) * 0.65,
        this.player.position.y + 1,
        this.player.position.z - Math.cos(yaw) * 0.65,
      );
      return;
    }
    if (this.crateVelocity.lengthSq() === 0) return;
    const nextX = this.crate.position.x + this.crateVelocity.x * delta;
    const nextZ = this.crate.position.z + this.crateVelocity.z * delta;
    if (this.world.canMoveTo(nextX, nextZ, 0.3)) {
      this.crate.position.x = nextX;
      this.crate.position.y = this.groundY(nextX, nextZ) + (this.crateBroken ? 0.105 : 0.3);
      this.crate.position.z = nextZ;
    } else {
      this.crateVelocity.x *= -0.2;
      this.crateVelocity.z *= -0.2;
      this.crateBroken = true;
      this.crate.scale.y = 0.35;
    }
    this.crateVelocity.y -= 9.8 * delta;
    this.crate.position.y += this.crateVelocity.y * delta;
    if (this.crate.position.y <= (this.crateBroken ? 0.105 : 0.3)) {
      this.crate.position.y = this.crateBroken ? 0.105 : 0.3;
      this.crateVelocity.set(0, 0, 0);
      void this.persistQuick();
    }
  }

  private useItem(): void {
    const result = this.police.throwSoda(this.save, this.currentPosition());
    if (result === 'used') {
      this.hud.showToast(this.i18n.t('toast.sodaUsed'));
      void this.persistQuick();
    } else {
      this.hud.showToast(this.i18n.t(result === 'no-heat' ? 'toast.noHeat' : 'toast.noSoda'));
    }
  }

  private buyItem(itemId: string): void {
    const result = this.economy.buy(this.save, itemId);
    const item = MARKET_ITEMS.find((candidate) => candidate.id === itemId);
    if (result === 'bought' && item) {
      this.hud.showToast(this.i18n.t('shop.bought', { item: this.i18n.t(item.nameKey) }));
      void this.persistQuick();
    } else {
      this.hud.showToast(this.i18n.t('shop.notEnough', this.protagonistVars()));
    }
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    this.hud.refreshMarket(this.save);
  }

  private protagonistVars(): { name: string; Name: string } {
    const character = this.character ?? normalizeCharacter(this.save?.character);
    const label = this.i18n.t(`character.${character}`);
    return { name: label.toLowerCase(), Name: label };
  }

  private applyTransition(transition: MissionTransition): void {
    if (transition.status !== 'advance') return;
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    void this.persistQuick();
    const next = CHAPTERS[transition.nextChapter - 1];
    if (!next) return;
    this.hud.showChapterDialogue(
      next.number,
      this.i18n.t(next.titleKey),
      this.i18n.t(next.dialogueKey, this.protagonistVars()),
    );
  }

  private showTutorial(): void {
    const character = this.character ?? normalizeCharacter(this.save?.character);
    const bodyKey = character === 'madrilena' ? 'tutorial.body.madrilena' : 'tutorial.body';
    this.hud.showGenericDialog(
      this.i18n.t('tutorial.title'),
      this.i18n.t(bodyKey, {
        ...this.protagonistVars(),
        forward: this.input.getBindings().moveForward.replace('Key', ''),
        interact: this.keyLabel('interact'),
        steal: this.keyLabel('steal'),
      }),
      () => {
        this.save.tutorialCompleted = true;
        void this.persistQuick();
        this.showCurrentChapterIntro();
      },
    );
  }

  private openVehicleService(id: WorldMarkerDefinition['id']): void {
    const vehicle = this.activeVehicle;
    if (!vehicle) return;
    if (id === 'fuel') {
      const litres = Math.max(0, vehicle.fuelCapacity - vehicle.fuel);
      const cost = Math.ceil(litres * 8);
      this.hud.showChoices(
        this.i18n.t('npc.fuel'),
        this.i18n.t('service.fuelInfo', {
          fuel: vehicle.fuel.toFixed(1),
          capacity: vehicle.fuelCapacity,
          consumption: vehicle.consumption,
          cost,
        }),
        [
          {
            label: this.i18n.t('service.refuel', { cost }),
            action: () => {
              if (litres < 0.01) {
                this.hud.showToast(this.i18n.t('service.full'));
                return;
              }
              if (this.save.money < cost) {
                this.hud.showToast(this.i18n.t('shop.notEnough', this.protagonistVars()));
                return;
              }
              this.save.money -= cost;
              vehicle.fuel = vehicle.fuelCapacity;
              this.hud.showToast(this.i18n.t('service.done'));
              void this.persistQuick();
            },
          },
          { label: this.i18n.t('service.exitVehicle'), action: () => this.exitVehicle() },
        ],
      );
      return;
    }
    const repairCost = Math.ceil((1 - vehicle.condition) * 250);
    const spend = (cost: number, action: () => void): void => {
      if (this.save.money < cost) {
        this.hud.showToast(this.i18n.t('shop.notEnough', this.protagonistVars()));
        return;
      }
      this.save.money -= cost;
      action();
      this.syncGarageCondition();
      this.hud.showToast(this.i18n.t('service.done'));
      void this.persistQuick();
    };
    this.hud.showChoices(this.i18n.t('npc.workshop'), this.i18n.t('service.workshopInfo'), [
      {
        label: this.i18n.t('service.repair', { cost: repairCost }),
        action: () =>
          spend(repairCost, () => {
            vehicle.condition = 1;
          }),
      },
      {
        label: this.i18n.t('service.paint'),
        action: () =>
          spend(80, () => {
            const colors = [0x9d342f, 0x355b8c, 0xe1a23e, 0x20232a];
            vehicle.setPaint(colors[(colors.indexOf(vehicle.paint) + 1) % colors.length]);
          }),
      },
      {
        label: this.i18n.t(vehicle.tuned ? 'service.tuned' : 'service.tune'),
        action: () => {
          if (vehicle.tuned) return;
          spend(160, () => {
            vehicle.tuned = true;
          });
        },
      },
      {
        label: this.i18n.t('service.changeCar'),
        action: () => this.openCarSwap(vehicle),
      },
      { label: this.i18n.t('service.exitVehicle'), action: () => this.exitVehicle() },
    ]);
  }

  /** Coches robados que ya están en el garaje y se pueden sacar desde el taller. */
  private openCarSwap(current: VehicleEntity): void {
    const others = this.vehicles.filter(
      (other) =>
        other !== current &&
        this.save.vehicleStatus[other.id] === 'stolen' &&
        this.save.garage.some((entry) => entry.vehicleId === other.id),
    );
    if (others.length === 0) {
      this.hud.showToast(this.i18n.t('service.noOtherCar'));
      return;
    }
    this.hud.showChoices(this.i18n.t('service.changeCar'), this.i18n.t('service.pickCar'), [
      ...others.map((other) => ({
        label: this.i18n.t(other.definition.nameKey),
        action: () => this.swapVehicle(current, other),
      })),
      { label: this.i18n.t('service.back'), action: () => this.openVehicleService('workshop') },
    ]);
  }

  /** El coche actual queda aparcado a un lado del taller y el elegido ocupa su sitio. */
  private swapVehicle(current: VehicleEntity, next: VehicleEntity): void {
    if (Math.abs(current.speed) > 1) {
      this.hud.showToast(this.i18n.t('service.stop'));
      return;
    }
    this.syncGarageCondition();
    const x = current.position.x;
    const z = current.position.z;
    const yaw = current.yaw;
    // Lado derecho del coche respecto a su sentido de marcha (forward = (-sin yaw, -cos yaw)).
    const parkX = x + Math.cos(yaw) * 3.4;
    const parkZ = z - Math.sin(yaw) * 3.4;
    current.setDriverActive(false);
    current.speed = 0;
    current.position.set(parkX, this.groundY(parkX, parkZ), parkZ);
    current.setYaw(yaw);
    this.save.vehiclePositions[current.id] = { x: parkX, z: parkZ, yaw };
    this.activeVehicle = null;
    next.position.set(x, this.groundY(x, z), z);
    next.setYaw(yaw);
    next.speed = 0;
    delete this.save.vehiclePositions[next.id];
    this.enterStolenVehicle(next);
    this.hud.showToast(this.i18n.t('service.swapped'));
  }

  private openRobbery(id: 'bank' | 'jewelry'): void {
    this.save.sideJobs ??= {};
    if (this.save.sideJobs[id]) {
      this.hud.showToast(this.i18n.t('side.already'));
      return;
    }
    const amount = id === 'bank' ? 750 : 450;
    this.hud.showChoices(this.i18n.t(`npc.${id}`), this.i18n.t('side.robberyWarning', { amount }), [
      {
        label: this.i18n.t('side.rob'),
        action: () => {
          this.save.sideJobs![id] = true;
          this.save.money += amount;
          this.police.reportCrime(this.save, this.currentPosition());
          this.police.reportCrime(this.save, this.currentPosition());
          this.world.crimeReported(this.currentPosition());
          this.hud.showToast(this.i18n.t('side.robbed', { amount }));
          void this.persistQuick();
        },
      },
    ]);
  }

  private interactSideJob(id: 'courier' | 'neighbor'): void {
    this.save.sideJobs ??= {};
    const jobs = this.save.sideJobs;
    if (id === 'courier') {
      if (jobs.deliveryDone) {
        if (jobs.breadStarted && !jobs.breadDone) {
          if (this.save.inventory.bread < 1) {
            this.hud.showToast(this.i18n.t('side.breadMissing'));
            return;
          }
          this.save.inventory.bread -= 1;
          this.save.money += 90;
          jobs.breadDone = true;
          this.reputation.add(this.save, 'contactReputation', 5);
          this.hud.showGenericDialog(this.i18n.t('npc.courier'), this.i18n.t('side.breadDone'));
          void this.persistQuick();
        } else this.hud.showToast(this.i18n.t('side.already'));
        return;
      }
      if (jobs.deliveryStarted) {
        this.hud.showToast(this.i18n.t('side.deliveryReminder'));
        return;
      }
      this.hud.showChoices(this.i18n.t('npc.courier'), this.i18n.t('side.deliveryOffer'), [
        {
          label: this.i18n.t('side.accept'),
          action: () => {
            jobs.deliveryStarted = true;
            this.hud.showToast(this.i18n.t('side.deliveryReminder'));
            void this.persistQuick();
          },
        },
      ]);
      return;
    }
    if (jobs.deliveryDone && !jobs.breadStarted) {
      this.hud.showChoices(this.i18n.t('npc.neighbor'), this.i18n.t('side.breadOffer'), [
        {
          label: this.i18n.t('side.accept'),
          action: () => {
            jobs.breadStarted = true;
            this.hud.showToast(this.i18n.t('side.breadReminder'));
            void this.persistQuick();
          },
        },
      ]);
      return;
    }
    if (!jobs.deliveryStarted || jobs.deliveryDone) {
      this.hud.showToast(
        this.i18n.t(
          jobs.breadStarted && !jobs.breadDone ? 'side.breadReminder' : 'side.neighborIdle',
        ),
      );
      return;
    }
    jobs.deliveryDone = true;
    this.save.money += 120;
    this.reputation.add(this.save, 'barrioReputation', 5);
    this.hud.showGenericDialog(
      this.i18n.t('npc.neighbor'),
      this.i18n.t('side.deliveryDone', this.protagonistVars()),
    );
    void this.persistQuick();
  }

  private showCurrentChapterIntro(): void {
    const current = CHAPTERS[this.save.chapter - 1];
    if (!current) return;
    this.hud.showIntroDialogue(
      current.number,
      this.i18n.t(current.titleKey),
      this.i18n.t(current.dialogueKey, this.protagonistVars()),
    );
  }

  private finishStory(): void {
    this.save.finished = true;
    this.captureSave();
    this.hud.showFinish();
    void this.persistQuick();
  }

  private handleEscape(): void {
    switch (this.hud.activeModal) {
      case 'pause':
        if (this.hud.pauseSubmenu !== 'main') this.showPauseMain();
        else this.resumeGame();
        break;
      case 'hotwire':
        this.cancelHotwire();
        break;
      case 'market':
      case 'dialog':
        this.hud.closeModal();
        break;
      case 'finish':
        break;
      case 'none':
        this.pauseGame();
        break;
    }
  }

  private pauseGame(): void {
    if (this.hud.activeModal !== 'none') return;
    this.input.clear();
    this.showPauseMain();
  }

  private showPauseMain(): void {
    this.hud.showPause(this.timeScale, (scale) => this.setTimeScale(scale), this.character);
  }

  private resumeGame(): void {
    this.hud.closeModal();
    this.input.clear();
    this.lastFrameTime = performance.now();
  }

  private async openPauseSlots(
    mode: 'save' | 'load',
    initialTab?: PlayableCharacter,
  ): Promise<void> {
    const saves = await saveManager.listSlots();
    if (this.disposed || this.hud.activeModal !== 'pause') return;
    this.hud.showPauseSlots(mode, {
      saves,
      activeCharacter: this.character,
      activeSlot: this.save.slot,
      initialTab,
      onBack: () => this.showPauseMain(),
      onSaveSlot: (slot) => void this.saveToSlot(slot),
      onLoadSave: (save) => {
        // Cargar desde la pausa nunca sobrescribe antes la ranura activa con cambios sin guardar.
        this.callbacks.onLoadSave(save);
      },
      onOpenArchive: () => this.openSlots(),
    });
  }

  private async saveToSlot(slot: number): Promise<void> {
    if (this.disposed) return;
    const { start, end } = characterSlotRange(this.character);
    if (!Number.isInteger(slot) || slot < start || slot > end) return;
    this.captureSave();
    this.save.slot = slot;
    this.save.character = this.character;
    const snapshot = JSON.parse(JSON.stringify(this.save)) as GameSave;
    try {
      await saveManager.saveSlot(snapshot, slot);
      if (this.disposed) return;
      this.hud.showToast(this.i18n.t('slots.saved', { number: toLocalSlot(slot) }));
      await this.openPauseSlots('save');
    } catch {
      if (!this.disposed) this.hud.showToast(this.i18n.t('toast.saveFailed'), 6000);
    }
  }

  private async persistQuick(): Promise<boolean> {
    if (this.disposed) return false;
    this.captureSave();
    this.save.character = this.character;
    // Cada evento crea su propia instantánea; nunca se descarta mientras otra escritura sigue pendiente.
    const snapshot = JSON.parse(JSON.stringify(this.save)) as GameSave;
    try {
      await saveManager.saveSlot(snapshot, snapshot.slot);
      return true;
    } catch {
      if (!this.disposed) this.hud.showToast(this.i18n.t('toast.saveFailed'), 6000);
      return false;
    }
  }

  private openSlots(): void {
    // Se entrega una instantánea en memoria sin sobrescribir aún la ranura activa en disco.
    this.callbacks.onSlots(this.getSaveSnapshot());
  }

  private async openSettings(): Promise<void> {
    await this.persistQuick();
    this.callbacks.onSettings(this.getSaveSnapshot());
  }

  private async returnToMenu(): Promise<void> {
    await this.persistQuick();
    this.callbacks.onMenu(this.getSaveSnapshot());
  }

  private captureSave(): void {
    this.save.crate = {
      x: this.crate.position.x,
      z: this.crate.position.z,
      held: this.crateHeld,
      broken: this.crateBroken,
    };
    if (this.activeVehicle) {
      this.save.player = {
        x: this.activeVehicle.position.x,
        z: this.activeVehicle.position.z,
        yaw: this.activeVehicle.yaw,
      };
      this.save.activeVehicleId = this.activeVehicle.id;
      this.save.vehicleStatus[this.activeVehicle.id] = 'stolen';
      this.syncGarageCondition();
    } else {
      this.save.player = this.player.serialize();
      this.save.activeVehicleId = null;
    }
    this.save.vehiclePositions ??= {};
    for (const vehicle of this.vehicles) {
      const vehicleId = vehicle.id;
      if (!(vehicleId in this.save.vehicleStatus)) this.save.vehicleStatus[vehicleId] = 'parked';
      this.save.vehicleDetails ??= {};
      this.save.vehicleDetails[vehicleId] = {
        fuel: vehicle.fuel,
        paint: vehicle.paint,
        tuned: vehicle.tuned,
      };
      if (vehicle.root.visible) {
        this.save.vehiclePositions[vehicleId] = {
          x: vehicle.position.x,
          z: vehicle.position.z,
          yaw: vehicle.yaw,
        };
      }
    }
    this.save.updatedAt = Date.now();
  }

  private syncGarageCondition(): void {
    if (!this.activeVehicle) return;
    const entry = this.save.garage.find((item) => item.vehicleId === this.activeVehicle?.id);
    if (entry) entry.condition = this.activeVehicle.condition;
  }

  private groundY(x: number, z: number): number {
    return this.world.groundHeightAt?.(x, z) ?? 0;
  }

  /** Actualiza la altura de soporte bajo los pies (suelo, bancos, fuentes, coches aparcados y tráfico). */
  private updatePlayerSupport(delta: number): void {
    const px = this.player.position.x;
    const pz = this.player.position.z;
    const footY = this.player.position.y;
    const stepClearance = 0.26;
    let supportY = this.groundY(px, pz);
    const worldSupport = this.world.supportHeightAt?.(px, pz, 0.3, footY) ?? -Infinity;
    if (worldSupport > supportY) supportY = worldSupport;

    for (const vehicle of this.vehicles) {
      if (!vehicle.root.visible) continue;
      const dx = px - vehicle.position.x;
      const dz = pz - vehicle.position.z;
      const cos = Math.cos(vehicle.yaw);
      const sin = Math.sin(vehicle.yaw);
      const localX = cos * dx - sin * dz;
      const localZ = sin * dx + cos * dz;
      const nearestX = Math.max(
        -vehicle.definition.width / 2,
        Math.min(localX, vehicle.definition.width / 2),
      );
      const nearestZ = Math.max(
        -vehicle.definition.length / 2,
        Math.min(localZ, vehicle.definition.length / 2),
      );
      if (Math.hypot(localX - nearestX, localZ - nearestZ) >= 0.3) continue;
      const topY =
        vehicle.position.y +
        vehicleSurfaceHeight(
          vehicle.definition,
          vehicleLocalZ(px, pz, vehicle.position.x, vehicle.position.z, vehicle.yaw),
        );
      if (topY <= footY + stepClearance && topY > supportY) supportY = topY;
    }

    const trafficSupport =
      this.world.traffic?.supportAt?.(px, pz, 0.3, footY, stepClearance) ?? null;
    if (trafficSupport && trafficSupport.y > supportY) {
      supportY = trafficSupport.y;
      this.ridingTraffic =
        footY <= trafficSupport.y + 0.14
          ? { id: trafficSupport.id, x: trafficSupport.x, z: trafficSupport.z }
          : null;
    } else {
      this.ridingTraffic = null;
    }

    this.player.setGroundHeight(supportY, false, delta);
  }

  private collectTrafficObstacles(playerPosition: THREE.Vector3): void {
    this.trafficObstacles.length = 0;
    if (this.activeVehicle) {
      this.trafficObstacles.push({
        x: playerPosition.x,
        z: playerPosition.z,
        radius: Math.max(1.1, this.activeVehicle.definition.width * 0.55),
        yaw: this.activeVehicle.yaw,
        length: this.activeVehicle.definition.length,
        width: this.activeVehicle.definition.width,
      });
    } else {
      // Si el jugador está subido a un vehículo, no debe frenar al tráfico como si estuviera en el asfalto.
      const baseY = this.groundY(playerPosition.x, playerPosition.z);
      if (this.player.position.y <= baseY + 0.55) {
        this.trafficObstacles.push({
          x: playerPosition.x,
          z: playerPosition.z,
          radius: 0.72,
        });
      }
    }
    const maxDistSq = 65 * 65;
    for (const vehicle of this.vehicles) {
      if (vehicle === this.activeVehicle || !vehicle.root.visible) continue;
      const dx = vehicle.position.x - playerPosition.x;
      const dz = vehicle.position.z - playerPosition.z;
      if (dx * dx + dz * dz > maxDistSq) continue;
      this.trafficObstacles.push({
        x: vehicle.position.x,
        z: vehicle.position.z,
        radius: Math.max(1.0, vehicle.definition.width * 0.52),
        yaw: vehicle.yaw,
        length: vehicle.definition.length,
        width: vehicle.definition.width,
      });
    }
  }

  private createVehicles(): void {
    const spawnedIds = new Set<string>();
    const spawnInstance = (
      id: string,
      modelId: string,
      fallback: { x: number; z: number; yaw: number },
      driftHome: boolean,
      fromTraffic: boolean,
    ): void => {
      const definition = findVehicleDefinition(modelId);
      if (!definition) return;
      spawnedIds.add(id);
      const vehicle = new VehicleEntity(definition, fallback, this.character, { id, fromTraffic });
      const status = this.save.vehicleStatus[id] ?? (fromTraffic ? 'stolen' : 'parked');
      this.save.vehicleStatus[id] = status;
      if (status === 'sold') vehicle.setVisible(false);
      const record = this.save.garage.find((entry) => entry.vehicleId === id);
      if (record) vehicle.condition = record.condition;
      const details = this.save.vehicleDetails?.[id];
      if (details) {
        vehicle.fuel = Math.min(vehicle.fuelCapacity, Math.max(0, details.fuel));
        vehicle.setPaint(details.paint);
        vehicle.tuned = details.tuned;
      }
      const storedPosition = driftHome ? undefined : this.save.vehiclePositions?.[id];
      const initialPosition = storedPosition ?? fallback;
      if (status !== 'sold') {
        vehicle.position.set(
          initialPosition.x,
          this.groundY(initialPosition.x, initialPosition.z),
          initialPosition.z,
        );
        vehicle.setYaw(initialPosition.yaw);
      }
      if (this.save.activeVehicleId === id && status === 'stolen') {
        vehicle.position.set(
          this.save.player.x,
          this.groundY(this.save.player.x, this.save.player.z),
          this.save.player.z,
        );
        vehicle.setYaw(this.save.player.yaw);
        this.activeVehicle = vehicle;
        this.cameraYaw = vehicle.yaw;
        vehicle.setDriverActive(true);
        // Partida guardada con el coche robado: el jugador viaja dentro, no solo oculto.
        this.player.setSeated(true);
        this.player.setVisible(false);
      }
      this.world.add(vehicle.root);
      this.vehicles.push(vehicle);
    };

    for (const placement of PARKED_VEHICLE_LAYOUT) {
      spawnInstance(
        placement.id,
        placement.modelId,
        { x: placement.x, z: placement.z, yaw: placement.yaw },
        Boolean(placement.driftHome),
        false,
      );
    }

    // Restaurar los coches robados del tráfico que aún sigan en el garaje al cargar partida.
    for (const entry of this.save.garage) {
      if (spawnedIds.has(entry.vehicleId)) continue;
      if (this.save.vehicleStatus[entry.vehicleId] !== 'stolen') continue;
      const stored = this.save.vehiclePositions?.[entry.vehicleId] ?? this.save.player;
      spawnInstance(entry.vehicleId, entry.vehicleId, stored, false, true);
    }
  }

  private parkedVehicleCollision(
    x: number,
    z: number,
    radius: number,
    exclude: VehicleEntity | null,
    footY = -Infinity,
  ): boolean {
    const stepClearance = 0.26;
    return this.vehicles.some((vehicle) => {
      if (vehicle === exclude || !vehicle.root.visible) return false;
      const dx = x - vehicle.position.x;
      const dz = z - vehicle.position.z;
      const cos = Math.cos(vehicle.yaw);
      const sin = Math.sin(vehicle.yaw);
      const localX = cos * dx - sin * dz;
      const localZ = sin * dx + cos * dz;
      const nearestX = Math.max(
        -vehicle.definition.width / 2,
        Math.min(localX, vehicle.definition.width / 2),
      );
      const nearestZ = Math.max(
        -vehicle.definition.length / 2,
        Math.min(localZ, vehicle.definition.length / 2),
      );
      if (Math.hypot(localX - nearestX, localZ - nearestZ) >= radius) return false;
      if (footY > -Infinity) {
        const topY =
          vehicle.position.y +
          vehicleSurfaceHeight(
            vehicle.definition,
            vehicleLocalZ(x, z, vehicle.position.x, vehicle.position.z, vehicle.yaw),
          );
        if (topY <= footY + stepClearance) return false;
      }
      return true;
    });
  }

  /** Comprobación OBB exacta (SAT 2D) contra los vehículos aparcados visibles. */
  private parkedVehicleObbCollision(
    x: number,
    z: number,
    yaw: number,
    length: number,
    width: number,
    exclude: VehicleEntity | null,
  ): boolean {
    const { fx, fz } = vehicleForward(yaw);
    return this.vehicles.some((vehicle) => {
      if (vehicle === exclude || !vehicle.root.visible) return false;
      const reach = (length + vehicle.definition.length) * 0.6 + 1.0;
      if ((vehicle.position.x - x) ** 2 + (vehicle.position.z - z) ** 2 > reach * reach) {
        return false;
      }
      const { fx: vfx, fz: vfz } = vehicleForward(vehicle.yaw);
      return (
        obbGap(
          x,
          z,
          fx,
          fz,
          length,
          width,
          vehicle.position.x,
          vehicle.position.z,
          vfx,
          vfz,
          vehicle.definition.length,
          vehicle.definition.width,
        ) < 0
      );
    });
  }

  private nearestParkedVehicle(
    position: THREE.Vector3,
  ): { vehicle: VehicleEntity; distance: number } | null {
    let nearest: { vehicle: VehicleEntity; distance: number } | null = null;
    for (const vehicle of this.vehicles) {
      if (this.save.vehicleStatus[vehicle.id] !== 'parked' || !vehicle.root.visible) continue;
      const distance = Math.hypot(vehicle.position.x - position.x, vehicle.position.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { vehicle, distance };
    }
    return nearest;
  }

  private nearestUsableVehicle(
    position: THREE.Vector3,
    statusFilter?: 'parked' | 'stolen',
  ): { vehicle: VehicleEntity; distance: number; status: 'parked' | 'stolen' } | null {
    let nearest: { vehicle: VehicleEntity; distance: number; status: 'parked' | 'stolen' } | null =
      null;
    for (const vehicle of this.vehicles) {
      const status = this.save.vehicleStatus[vehicle.id];
      if (status !== 'parked' && status !== 'stolen') continue;
      if (statusFilter && status !== statusFilter) continue;
      if (status === 'stolen' && !this.save.garage.some((entry) => entry.vehicleId === vehicle.id))
        continue;
      if (!vehicle.root.visible) continue;
      const distance = Math.hypot(vehicle.position.x - position.x, vehicle.position.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { vehicle, distance, status };
    }
    return nearest;
  }

  private currentPosition(): THREE.Vector3 {
    return this.activeVehicle ? this.activeVehicle.position : this.player.position;
  }

  private markerDistance(markerId: WorldMarkerDefinition['id'], position: THREE.Vector3): number {
    const marker = WORLD_MARKERS.find((candidate) => candidate.id === markerId);
    return marker
      ? Math.hypot(marker.x - position.x, marker.z - position.z)
      : Number.POSITIVE_INFINITY;
  }

  private nearMarker(
    markerId: WorldMarkerDefinition['id'],
    position: THREE.Vector3,
    range: number,
  ): boolean {
    return this.markerDistance(markerId, position) <= range;
  }

  private keyLabel(action: 'interact' | 'steal'): string {
    const code = this.input.getBindings()[action];
    if (code === 'Space') return 'SPACE';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    return code.replace(/Left|Right|Arrow/g, '');
  }

  private readonly requestPointerLock = (): void => {
    if (matchMedia('(pointer: coarse)').matches) return;
    // Si el usuario ha arrastrado para girar, no se captura el puntero al soltar.
    if (this.dragDistance > 6) return;
    if (document.pointerLockElement !== this.renderer.domElement) {
      void this.renderer.domElement.requestPointerLock();
    }
  };

  private readonly onPointerLockChange = (): void => {
    const pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.renderer.domElement.classList.toggle('is-pointer-locked', pointerLocked);
  };

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.hud.showGenericDialog(this.i18n.t('errors.title'), this.i18n.t('errors.webgl'));
  };

  private resize(): void {
    if (this.resizing || this.disposed) return;
    this.resizing = true;
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();
    this.applyRenderScale();
    this.resizing = false;
  }

  private maxPixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.15 : 2);
  }

  private applyRenderScale(): void {
    const baseDpr = this.maxPixelRatio();
    const scale = this.runtimeResolutionScale || this.settings.resolutionScale;
    const ratio = Math.max(0.5, baseDpr * scale);
    resizeRenderer(
      this.renderer,
      this.camera,
      window.innerWidth,
      window.innerHeight,
      ratio,
      this.settings.drawDistance + 90,
    );
    this.post?.resize(window.innerWidth, window.innerHeight, ratio);
  }

  private adjustDynamicResolution(): void {
    // En móvil se defiende un suelo holgado de 34 FPS para mantenerse siempre por encima de 30 FPS
    // sin degradar nitidez cuando el dispositivo ya va fluido.
    const target = this.settings.fpsTarget;
    const floorGoal = this.isMobile ? (target <= 30 ? Math.max(24, target - 2) : 34) : target - 4;
    const riseGoal = this.isMobile ? (target <= 30 ? target - 1 : 44) : target + 7;
    const baseDpr = this.maxPixelRatio();
    const ceiling = Math.max(0.5, baseDpr * this.settings.resolutionScale);
    const current = this.renderer.getPixelRatio();
    let next = current;
    if (this.fps > 0 && this.fps < floorGoal) next = Math.max(0.5, current - 0.08);
    else if (this.fps > riseGoal) next = Math.min(ceiling, current + 0.04);
    if (Math.abs(next - current) < 0.01) return;
    this.runtimeResolutionScale = next / baseDpr;
    this.renderer.setPixelRatio(next);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.post?.resize(window.innerWidth, window.innerHeight, next);
  }
}

export function mountGameScene(
  sceneRoot: HTMLElement,
  overlayRoot: HTMLElement,
  i18n: I18n,
  save: GameSave,
  settings: GraphicsSettings,
  bindings: KeyBindings,
  callbacks: GameSceneCallbacks,
): GameScene {
  return new GameScene(sceneRoot, overlayRoot, i18n, save, settings, bindings, callbacks);
}
