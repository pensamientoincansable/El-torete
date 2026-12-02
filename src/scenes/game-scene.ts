import * as THREE from 'three';
import type { I18n } from '../core/i18n';
import { InputManager } from '../core/input';
import {
  configureRenderer,
  createEnvironment,
  createRenderer,
  resizeRenderer,
} from '../core/engine';
import type { CameraMode, GameSave, GraphicsSettings, KeyBindings } from '../core/types';
import { saveManager } from '../core/save';
import { CHAPTERS, WORLD_MARKERS, type WorldMarkerDefinition } from '../data/missions';
import { MARKET_ITEMS } from '../data/items';
import { VEHICLES, vehicleValue } from '../data/vehicles';
import { PlayerEntity } from '../entities/player';
import { VehicleEntity } from '../entities/vehicle';
import { EconomySystem } from '../systems/economy';
import { MissionSystem, type MissionTransition } from '../systems/mission-system';
import { PoliceSystem } from '../systems/police-system';
import { ReputationSystem } from '../systems/reputation';
import { GameHud, type HudFrame } from '../ui/hud';
import { World } from './world';

export interface GameSceneCallbacks {
  onSettings: (save: GameSave) => void;
  onMenu: (save: GameSave) => void;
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
  private readonly camera: THREE.PerspectiveCamera;
  private readonly input: InputManager;
  private readonly hud: GameHud;
  private readonly player: PlayerEntity;
  private readonly vehicles: VehicleEntity[] = [];
  private readonly reputation = new ReputationSystem();
  private readonly economy = new EconomySystem(this.reputation);
  private readonly missions = new MissionSystem(this.reputation);
  private readonly police = new PoliceSystem(this.reputation);
  private settings: GraphicsSettings;
  private save: GameSave;
  private activeVehicle: VehicleEntity | null = null;
  private selectedVehicle: VehicleEntity | null = null;
  private hotwireAttempts = 1;
  private hotwireInZone = false;
  private elapsed = 0;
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
  private disposed = false;
  private cameraYaw = 0;
  private cameraPitch = 0;
  private cameraMode: CameraMode = readCameraMode();
  private controlledMotion = 0;
  private lastManualCameraAt = -10;
  private lookPointer: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private readonly cameraTarget = new THREE.Vector3();
  private readonly cameraDesired = new THREE.Vector3();
  private readonly firstPersonEye = new THREE.Vector3();
  private readonly maxFrameDelta = 0.06;
  private runtimeResolutionScale = 0;
  private dynamicCheckElapsed = 0;
  private saving = false;

  private readonly onResize = (): void => {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.resize(), 120);
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      this.cameraYaw -= event.movementX * 0.0024;
      if (this.cameraMode === 'first') {
        this.cameraPitch = THREE.MathUtils.clamp(
          this.cameraPitch - event.movementY * 0.0021,
          -0.82,
          0.82,
        );
      }
      this.lastManualCameraAt = this.elapsed;
    }
  };

  private readonly onTouchLookStart = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || this.lookPointer !== null) return;
    if (this.hud.activeModal !== 'none') return;
    this.lookPointer = event.pointerId;
    this.lookLastX = event.clientX;
    this.lookLastY = event.clientY;
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };

  private readonly onTouchLookMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointer) return;
    const delta = event.clientX - this.lookLastX;
    const deltaY = event.clientY - this.lookLastY;
    this.lookLastX = event.clientX;
    this.lookLastY = event.clientY;
    this.cameraYaw -= delta * 0.0055;
    if (this.cameraMode === 'first') {
      this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch - deltaY * 0.004, -0.82, 0.82);
    }
    this.lastManualCameraAt = this.elapsed;
    event.preventDefault();
  };

  private readonly onTouchLookEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointer) return;
    this.lookPointer = null;
  };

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

    this.world = new World(settings);
    this.world.scene.environment = this.environmentTarget.texture;
    this.camera = new THREE.PerspectiveCamera(
      59,
      window.innerWidth / window.innerHeight,
      0.1,
      settings.drawDistance + 90,
    );
    this.player = new PlayerEntity(save.player);
    this.world.add(this.player.rig.root);
    this.createVehicles();
    this.hud = new GameHud(this.overlayRoot, i18n, this.input, {
      onPause: () => this.pauseGame(),
      onToggleCamera: () => this.toggleCameraMode(),
      onHotwireAttempt: () => this.tryHotwire(),
      onHotwireCancel: () => this.cancelHotwire(),
      onBuy: (itemId) => this.buyItem(itemId),
      onResume: () => this.resumeGame(),
      onSave: () => void this.saveManually(),
      onSettings: () => this.openSettings(),
      onMainMenu: () => this.returnToMenu(),
    });
    this.hud.setEffect(settings.postEffect);
    this.hud.setCameraMode(this.cameraMode);
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    this.applyRenderScale();
    this.updateCamera(0, true);

    this.renderer.domElement.addEventListener('click', this.requestPointerLock);
    this.renderer.domElement.addEventListener('pointerdown', this.onTouchLookStart);
    this.renderer.domElement.addEventListener('pointermove', this.onTouchLookMove);
    this.renderer.domElement.addEventListener('pointerup', this.onTouchLookEnd);
    this.renderer.domElement.addEventListener('pointercancel', this.onTouchLookEnd);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('keydown', this.onCameraKeyDown);

    this.lastFrameTime = performance.now();
    this.lastRenderTime = this.lastFrameTime;
    this.animationFrame = requestAnimationFrame(this.frame);
    this.introTimer = window.setTimeout(() => {
      if (!this.save.finished && this.hud.activeModal === 'none') this.showCurrentChapterIntro();
    }, 500);
    if (this.save.finished) this.hud.showFinish();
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
    this.applyRenderScale();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.animationFrame);
    window.clearTimeout(this.resizeTimer);
    window.clearTimeout(this.introTimer);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    window.removeEventListener('keydown', this.onCameraKeyDown);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('click', this.requestPointerLock);
    this.renderer.domElement.removeEventListener('pointerdown', this.onTouchLookStart);
    this.renderer.domElement.removeEventListener('pointermove', this.onTouchLookMove);
    this.renderer.domElement.removeEventListener('pointerup', this.onTouchLookEnd);
    this.renderer.domElement.removeEventListener('pointercancel', this.onTouchLookEnd);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.hud.dispose();
    this.input.dispose();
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
    const frameLimit = 1000 / this.settings.fpsTarget;
    if (now - this.lastRenderTime < frameLimit - 1) return;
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
      if (this.input.consume('jump')) this.tryHotwire();
      this.input.clear();
      const needle = (Math.sin(this.elapsed * 3.25) + 1) * 0.5;
      this.hotwireInZone = this.hud.updateHotwireNeedle(needle);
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
    if (this.settings.dynamicResolution && this.dynamicCheckElapsed >= 2.4) {
      this.adjustDynamicResolution();
      this.dynamicCheckElapsed = 0;
    }
    if (this.autoSaveElapsed >= 20 && this.hud.activeModal !== 'pause') {
      this.autoSaveElapsed = 0;
      void this.persistQuick().then(() => this.hud.showToast(this.i18n.t('toast.autosave'), 1700));
    }

    this.updateHud();
    this.renderer.render(this.world.scene, this.camera);
  };

  private updateGameplay(delta: number): void {
    const movement = this.input.movement();
    if (this.input.consume('interact')) this.interact();
    if (this.input.consume('steal')) this.beginHotwire();
    if (this.input.consume('attack')) this.attack();
    if (this.input.consume('useItem')) this.useItem();
    if (this.input.consume('jump') && !this.activeVehicle) this.player.jump();

    if (this.activeVehicle) {
      const pedals = this.input.driving();
      const stickThrottle = shapeAxis(-movement.z, 0.1, 1.05);
      const throttle = THREE.MathUtils.clamp(stickThrottle + pedals.throttle - pedals.brake, -1, 1);
      const steering = shapeAxis(movement.x, 0.065, 1.28);
      const result = this.activeVehicle.drive(
        delta,
        throttle,
        steering,
        this.input.isDown('jump'),
        (x, z) => {
          const radius = Math.max(1, (this.activeVehicle?.definition.width ?? 2) * 0.55);
          return (
            this.world.canMoveTo(x, z, radius) && !this.world.vehicleCollision(x, z, radius * 0.64)
          );
        },
      );
      this.activeVehicle.animateDriver(delta, this.activeVehicle.steeringAmount);
      this.controlledMotion = Math.min(
        1,
        Math.abs(this.activeVehicle.speed) / this.activeVehicle.definition.maxSpeed,
      );
      if (result.collided && this.activeVehicle.takeDamage(this.elapsed, 0.035)) {
        this.hud.showToast(this.i18n.t('vehicle.damage'), 1700);
        this.syncGarageCondition();
      }
      this.save.player = {
        x: this.activeVehicle.position.x,
        z: this.activeVehicle.position.z,
        yaw: this.activeVehicle.yaw,
      };
    } else {
      this.player.move(delta, movement, this.cameraYaw, this.input.isDown('run'), (x, z) =>
        this.world.canMoveTo(x, z, 0.48),
      );
      this.controlledMotion = Math.min(1, Math.hypot(movement.x, movement.z));
    }

    const playerPosition = this.currentPosition();
    this.world.update(delta, playerPosition, this.save.heat);
    const heatDropped = this.police.update(this.save, playerPosition, delta, this.world.isNight);
    if (heatDropped) this.hud.showToast(this.i18n.t('toast.heatGone'));
    if (this.activeVehicle) this.syncGarageCondition();
    this.save.playTimeSeconds += delta;
    this.updateCamera(delta);
  }

  private updateCamera(delta: number, snap = false): void {
    const target = this.currentPosition();
    const driving = Boolean(this.activeVehicle);
    const actorYaw = this.activeVehicle ? this.activeVehicle.yaw : this.player.rig.root.rotation.y;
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
      const distance = driving ? 8.4 + this.controlledMotion * 2.1 : 6.2;
      const height = driving ? 4.4 + this.controlledMotion * 0.55 : 3.25;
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
      this.firstPersonEye.y += 1.62 + bob;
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
    this.cameraYaw = this.activeVehicle ? this.activeVehicle.yaw : this.player.rig.root.rotation.y;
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
      stolen: this.save.vehicleStatus[vehicle.definition.id] === 'stolen',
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
      speed: this.activeVehicle?.speed ?? 0,
      heading: this.activeVehicle?.yaw ?? this.player.rig.root.rotation.y,
      nearestAction: action,
      vehicles,
      police: this.world.policePositions(),
      fps: this.fps,
      drawCalls: this.renderer.info.render.calls,
      debug: this.settings.debug,
    };
    this.hud.setDriving(Boolean(this.activeVehicle));
    this.hud.update(frame);
    if (this.activeVehicle) {
      const nearScrapyard = this.nearMarker('scrapyard', position, 7);
      this.hud.updateInteractLabel(nearScrapyard ? 'game.mobileInteract' : 'game.mobileExit');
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

    const nearVehicle = this.nearestUsableVehicle(position);
    if (nearVehicle && nearVehicle.distance < 4.3) {
      const isStolen = nearVehicle.status === 'stolen';
      return {
        labelKey: isStolen ? 'game.enterCar' : 'game.steal',
        key: this.keyLabel(isStolen ? 'interact' : 'steal'),
        name: this.i18n.t(nearVehicle.vehicle.definition.nameKey),
        action: isStolen ? 'interact' : 'steal',
      };
    }

    const nearest = this.world.nearestMarker(position);
    if (!nearest || nearest.distance > nearest.marker.radius + 2) return null;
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
      if (this.nearMarker('scrapyard', position, 7)) {
        if (Math.abs(this.activeVehicle.speed) > 2.3) {
          this.hud.showToast(this.i18n.t('vehicle.policeNearby'));
          return;
        }
        this.sellVehicle();
        return;
      }
      this.exitVehicle();
      return;
    }

    const nearbyVehicle = this.nearestUsableVehicle(position);
    if (nearbyVehicle?.status === 'stolen' && nearbyVehicle.distance < 4.3) {
      this.enterStolenVehicle(nearbyVehicle.vehicle);
      return;
    }
    const nearest = this.world.nearestMarker(position);
    if (!nearest || nearest.distance > nearest.marker.radius + 2) return;
    this.interactWithMarker(nearest.marker);
  }

  private interactWithMarker(marker: WorldMarkerDefinition): void {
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
    const nearest = this.nearestParkedVehicle(this.player.position);
    if (!nearest || nearest.distance > 4.3) return;
    this.selectedVehicle = nearest.vehicle;
    this.hotwireAttempts = 1;
    this.hotwireInZone = false;
    this.hud.openHotwire(this.hotwireAttempts);
  }

  private tryHotwire(): void {
    if (!this.selectedVehicle || this.hud.activeModal !== 'hotwire') return;
    if (this.hotwireInZone) {
      this.stealSelectedVehicle();
      return;
    }
    if (this.hotwireAttempts >= 3) {
      this.cancelHotwire();
      this.hud.showToast(this.i18n.t('hotwire.fail'));
      return;
    }
    this.hotwireAttempts += 1;
    this.hud.updateHotwireAttempt(this.hotwireAttempts);
    this.hud.showToast(this.i18n.t('hotwire.fail'), 1200);
  }

  private cancelHotwire(): void {
    this.selectedVehicle = null;
    this.hud.closeModal();
  }

  private stealSelectedVehicle(): void {
    const vehicle = this.selectedVehicle;
    if (!vehicle) return;
    const vehicleId = vehicle.definition.id;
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
    this.selectedVehicle = null;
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

    const x = vehicle.position.x;
    const z = vehicle.position.z;
    vehicle.setDriverActive(false);
    vehicle.setVisible(false);
    this.activeVehicle = null;
    this.player.setVisible(true);
    this.player.position.set(x - 2.1, 0, z);
    this.player.face(Math.PI / 2);
    this.cameraYaw = this.player.rig.root.rotation.y;
    this.save.player = this.player.serialize();
    this.hud.showToast(this.i18n.t('vehicle.sold', { amount: result.amount }), 3600);
    const transition = this.missions.onVehicleSold(this.save);
    if (transition) this.applyTransition(transition);
    void this.persistQuick();
  }

  private exitVehicle(): void {
    if (!this.activeVehicle) return;
    const vehicle = this.activeVehicle;
    const side = vehicle.definition.width * 0.75 + 0.55;
    const x = vehicle.position.x + Math.cos(vehicle.yaw) * side;
    const z = vehicle.position.z - Math.sin(vehicle.yaw) * side;
    if (!this.world.canMoveTo(x, z, 0.5)) {
      this.hud.showToast(this.i18n.t('npc.tooFar'));
      return;
    }
    vehicle.setDriverActive(false);
    this.activeVehicle = null;
    this.cameraYaw = vehicle.yaw;
    this.lastManualCameraAt = -10;
    this.save.activeVehicleId = null;
    this.player.setVisible(true);
    this.player.position.set(x, 0, z);
    this.player.face(vehicle.yaw);
    vehicle.speed = 0;
    this.save.player = this.player.serialize();
    void this.persistQuick();
  }

  private enterStolenVehicle(vehicle: VehicleEntity): void {
    if (this.save.vehicleStatus[vehicle.definition.id] !== 'stolen') return;
    if (!this.save.garage.some((entry) => entry.vehicleId === vehicle.definition.id)) return;
    this.activeVehicle = vehicle;
    this.cameraYaw = vehicle.yaw;
    this.lastManualCameraAt = -10;
    vehicle.setDriverActive(true);
    this.save.activeVehicleId = vehicle.definition.id;
    this.player.setVisible(false);
    vehicle.speed = 0;
    void this.persistQuick();
  }

  private attack(): void {
    if (this.activeVehicle) return;
    this.player.punch();
    if (this.world.scarePedestrians(this.player.position.x, this.player.position.z)) {
      this.reputation.add(this.save, 'barrioReputation', -1);
      this.police.reportCrime(this.save, this.player.position);
      this.world.crimeReported(this.player.position);
      this.hud.showToast(this.i18n.t('toast.attack'));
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
      this.hud.showToast(this.i18n.t('shop.notEnough'));
    }
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    this.hud.refreshMarket(this.save);
  }

  private applyTransition(transition: MissionTransition): void {
    if (transition.status !== 'advance') return;
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    const next = CHAPTERS[transition.nextChapter - 1];
    if (!next) return;
    this.hud.showChapterDialogue(
      next.number,
      this.i18n.t(next.titleKey),
      this.i18n.t(next.dialogueKey),
    );
  }

  private showCurrentChapterIntro(): void {
    const current = CHAPTERS[this.save.chapter - 1];
    if (!current) return;
    this.hud.showIntroDialogue(
      current.number,
      this.i18n.t(current.titleKey),
      this.i18n.t(current.dialogueKey),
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
        this.resumeGame();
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
    this.hud.showPause();
  }

  private resumeGame(): void {
    this.hud.closeModal();
    this.input.clear();
    this.lastFrameTime = performance.now();
  }

  private async saveManually(): Promise<void> {
    this.captureSave();
    if (this.saving) return;
    this.saving = true;
    try {
      await saveManager.saveSlot(this.save, this.save.slot);
      this.hud.showToast(this.i18n.t('game.saved'));
    } catch {
      this.hud.showToast(this.i18n.t('errors.body'));
    } finally {
      this.saving = false;
    }
  }

  private async persistQuick(): Promise<void> {
    if (this.saving || this.disposed) return;
    this.saving = true;
    try {
      this.captureSave();
      await saveManager.saveSlot(this.save, this.save.slot);
    } catch {
      // El guardado local puede fallar si el navegador ha agotado el almacenamiento.
    } finally {
      this.saving = false;
    }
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
    if (this.activeVehicle) {
      this.save.player = {
        x: this.activeVehicle.position.x,
        z: this.activeVehicle.position.z,
        yaw: this.activeVehicle.yaw,
      };
      this.save.activeVehicleId = this.activeVehicle.definition.id;
      this.save.vehicleStatus[this.activeVehicle.definition.id] = 'stolen';
      this.syncGarageCondition();
    } else {
      this.save.player = this.player.serialize();
      this.save.activeVehicleId = null;
    }
    this.save.vehiclePositions ??= {};
    for (const vehicle of this.vehicles) {
      const vehicleId = vehicle.definition.id;
      if (!(vehicleId in this.save.vehicleStatus)) this.save.vehicleStatus[vehicleId] = 'parked';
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
    const entry = this.save.garage.find(
      (item) => item.vehicleId === this.activeVehicle?.definition.id,
    );
    if (entry) entry.condition = this.activeVehicle.condition;
  }

  private createVehicles(): void {
    for (const definition of VEHICLES) {
      const vehicle = new VehicleEntity(definition);
      const status = this.save.vehicleStatus[definition.id] ?? 'parked';
      this.save.vehicleStatus[definition.id] = status;
      if (status === 'sold') vehicle.setVisible(false);
      const record = this.save.garage.find((entry) => entry.vehicleId === definition.id);
      if (record) vehicle.condition = record.condition;
      const storedPosition = this.save.vehiclePositions?.[definition.id];
      if (storedPosition && status !== 'sold') {
        vehicle.position.set(storedPosition.x, 0, storedPosition.z);
        vehicle.setYaw(storedPosition.yaw);
      }
      if (this.save.activeVehicleId === definition.id && status === 'stolen') {
        vehicle.position.set(this.save.player.x, 0, this.save.player.z);
        vehicle.setYaw(this.save.player.yaw);
        this.activeVehicle = vehicle;
        this.cameraYaw = vehicle.yaw;
        vehicle.setDriverActive(true);
        this.player.setVisible(false);
      }
      this.world.add(vehicle.root);
      this.vehicles.push(vehicle);
    }
  }

  private nearestParkedVehicle(
    position: THREE.Vector3,
  ): { vehicle: VehicleEntity; distance: number } | null {
    let nearest: { vehicle: VehicleEntity; distance: number } | null = null;
    for (const vehicle of this.vehicles) {
      if (this.save.vehicleStatus[vehicle.definition.id] !== 'parked' || !vehicle.root.visible)
        continue;
      const distance = Math.hypot(vehicle.position.x - position.x, vehicle.position.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { vehicle, distance };
    }
    return nearest;
  }

  private nearestUsableVehicle(
    position: THREE.Vector3,
  ): { vehicle: VehicleEntity; distance: number; status: 'parked' | 'stolen' } | null {
    let nearest: { vehicle: VehicleEntity; distance: number; status: 'parked' | 'stolen' } | null =
      null;
    for (const vehicle of this.vehicles) {
      const status = this.save.vehicleStatus[vehicle.definition.id];
      if (status !== 'parked' && status !== 'stolen') continue;
      if (
        status === 'stolen' &&
        !this.save.garage.some((entry) => entry.vehicleId === vehicle.definition.id)
      )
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

  private applyRenderScale(): void {
    const dpr = window.devicePixelRatio || 1;
    const coarse = matchMedia('(pointer: coarse)').matches;
    const maxDpr = coarse ? 1.4 : 2;
    const scale = this.runtimeResolutionScale || this.settings.resolutionScale;
    resizeRenderer(
      this.renderer,
      this.camera,
      window.innerWidth,
      window.innerHeight,
      Math.min(dpr, maxDpr) * scale,
      this.settings.drawDistance + 90,
    );
  }

  private adjustDynamicResolution(): void {
    const goal = this.settings.fpsTarget;
    const current = this.renderer.getPixelRatio();
    let next = current;
    if (this.fps < goal - 4) next = Math.max(0.55, current - 0.05);
    else if (this.fps > goal + 7) {
      const ceiling = Math.min(
        window.devicePixelRatio || 1,
        matchMedia('(pointer: coarse)').matches ? 1.4 : 2,
      );
      next = Math.min(ceiling, current + 0.035);
    }
    if (Math.abs(next - current) < 0.01) return;
    this.runtimeResolutionScale =
      next /
      Math.min(window.devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.4 : 2);
    this.renderer.setPixelRatio(next);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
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
