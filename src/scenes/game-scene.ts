import * as THREE from 'three';
import type { I18n } from '../core/i18n';
import { InputManager } from '../core/input';
import { configureRenderer, createRenderer, resizeRenderer } from '../core/engine';
import type { GameSave, GraphicsSettings, KeyBindings } from '../core/types';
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

export class GameScene {
  private readonly sceneRoot: HTMLElement;
  private readonly overlayRoot: HTMLElement;
  private readonly i18n: I18n;
  private readonly callbacks: GameSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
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
  private readonly cameraTarget = new THREE.Vector3();
  private readonly cameraDesired = new THREE.Vector3();
  private readonly cameraDirection = new THREE.Vector3();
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
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden && this.hud.activeModal === 'none') this.pauseGame();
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
    this.save.vehicleStatus ??= {};
    this.save.vehiclePositions ??= {};
    this.save.garage ??= [];
    this.save.inventory ??= { bread: 0, soda: 0, sausage: 0, milk: 0 };
    this.input = new InputManager(bindings);
    this.sceneRoot.innerHTML = '';
    this.overlayRoot.innerHTML = '';
    this.sceneRoot.classList.add('game-scene-root');

    this.renderer = createRenderer(settings);
    this.renderer.domElement.className = 'game-canvas';
    this.renderer.domElement.setAttribute('aria-label', i18n.t('game.location'));
    this.sceneRoot.append(this.renderer.domElement);

    this.world = new World(settings);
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
      onHotwireAttempt: () => this.tryHotwire(),
      onHotwireCancel: () => this.cancelHotwire(),
      onBuy: (itemId) => this.buyItem(itemId),
      onResume: () => this.resumeGame(),
      onSave: () => void this.saveManually(),
      onSettings: () => this.openSettings(),
      onMainMenu: () => this.returnToMenu(),
    });
    this.hud.setEffect(settings.postEffect);
    this.world.setActiveMarker(this.missions.activeMarker(this.save));
    this.applyRenderScale();
    this.updateCamera(0, true);

    this.renderer.domElement.addEventListener('click', this.requestPointerLock);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);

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
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('click', this.requestPointerLock);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.hud.dispose();
    this.input.dispose();
    this.world.dispose();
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
      const throttle = -movement.z;
      const result = this.activeVehicle.drive(
        delta,
        throttle,
        movement.x,
        this.input.isDown('jump'),
        (x, z) =>
          this.world.canMoveTo(
            x,
            z,
            Math.max(1, (this.activeVehicle?.definition.width ?? 2) * 0.55),
          ),
      );
      this.activeVehicle.animateDriver(delta, movement.x);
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
    this.cameraDirection.set(Math.sin(this.cameraYaw), 0, Math.cos(this.cameraYaw));
    const distance = this.activeVehicle ? 9.2 : 7.4;
    const height = this.activeVehicle ? 4.25 : 4.1;
    this.cameraTarget.set(target.x, this.activeVehicle ? 1.18 : 1.35, target.z);
    this.cameraDesired.set(
      target.x + this.cameraDirection.x * distance,
      target.y + height,
      target.z + this.cameraDirection.z * distance,
    );
    if (snap) this.camera.position.copy(this.cameraDesired);
    else this.camera.position.lerp(this.cameraDesired, 1 - Math.exp(-delta * 5.5));
    this.camera.lookAt(this.cameraTarget);
    this.camera.far = this.settings.drawDistance + 90;
    this.camera.updateProjectionMatrix();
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
    const frame: HudFrame = {
      save: this.save,
      position,
      objectiveTitle: this.i18n.t(mission.titleKey),
      objective: this.i18n.t(mission.objectiveKey),
      activeMarker: this.missions.activeMarker(this.save),
      time: this.world.timeLabel,
      weather: this.world.weather,
      isNight: this.world.isNight,
      vehicleName: vehicleDefinition ? this.i18n.t(vehicleDefinition.nameKey) : null,
      vehicleValue: value,
      vehicleCondition: this.activeVehicle?.condition ?? null,
      speed: this.activeVehicle?.speed ?? 0,
      nearestAction: action,
      vehicles,
      police: this.world.policePositions(),
      fps: this.fps,
      drawCalls: this.renderer.info.render.calls,
      debug: this.settings.debug,
    };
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
