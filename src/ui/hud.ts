import type * as THREE from 'three';
import type { I18n } from '../core/i18n';
import { displayKey, type InputManager } from '../core/input';
import { isMobileDevice } from '../core/quality';
import type {
  CameraMode,
  GameSave,
  InputAction,
  Locale,
  PlayableCharacter,
  PostEffect,
} from '../core/types';
import { PLAYABLE_CHARACTERS } from '../core/types';
import { characterSlotRange, normalizeCharacter, SLOTS_PER_CHARACTER } from '../core/save';
import { WORLD_MARKERS } from '../data/missions';
import { MADRID_JUNCTIONS, MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { DriftTrack } from '../scenes/drift-track';
import { PARKING_LOTS } from '../scenes/parking-lots';
import { LOTS, LOT_HALF } from '../scenes/city-plan';
import { PARK_PLAZAS, TOWN_HALL_FOUNTAIN, TOWN_HALL_PLAZA } from '../scenes/park-layout';
import { MARKET_ITEMS } from '../data/items';
import { VEHICLES } from '../data/vehicles';
import { escapeHtml, simpleDialogMarkup } from './dialogs';
import { applyRetroEffect } from './retro-theme';

export interface HudFrame {
  save: GameSave;
  position: THREE.Vector3;
  objectiveTitle: string;
  objective: string;
  activeMarker: string;
  time: string;
  lives?: number;
  weather: 'clear' | 'rain' | 'night';
  isNight: boolean;
  vehicleName: string | null;
  vehicleValue: number | null;
  vehicleCondition: number | null;
  fuel: number | null;
  fuelCapacity: number | null;
  speed: number;
  heading: number;
  objectiveDistance: number;
  nearestAction: {
    labelKey: string;
    key: string;
    name?: string;
    action: 'interact' | 'steal';
  } | null;
  vehicles: Array<{ x: number; z: number; active: boolean; stolen: boolean }>;
  police: Array<{ x: number; z: number }>;
  fps: number;
  drawCalls: number;
  debug: boolean;
}

export interface GameHudCallbacks {
  onPause: () => void;
  onToggleCamera: () => void;
  onHotwireAttempt: () => void;
  onHotwireCancel: () => void;
  onBuy: (itemId: string) => void;
  onResume: () => void;
  onSave: () => void;
  onLoad: () => void;
  onSlots: () => void;
  onSettings: () => void;
  onMainMenu: () => void;
}

export interface PauseSlotsOptions {
  saves: Array<GameSave | null>;
  activeCharacter: PlayableCharacter;
  activeSlot: number;
  initialTab?: PlayableCharacter;
  onBack: () => void;
  onSaveSlot: (slot: number) => void;
  onLoadSave: (save: GameSave) => void;
  onOpenArchive: () => void;
}

/** Anchura de la franja verde del minijuego de puenteo (fracción 0..1 de la barra). */
export const HOTWIRE_ZONE_WIDTH = 0.24;
/** Margen de indulgencia a cada lado de la franja verde (grosor de la aguja + salto de frame). */
export const HOTWIRE_TOLERANCE = 0.03;
/** Velocidad angular de la aguja de puenteo (rad/s). */
export const HOTWIRE_NEEDLE_SPEED = 2.0;

/** Posición normalizada `0..1` de la aguja de puenteo, arrancando suavemente en el borde izquierdo. */
export function hotwireNeedleValue(elapsedSeconds: number): number {
  return (Math.sin(Math.max(0, elapsedSeconds) * HOTWIRE_NEEDLE_SPEED - Math.PI / 2) + 1) * 0.5;
}

type ModalType = 'none' | 'dialog' | 'market' | 'hotwire' | 'pause' | 'finish';
type PauseView = 'main' | 'save' | 'load';

type StickSide = 'move' | 'look';

interface FloatingStick {
  side: StickSide;
  pointerId: number | null;
  originX: number;
  originY: number;
}

/** Deslizador logarítmico: posición 0..1000 ↔ velocidad 1..360 (tiempo real a 6 h por minuto). */
function timeScaleToSlider(scale: number): number {
  return Math.round((1000 * Math.log(Math.max(1, scale))) / Math.log(360));
}

function sliderToTimeScale(position: number): number {
  return Math.pow(360, position / 1000);
}

export class GameHud {
  readonly root: HTMLElement;
  readonly input: InputManager;
  private readonly i18n: I18n;
  private readonly callbacks: GameHudCallbacks;
  private lastFrame?: HudFrame;
  private readonly track = new DriftTrack().centerline;
  private readonly minimap: HTMLCanvasElement;
  private readonly toastElement: HTMLElement;
  private readonly isMobile = isMobileDevice();
  private readonly nodes = new Map<string, HTMLElement | null>();
  private readonly lastTexts = new Map<string, string>();
  private readonly vehicleTypeCache = new Map<string, string>();
  private readonly minimapBase = new Map<string, HTMLCanvasElement>();
  private minimapTick = 0;
  private minimapLastKey = '';
  private lastRepWidth = '';
  private lastChapterWidth = '';
  private lastCondWidth = '';
  private lastCondColor = '';
  private toastTimer: number | undefined;
  private modal: ModalType = 'none';
  private pauseView: PauseView = 'main';
  private hotwireTarget = 0.58;
  private dialogueClose: (() => void) | null = null;
  /**
   * Sticks flotantes: el izquierdo (mover/dirección) nace donde se toca la mitad
   * izquierda de la pantalla y el derecho (cámara) donde se toca la mitad derecha.
   * Solo existen mientras el dedo sigue apoyado.
   */
  private readonly sticks: Record<StickSide, FloatingStick> = {
    move: { side: 'move', pointerId: null, originX: 0, originY: 0 },
    look: { side: 'look', pointerId: null, originX: 0, originY: 0 },
  };
  private readonly onStickStart = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' || this.modal !== 'none') return;
    // Los botones del HUD gestionan sus propios toques (nunca llegan aquí porque el HUD
    // no captura punteros salvo en botones); solo el lienzo del juego es zona de stick.
    if (
      !(event.target instanceof HTMLCanvasElement) ||
      !event.target.classList.contains('game-canvas')
    )
      return;
    // La barra superior también deja pasar toques al lienzo por los huecos entre botones, y ahí
    // nacía un joystick encima de ella: se reserva su franja (con un margen para el pulgar).
    if (this.isInsideHudZone(event.clientX, event.clientY)) return;
    const side: StickSide = event.clientX < window.innerWidth / 2 ? 'move' : 'look';
    const stick = this.sticks[side];
    if (stick.pointerId !== null) return;
    stick.pointerId = event.pointerId;
    // El aro nace centrado en el dedo; si cae junto a un borde, el centro se corre hacia dentro
    // lo justo para que el anillo no se salga de la pantalla ni se monte sobre el HUD.
    const origin = this.clampStickOrigin(side, event.clientX, event.clientY);
    stick.originX = origin.x;
    stick.originY = origin.y;
    const element = this.stickElement(side);
    if (element) {
      element.style.left = `${stick.originX}px`;
      element.style.top = `${stick.originY}px`;
      element.classList.add('is-active');
    }
    const knob = this.stickKnob(side);
    if (knob) knob.style.transform = 'translate(0, 0)';
    event.preventDefault();
  };

  /**
   * Zonas del HUD que no deben crear un joystick: la barra superior y la botonera de abajo.
   * Se mide en el momento del toque para que valga en cualquier tamaño y orientación (los
   * porcentajes en CSS no sirven aquí: el recuadro depende del contenido de la barra).
   */
  private isInsideHudZone(x: number, y: number): boolean {
    const margin = 10;
    for (const selector of ['.hud-topbar', '.touch-controls']) {
      const zone = this.root.querySelector<HTMLElement>(selector);
      if (!zone) continue;
      const rect = zone.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (
        x >= rect.left - margin &&
        x <= rect.right + margin &&
        y >= rect.top - margin &&
        y <= rect.bottom + margin
      )
        return true;
    }
    return false;
  }

  /** Centro del stick acotado para que su aro quepa en la ventana sin tocar los bordes. */
  private clampStickOrigin(side: StickSide, x: number, y: number): { x: number; y: number } {
    const element = this.stickElement(side);
    const radius = (element?.offsetWidth ?? 158) / 2;
    // Sin `Math.max(radius, …)`: en pantallas muy pequeñas el radio manda y el stick queda dentro.
    return {
      x: Math.min(window.innerWidth - radius, Math.max(radius, x)),
      y: Math.min(window.innerHeight - radius, Math.max(radius, y)),
    };
  }
  private readonly onStickMove = (event: PointerEvent): void => this.updateStick(event);
  private readonly onStickEnd = (event?: PointerEvent): void => {
    for (const stick of Object.values(this.sticks)) {
      if (event && event.pointerId !== stick.pointerId) continue;
      this.releaseStick(stick);
    }
  };
  private driving = false;

  constructor(root: HTMLElement, i18n: I18n, input: InputManager, callbacks: GameHudCallbacks) {
    this.root = root;
    this.i18n = i18n;
    this.input = input;
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="game-hud" data-game-hud>
        <div class="game-hud__grain" aria-hidden="true"></div>
        <header class="hud-topbar">
          <div class="hud-brand"><span class="hud-brand__mark">BB</span><div><b>BAJO</b><small>1985 / MADRID</small></div></div>
          <div class="hud-location"><span class="hud-location__pin">⌖</span>${i18n.t('game.location')}<span class="hud-clock" data-clock>16:00</span></div>
          <div class="hud-topbar__right">
            <div class="hud-wallet"><span>${i18n.t('game.cash')}</span><b><span data-money>0</span> <small>${i18n.t('game.currency')}</small></b></div>
            <div class="hud-heat"><span>${i18n.t('game.police')}</span><b data-stars>☆☆☆☆☆</b></div>
            <button class="icon-button hud-camera" type="button" data-camera aria-pressed="false" aria-label="${i18n.t('game.cameraToggle')}" title="${i18n.t('game.cameraToggle')}"><b data-camera-label>3ª</b></button>
            <button class="icon-button hud-pause" type="button" data-pause aria-label="${i18n.t('game.pause')}">Ⅱ</button>
          </div>
        </header>
        <div class="hud-left-stack">
          <section class="mission-card">
            <div class="mission-card__top"><span class="mission-card__chapter" data-chapter>${i18n.t('game.chapter', { number: '01' })}</span><span class="mission-card__signal"><i></i>${i18n.t('game.objective')}</span><span class="mission-card__distance" data-objective-distance>0 m</span></div>
            <h2 data-objective-title></h2>
            <p data-objective></p>
            <div class="mission-card__progress"><i data-chapter-progress></i></div>
          </section>
          <div class="rep-card"><span class="rep-card__symbol">✦</span><div class="rep-card__metrics"><span><small>${i18n.t('game.barrioRep')}</small><b data-reputation>00</b></span><span><small>${i18n.t('game.contacts')}</small><b data-contact-reputation>00</b></span><span><small>${i18n.t('game.policeRep')}</small><b data-police-reputation>00</b></span></div><div class="rep-meter"><i data-reputation-bar></i></div></div>
        </div>
        <aside class="map-card">
          <div class="map-card__header"><span>${i18n.t('hud.map')} ↗</span><span data-weather>${i18n.t('game.weather.clear')}</span></div>
          <canvas data-minimap width="540" height="540" role="button" tabindex="0" aria-haspopup="dialog" aria-label="${i18n.t('game.location')}"></canvas>
          <div class="map-card__legend"><span><i class="legend-dot legend-dot--you"></i>●</span><span><i class="legend-dot legend-dot--target"></i>◆</span><span><i class="legend-dot legend-dot--car"></i>■</span></div>
        </aside>
        <div class="hud-vehicle" data-vehicle-panel hidden>
          <span class="hud-vehicle__icon">▰</span><div><small data-vehicle-type></small><b data-vehicle-name></b><span class="hud-vehicle__condition"><i data-condition-bar></i></span></div>
          <div class="hud-vehicle__speed"><b data-speed>0</b><small>${i18n.t('game.speed')}</small></div>
          <div class="hud-vehicle__value"><small>${i18n.t('game.vehicleValue')}</small><b data-vehicle-value>0</b></div>
        </div>
        <div class="interaction-prompt" data-prompt hidden>
          <span class="interaction-prompt__key" data-prompt-key>E</span>
          <span><small data-prompt-name></small><b data-prompt-label></b></span>
          <span class="interaction-prompt__arrow" aria-hidden="true">↗</span>
        </div>
        <div class="hud-bottom-hint"><span class="key-chip">ESC</span> ${i18n.t('game.pause').replace(/^[^·]+·\s*/, '')} <span class="key-chip">V</span> ${i18n.t('game.cameraShort')} <span class="key-chip">${displayKey(input.getBindings().crouch)}</span> ${i18n.t('game.mobileCrouch')} <span class="key-chip">${displayKey(input.getBindings().useItem)}</span> ${i18n.t('game.useItem')} <span class="hud-bottom-hint__weather" data-weather-detail>${i18n.t('game.day')}</span></div>
        <div class="debug-readout" data-debug hidden></div>
        <div class="touch-hint" data-touch-hint>${i18n.t('game.touchHint')}</div>
        <div class="touch-stick touch-stick--move" data-stick="move" aria-hidden="true"><div class="touch-stick__ring"></div><div class="touch-stick__knob" data-stick-knob="move"></div><span class="touch-stick__label" data-stick-label>${i18n.t('game.touchMove')}</span></div>
        <div class="touch-stick touch-stick--look" data-stick="look" aria-hidden="true"><div class="touch-stick__ring"></div><div class="touch-stick__knob" data-stick-knob="look"></div><span class="touch-stick__label">${i18n.t('game.touchLook')}</span></div>
        <div class="touch-controls" data-touch-controls>
          <div class="touch-action-stack">
            <button class="touch-action touch-action--main" type="button" data-vaction="interact"><span>◇</span><b data-mobile-interact>${i18n.t('game.mobileInteract')}</b></button>
            <button class="touch-action touch-action--hotwire" type="button" data-vaction="steal"><span>⌁</span><b>${i18n.t('game.mobileSteal')}</b></button>
            <button class="touch-action" type="button" data-vaction="attack"><span>✦</span><b>${i18n.t('game.mobileAttack')}</b></button>
            <button class="touch-action touch-action--run" type="button" data-vaction="run"><span>»</span><b>${i18n.t('game.mobileRun')}</b></button>
            <button class="touch-action" type="button" data-vaction="crouch"><span>↓</span><b>${i18n.t('game.mobileCrouch')}</b></button>
            <button class="touch-action touch-action--use" type="button" data-vaction="useItem" aria-label="${i18n.t('game.useItem')}"><span>◉</span><b>${i18n.t('game.mobileUse')}</b><small class="touch-action__count" data-soda-count>×0</small></button>
          </div>
          <div class="drive-pedals" aria-label="${i18n.t('game.touchDriveHint')}">
            <button class="drive-pedal drive-pedal--brake" type="button" data-pedal="brake"><span>▼</span><b>${i18n.t('game.mobileBrake')}</b></button>
            <button class="drive-pedal drive-pedal--throttle" type="button" data-pedal="throttle"><span>▲</span><b>${i18n.t('game.mobileThrottle')}</b></button>
          </div>
        </div>
        <div class="hud-modal-root" data-modal-root></div>
        <div class="hud-toast" data-toast role="status" aria-live="polite"></div>
      </div>`;
    this.minimap = root.querySelector<HTMLCanvasElement>('[data-minimap]')!;
    if (this.isMobile) {
      // 360×360 mantiene nitidez ~2× en el minimapa táctil y reduce 2,25× los píxeles compuestos.
      this.minimap.width = 360;
      this.minimap.height = 360;
    }
    this.toastElement = root.querySelector<HTMLElement>('[data-toast]')!;
    this.minimap.addEventListener('click', () => this.openMap());
    this.minimap.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.openMap();
      }
    });
    this.bindControls();
  }

  get isModalOpen(): boolean {
    return this.modal !== 'none';
  }

  get activeModal(): ModalType {
    return this.modal;
  }

  /** Suelta los sticks táctiles flotantes si algún diálogo o pausa se abre durante el toque. */
  releaseSticks(): void {
    if (this.sticks.move.pointerId !== null || this.sticks.look.pointerId !== null) {
      this.onStickEnd();
    }
  }

  setEffect(effect: PostEffect): void {
    const hud = this.root.querySelector<HTMLElement>('[data-game-hud]');
    if (!hud) return;
    applyRetroEffect(hud, effect);
  }

  update(frame: HudFrame): void {
    if (this.modal !== 'none') this.onStickEnd();
    this.setText('[data-money]', frame.save.money.toLocaleString(this.i18n.getLocale()));
    this.setText(
      '[data-stars]',
      `${'★'.repeat(frame.save.heat)}${'☆'.repeat(5 - frame.save.heat)}`,
    );
    this.setText('[data-soda-count]', `×${frame.save.inventory.soda}`);
    this.setText(
      '[data-reputation]',
      String(Math.round(frame.save.barrioReputation)).padStart(2, '0'),
    );
    this.setText(
      '[data-contact-reputation]',
      String(Math.round(frame.save.contactReputation)).padStart(2, '0'),
    );
    this.setText(
      '[data-police-reputation]',
      String(Math.round(frame.save.policeReputation)).padStart(2, '0'),
    );
    const livesCount = frame.lives ?? 5;
    const hearts = '♥'.repeat(Math.max(0, livesCount)) + '♡'.repeat(Math.max(0, 5 - livesCount));
    this.setText('[data-clock]', `${frame.time}  ${hearts}`);
    this.setText('[data-objective-title]', frame.objectiveTitle);
    this.setText('[data-objective]', frame.objective);
    this.setText('[data-objective-distance]', `${frame.objectiveDistance} m`);
    this.setText(
      '[data-chapter]',
      this.i18n.t('game.chapter', { number: String(frame.save.chapter).padStart(2, '0') }),
    );
    this.setText('[data-weather]', this.i18n.t(`game.weather.${frame.weather}`));
    this.setText(
      '[data-weather-detail]',
      frame.isNight ? this.i18n.t('game.night') : this.i18n.t('game.day'),
    );
    const repWidth = `${Math.max(2, frame.save.barrioReputation)}%`;
    if (repWidth !== this.lastRepWidth) {
      this.lastRepWidth = repWidth;
      const repBar = this.query('[data-reputation-bar]');
      if (repBar) repBar.style.width = repWidth;
    }
    const chapterWidth = `${((frame.save.chapter - 1) / 4) * 100}%`;
    if (chapterWidth !== this.lastChapterWidth) {
      this.lastChapterWidth = chapterWidth;
      const chapterProgress = this.query('[data-chapter-progress]');
      if (chapterProgress) chapterProgress.style.width = chapterWidth;
    }

    const vehiclePanel = this.query('[data-vehicle-panel]');
    const hideVehicle = !frame.vehicleName;
    if (vehiclePanel && vehiclePanel.hidden !== hideVehicle) vehiclePanel.hidden = hideVehicle;
    if (frame.vehicleName) {
      let typeLabel = this.vehicleTypeCache.get(frame.vehicleName);
      if (!typeLabel) {
        const definition = VEHICLES.find(
          (vehicle) => vehicle.nameKey && this.i18n.t(vehicle.nameKey) === frame.vehicleName,
        );
        typeLabel = definition ? this.i18n.t(definition.typeKey) : this.i18n.t('game.vehicleLabel');
        this.vehicleTypeCache.set(frame.vehicleName, typeLabel);
      }
      this.setText(
        '[data-vehicle-name]',
        `${frame.vehicleName} · ${this.i18n.t('service.fuelLevel', { fuel: (frame.fuel ?? 0).toFixed(1), capacity: frame.fuelCapacity ?? 0 })}`,
      );
      this.setText('[data-vehicle-type]', typeLabel);
      this.setText('[data-speed]', String(Math.round(frame.speed * 3.6)));
      this.setText(
        '[data-vehicle-value]',
        `${(frame.vehicleValue ?? 0).toLocaleString(this.i18n.getLocale())} ${this.i18n.t('game.currency')}`,
      );
      const cond = Math.max(0, frame.vehicleCondition ?? 0);
      const condWidth = `${Math.round(cond * 100)}%`;
      const condColor = cond > 0.6 ? '#4caf50' : cond > 0.3 ? '#ffeb3b' : '#f44336';
      if (condWidth !== this.lastCondWidth || condColor !== this.lastCondColor) {
        this.lastCondWidth = condWidth;
        this.lastCondColor = condColor;
        const condition = this.query('[data-condition-bar]');
        if (condition) {
          condition.style.width = condWidth;
          condition.style.backgroundColor = condColor;
        }
      }
    }

    const prompt = this.query('[data-prompt]');
    const hidePrompt = !frame.nearestAction;
    if (prompt && prompt.hidden !== hidePrompt) prompt.hidden = hidePrompt;
    if (frame.nearestAction) {
      this.setText('[data-prompt-key]', frame.nearestAction.key);
      this.setText('[data-prompt-name]', frame.nearestAction.name ?? '');
      this.setText('[data-prompt-label]', this.i18n.t(frame.nearestAction.labelKey));
    }

    const debug = this.query('[data-debug]');
    const hideDebug = !frame.debug;
    if (debug) {
      if (debug.hidden !== hideDebug) debug.hidden = hideDebug;
      if (frame.debug) {
        this.setText(
          '[data-debug]',
          `${this.i18n.t('game.debugFps')} ${frame.fps}  ·  ${this.i18n.t('game.debugDraw')} ${frame.drawCalls}  ·  ${this.i18n.t('game.debugPos')} ${frame.position.x.toFixed(1)}, ${frame.position.z.toFixed(1)}`,
        );
      }
    }
    this.lastFrame = frame;
    this.drawMinimap(frame);
  }

  updateInteractLabel(labelKey: string): void {
    this.setText('[data-mobile-interact]', this.i18n.t(labelKey));
  }

  setCameraMode(mode: CameraMode): void {
    const button = this.root.querySelector<HTMLButtonElement>('[data-camera]');
    const label = this.root.querySelector<HTMLElement>('[data-camera-label]');
    const first = mode === 'first';
    if (label) label.textContent = first ? '1ª' : '3ª';
    if (button) {
      button.setAttribute('aria-pressed', String(first));
      button.title = this.i18n.t(first ? 'game.thirdPersonAction' : 'game.firstPersonAction');
    }
  }

  setDriving(active: boolean): void {
    if (this.driving === active) return;
    this.driving = active;
    this.input.setVirtualPedals(0, 0);
    const hud = this.root.querySelector<HTMLElement>('[data-game-hud]');
    hud?.classList.toggle('is-driving', active);
    this.setText(
      '[data-touch-hint]',
      this.i18n.t(active ? 'game.touchDriveHint' : 'game.touchHint'),
    );
    this.setText('[data-stick-label]', this.i18n.t(active ? 'game.touchSteer' : 'game.touchMove'));
  }

  showToast(message: string, duration = 2600): void {
    this.toastElement.textContent = message;
    this.toastElement.classList.add('is-visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(
      () => this.toastElement.classList.remove('is-visible'),
      duration,
    );
  }

  showChapterDialogue(chapter: number, title: string, body: string): void {
    this.modal = 'dialog';
    this.dialogueClose = null;
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    modalRoot.innerHTML = `
      <section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <div class="dialog-card story-dialog">
          <div class="story-dialog__portrait" aria-hidden="true"><span>${chapter === 1 ? 'M' : 'L'}</span><i></i></div>
          <div class="story-dialog__copy"><p class="eyebrow">${this.i18n.t('game.newChapter')} · ${this.i18n.t('game.chapter', { number: String(chapter).padStart(2, '0') })}</p>
          <h2 id="dialog-title">${title}</h2><p>${body}</p>
          <button class="button button--primary" type="button" data-dialog-close>${this.i18n.t('game.close')} <span aria-hidden="true">↗</span></button></div>
          <div class="dialog-card__corner">BB—85</div>
        </div>
      </section>`;
    modalRoot
      .querySelector('[data-dialog-close]')
      ?.addEventListener('click', () => this.closeModal());
  }

  showIntroDialogue(chapter: number, title: string, body: string): void {
    this.showChapterDialogue(chapter, title, body);
  }

  openMarket(save: GameSave): void {
    this.modal = 'market';
    this.renderMarket(save);
  }

  refreshMarket(save: GameSave): void {
    if (this.modal === 'market') this.renderMarket(save);
  }

  openHotwire(attempt: number, initialNeedle = 0): void {
    this.modal = 'hotwire';
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    this.hotwireTarget = 0.36 + Math.random() * 0.3;
    modalRoot.innerHTML = `
      <section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="hotwire-title">
        <div class="dialog-card hotwire-card">
          <span class="eyebrow">BB / ${this.i18n.t('ui.ignitionStamp')}</span><h2 id="hotwire-title">${this.i18n.t('hotwire.title')}</h2>
          <p>${this.i18n.t('hotwire.instructions', { key: displayKey(this.input.getBindings().jump) })}</p>
          <div class="hotwire-meter" data-hotwire-meter data-hotwire-try><i class="hotwire-meter__green" data-target></i><i class="hotwire-meter__needle" data-needle></i></div>
          <div class="hotwire-card__meta"><span data-hotwire-attempt>${this.i18n.t('hotwire.progress', { number: attempt })}</span><span>+12V</span></div>
          <div class="hotwire-card__actions"><button class="button button--primary" type="button" data-hotwire-try>${this.i18n.t('hotwire.attempt')} <span aria-hidden="true">↗</span></button><button class="button button--ghost" type="button" data-hotwire-close>${this.i18n.t('hotwire.cancel')}</button></div>
          <button class="hotwire-mobile" type="button" data-hotwire-try>${this.i18n.t('hotwire.mobile')}</button>
          <button class="button button--ghost hotwire-mobile-cancel" type="button" data-hotwire-close>${this.i18n.t('hotwire.cancel')}</button>
        </div>
      </section>`;
    const target = modalRoot.querySelector<HTMLElement>('[data-target]');
    if (target) {
      target.style.left = `${this.hotwireTarget * 100}%`;
      target.style.width = `${HOTWIRE_ZONE_WIDTH * 100}%`;
    }
    this.updateHotwireNeedle(initialNeedle);
    // Responder en `pointerdown` evita la latencia de `click` (que espera a levantar el dedo/botón,
    // ~80-150 ms en táctil) y hacía fallar el puenteo aun tocando justo dentro de la franja verde.
    let lastPointerAttempt = -Infinity;
    const triggerAttempt = (): void => {
      this.callbacks.onHotwireAttempt();
    };
    modalRoot.querySelectorAll<HTMLElement>('[data-hotwire-try]').forEach((control) => {
      control.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        lastPointerAttempt = performance.now();
        triggerAttempt();
      });
      control.addEventListener('click', (event) => {
        // Ignora el `click` sintético que sigue inmediatamente a `pointerdown`, pero mantiene
        // activaciones por teclado (`detail === 0`) y navegadores sin eventos de puntero.
        if (event.detail !== 0 && performance.now() - lastPointerAttempt < 400) return;
        triggerAttempt();
      });
    });
    modalRoot
      .querySelectorAll('[data-hotwire-close]')
      .forEach((button) => button.addEventListener('click', this.callbacks.onHotwireCancel));
  }

  /** Indica si la aguja `value` (0..1) cae dentro de la franja verde con tolerancia de borde. */
  isHotwireNeedleInZone(value: number): boolean {
    return (
      value >= this.hotwireTarget - HOTWIRE_TOLERANCE &&
      value <= this.hotwireTarget + HOTWIRE_ZONE_WIDTH + HOTWIRE_TOLERANCE
    );
  }

  updateHotwireNeedle(value: number): boolean {
    if (this.modal !== 'hotwire') return false;
    const needle = this.root.querySelector<HTMLElement>('[data-needle]');
    const meter = this.root.querySelector<HTMLElement>('[data-hotwire-meter]');
    if (needle) needle.style.left = `${value * 100}%`;
    const inZone = this.isHotwireNeedleInZone(value);
    meter?.classList.toggle('is-ready', inZone);
    return inZone;
  }

  updateHotwireAttempt(attempt: number): void {
    const label = this.root.querySelector<HTMLElement>('[data-hotwire-attempt]');
    if (label) label.textContent = this.i18n.t('hotwire.progress', { number: attempt });
    const span = 0.78 - HOTWIRE_ZONE_WIDTH - 0.26;
    const previous = this.hotwireTarget;
    let next = 0.26 + Math.random() * span;
    if (Math.abs(next - previous) < 0.08) next = previous > 0.44 ? 0.28 : 0.52;
    this.hotwireTarget = next;
    const target = this.root.querySelector<HTMLElement>('[data-target]');
    if (target) {
      target.style.left = `${this.hotwireTarget * 100}%`;
      target.style.width = `${HOTWIRE_ZONE_WIDTH * 100}%`;
    }
  }

  get pauseSubmenu(): PauseView {
    return this.pauseView;
  }

  showPause(
    timeScale = 60,
    onTimeScale?: (scale: number) => void,
    character?: PlayableCharacter,
  ): void {
    this.modal = 'pause';
    this.pauseView = 'main';
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    const activeCharacter = character ?? normalizeCharacter(this.lastFrame?.save.character);
    const characterLabel = this.i18n.t(`character.${activeCharacter}`);
    modalRoot.innerHTML = `
      <section class="dialog-shade dialog-shade--pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <div class="pause-card"><div class="pause-card__header"><span class="eyebrow">BB / 1985</span><span class="character-badge character-badge--${activeCharacter}">${escapeHtml(characterLabel)}</span><span class="pause-card__pause">Ⅱ</span></div>
          <h2 id="pause-title">${this.i18n.t('game.pauseTitle', { name: characterLabel.toLowerCase(), Name: characterLabel })}</h2><p>${this.i18n.t('game.resumeHint')}</p>
          <label class="pause-time"><span>${this.i18n.t('game.timeSpeed')}</span><input type="range" min="0" max="1000" step="1" value="${timeScaleToSlider(timeScale)}" data-time-speed aria-label="${this.i18n.t('game.timeSpeed')}"/><output data-time-speed-label>${this.timeSpeedLabel(timeScale)}</output></label>
          <p class="pause-time__hint">${this.i18n.t('game.timeSpeedHint')}</p>
          <div class="pause-actions"><button class="button button--primary" type="button" data-resume>${this.i18n.t('game.resume')}</button><button class="button button--ghost" type="button" data-save>${this.i18n.t('game.save')}</button><button class="button button--ghost" type="button" data-load>${this.i18n.t('game.load')}</button><button class="button button--ghost" type="button" data-settings>${this.i18n.t('game.settings')}</button><button class="button button--ghost" type="button" data-menu>${this.i18n.t('game.returnMenu')}</button></div>
          <div class="pause-card__foot">${this.i18n.t('game.pause')}</div></div>
      </section>`;
    const slider = modalRoot.querySelector<HTMLInputElement>('[data-time-speed]');
    const output = modalRoot.querySelector<HTMLElement>('[data-time-speed-label]');
    slider?.addEventListener('input', () => {
      const scale = sliderToTimeScale(Number(slider.value));
      if (output) output.textContent = this.timeSpeedLabel(scale);
      onTimeScale?.(scale);
    });
    modalRoot.querySelector('[data-resume]')?.addEventListener('click', this.callbacks.onResume);
    modalRoot.querySelector('[data-save]')?.addEventListener('click', this.callbacks.onSave);
    modalRoot.querySelector('[data-load]')?.addEventListener('click', this.callbacks.onLoad);
    modalRoot
      .querySelector('[data-settings]')
      ?.addEventListener('click', this.callbacks.onSettings);
    modalRoot.querySelector('[data-menu]')?.addEventListener('click', this.callbacks.onMainMenu);
  }

  /**
   * Selector integrado en el menú de pausa: en modo `save` muestra las 5 ranuras del protagonista
   * activo; en modo `load` ofrece dos pestañas con las 5 ranuras de cada protagonista (5 + 5).
   */
  showPauseSlots(mode: 'save' | 'load', options: PauseSlotsOptions): void {
    this.modal = 'pause';
    this.pauseView = mode;
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    const locale: Locale = this.i18n.getLocale();
    let selectedTab: PlayableCharacter =
      mode === 'save' ? options.activeCharacter : (options.initialTab ?? options.activeCharacter);

    const countFilled = (character: PlayableCharacter): number => {
      const { start, end } = characterSlotRange(character);
      let count = 0;
      for (let slot = start; slot <= end; slot += 1) {
        if (options.saves[slot - 1]) count += 1;
      }
      return count;
    };

    const formatDate = (timestamp: number): string =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(timestamp);

    const render = (): void => {
      const { start } = characterSlotRange(selectedTab);
      const heading = mode === 'save' ? this.i18n.t('game.save') : this.i18n.t('game.load');
      const subtitle =
        mode === 'save'
          ? this.i18n.t('pause.saveHint', {
              name: this.i18n.t(`character.${options.activeCharacter}`),
              total: SLOTS_PER_CHARACTER,
            })
          : this.i18n.t('pause.loadHint', { total: SLOTS_PER_CHARACTER });

      modalRoot.innerHTML = `
        <section class="dialog-shade dialog-shade--pause" role="dialog" aria-modal="true" aria-labelledby="pause-slots-title">
          <div class="pause-card pause-card--slots">
            <div class="pause-card__header">
              <button class="icon-button pause-slots__back" type="button" aria-label="${escapeHtml(this.i18n.t('settings.back'))}" data-pause-back>←</button>
              <span class="eyebrow">${escapeHtml(this.i18n.t('ui.archiveStamp'))}</span>
              <span class="pause-slots__count">${countFilled(selectedTab)}/${SLOTS_PER_CHARACTER}</span>
            </div>
            <h2 id="pause-slots-title" class="pause-slots__title">${escapeHtml(heading)}</h2>
            <p class="pause-slots__subtitle">${escapeHtml(subtitle)}</p>
            ${
              mode === 'load'
                ? `<div class="pause-slots__tabs" role="tablist">
                    ${PLAYABLE_CHARACTERS.map((character) => {
                      const active = character === selectedTab;
                      return `<button class="slots-tab slots-tab--compact ${active ? 'is-active' : ''}" type="button" role="tab" aria-selected="${active ? 'true' : 'false'}" data-pause-tab="${character}"><span>${escapeHtml(this.i18n.t(`character.${character}`))}</span><small>${countFilled(character)}/${SLOTS_PER_CHARACTER}</small></button>`;
                    }).join('')}
                  </div>`
                : `<div class="pause-slots__owner"><span class="character-badge character-badge--${options.activeCharacter}">${escapeHtml(this.i18n.t(`character.${options.activeCharacter}`))}</span><span>${escapeHtml(this.i18n.t('character.slotsCount', { used: countFilled(options.activeCharacter), total: SLOTS_PER_CHARACTER }))}</span></div>`
            }
            <div class="pause-slots__list">
              ${Array.from({ length: SLOTS_PER_CHARACTER }, (_, index) => {
                const localNumber = index + 1;
                const globalSlot = start + index;
                const save = options.saves[globalSlot - 1] ?? null;
                const isActive = options.activeSlot === globalSlot;
                const saveCharacter = save ? normalizeCharacter(save.character) : null;
                const disabled = mode === 'load' && !save;
                const actionLabel =
                  mode === 'save'
                    ? save
                      ? this.i18n.t('slots.overwrite')
                      : this.i18n.t('slots.save')
                    : save
                      ? this.i18n.t('slots.loadShort')
                      : this.i18n.t('slots.emptyShort');
                const detail = save
                  ? `${this.i18n.t('slots.chapter', { number: save.chapter })} · ${save.money.toLocaleString(locale)} ptas · ${formatDate(save.updatedAt)}`
                  : this.i18n.t('slots.empty');
                const title = save
                  ? this.i18n.t(`mission.${Math.min(save.chapter, 5)}.title`)
                  : this.i18n.t('slots.slot', { number: localNumber });
                return `
                  <button
                    class="pause-slot ${save ? 'pause-slot--filled' : 'pause-slot--empty'} ${isActive ? 'is-active' : ''}"
                    type="button"
                    data-pause-slot="${globalSlot}"
                    ${disabled ? 'disabled' : ''}
                  >
                    <span class="pause-slot__index">${String(localNumber).padStart(2, '0')}</span>
                    <span class="pause-slot__info">
                      <span class="pause-slot__row">
                        <strong>${escapeHtml(title)}</strong>
                        ${saveCharacter && mode === 'load' && saveCharacter !== selectedTab ? `<span class="character-badge character-badge--${saveCharacter}">${escapeHtml(this.i18n.t(`character.${saveCharacter}`))}</span>` : ''}
                        ${isActive ? `<span class="pause-slot__active">${escapeHtml(this.i18n.t('slots.activeShort'))}</span>` : ''}
                      </span>
                      <span class="pause-slot__meta">${escapeHtml(detail)}</span>
                    </span>
                    <span class="pause-slot__cta">${escapeHtml(actionLabel)}</span>
                  </button>`;
              }).join('')}
            </div>
            <div class="pause-slots__footer">
              <button class="button button--ghost button--compact" type="button" data-open-archive>${escapeHtml(this.i18n.t('slots.title'))}</button>
              <button class="button button--ghost button--compact" type="button" data-pause-back>${escapeHtml(this.i18n.t('settings.back'))}</button>
            </div>
          </div>
        </section>`;

      modalRoot.querySelectorAll('[data-pause-back]').forEach((button) => {
        button.addEventListener('click', options.onBack);
      });
      modalRoot
        .querySelector('[data-open-archive]')
        ?.addEventListener('click', options.onOpenArchive);
      modalRoot.querySelectorAll<HTMLButtonElement>('[data-pause-tab]').forEach((button) => {
        button.addEventListener('click', () => {
          const next = button.dataset.pauseTab;
          if (next === 'madrileno' || next === 'madrilena') {
            selectedTab = next;
            render();
          }
        });
      });
      modalRoot.querySelectorAll<HTMLButtonElement>('[data-pause-slot]').forEach((button) => {
        button.addEventListener('click', () => {
          const slot = Number(button.dataset.pauseSlot);
          if (mode === 'save') {
            options.onSaveSlot(slot);
          } else {
            const target = options.saves[slot - 1];
            if (target) options.onLoadSave(target);
          }
        });
      });
    };

    render();
  }

  private timeSpeedLabel(scale: number): string {
    if (scale <= 1.01) return this.i18n.t('game.timeRealtime');
    // Horas de juego que pasan en un minuto real.
    const hours = scale / 60;
    return this.i18n.t('game.timeSpeedValue', { hours: hours.toFixed(hours < 10 ? 2 : 1) });
  }

  showFinish(): void {
    this.modal = 'finish';
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    modalRoot.innerHTML = `
      <section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="finish-title">
        <div class="finish-card"><span class="eyebrow">BB / ${this.i18n.t('ui.endStamp')}</span><div class="finish-card__sun" aria-hidden="true"></div>
          <h1 id="finish-title">${this.i18n.t('game.finishTitle')}</h1><p>${this.i18n.t('game.finishText')}</p>
          <button class="button button--primary" type="button" data-finish-menu>${this.i18n.t('game.playAgain')} <span aria-hidden="true">↗</span></button></div>
      </section>`;
    modalRoot
      .querySelector('[data-finish-menu]')
      ?.addEventListener('click', this.callbacks.onMainMenu);
  }

  showGenericDialog(title: string, body: string, onClose?: () => void): void {
    this.modal = 'dialog';
    this.dialogueClose = onClose ?? null;
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    modalRoot.innerHTML = simpleDialogMarkup(title, body, this.i18n.t('game.close'));
    modalRoot
      .querySelector('[data-dialog-close]')
      ?.addEventListener('click', () => this.closeModal());
  }

  showChoices(
    title: string,
    body: string,
    choices: Array<{ label: string; action: () => void }>,
  ): void {
    this.modal = 'dialog';
    this.dialogueClose = null;
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    modalRoot.innerHTML = `<section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div class="dialog-card simple-dialog"><span class="eyebrow">BB / 1985</span><h2 id="dialog-title">${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p><div class="service-choices">${choices.map((choice, index) => `<button class="button button--primary" type="button" data-choice="${index}">${escapeHtml(choice.label)}</button>`).join('')}<button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(this.i18n.t('game.close'))}</button></div></div></section>`;
    modalRoot
      .querySelector('[data-dialog-close]')
      ?.addEventListener('click', () => this.closeModal());
    modalRoot.querySelectorAll<HTMLButtonElement>('[data-choice]').forEach((button) =>
      button.addEventListener('click', () => {
        const choice = choices[Number(button.dataset.choice)];
        this.closeModal();
        choice?.action();
      }),
    );
  }

  closeModal(): void {
    this.modal = 'none';
    this.pauseView = 'main';
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (modalRoot) modalRoot.innerHTML = '';
    const close = this.dialogueClose;
    this.dialogueClose = null;
    close?.();
  }

  dispose(): void {
    window.clearTimeout(this.toastTimer);
    window.removeEventListener('pointerdown', this.onStickStart);
    window.removeEventListener('pointermove', this.onStickMove);
    window.removeEventListener('pointerup', this.onStickEnd);
    window.removeEventListener('pointercancel', this.onStickEnd);
    this.onStickEnd();
    this.root.innerHTML = '';
  }

  private bindControls(): void {
    this.root.querySelector('[data-pause]')?.addEventListener('click', this.callbacks.onPause);
    this.root
      .querySelector('[data-camera]')
      ?.addEventListener('click', this.callbacks.onToggleCamera);
    // Escucha en window: el toque cae sobre el canvas (el HUD no captura punteros salvo en botones).
    window.addEventListener('pointerdown', this.onStickStart, { passive: false });
    window.addEventListener('pointermove', this.onStickMove, { passive: false });
    window.addEventListener('pointerup', this.onStickEnd);
    window.addEventListener('pointercancel', this.onStickEnd);

    this.root.querySelectorAll<HTMLButtonElement>('[data-vaction]').forEach((button) => {
      const action = button.dataset.vaction as InputAction;
      const release = (): void => this.input.setVirtualAction(action, false);
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture((event as PointerEvent).pointerId);
        this.input.setVirtualAction(action, true);
      });
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pedal]').forEach((button) => {
      const pedal = button.dataset.pedal;
      const setPressed = (pressed: boolean): void => {
        const current = this.input.driving();
        const value = pressed ? 1 : 0;
        this.input.setVirtualPedals(
          pedal === 'throttle' ? value : current.throttle,
          pedal === 'brake' ? value : current.brake,
        );
        button.classList.toggle('is-pressed', pressed);
      };
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        setPressed(true);
      });
      button.addEventListener('pointerup', () => setPressed(false));
      button.addEventListener('pointercancel', () => setPressed(false));
      button.addEventListener('lostpointercapture', () => setPressed(false));
    });
  }

  private stickElement(side: StickSide): HTMLElement | null {
    return this.root.querySelector<HTMLElement>(`[data-stick="${side}"]`);
  }

  private stickKnob(side: StickSide): HTMLElement | null {
    return this.root.querySelector<HTMLElement>(`[data-stick-knob="${side}"]`);
  }

  private applyStickValue(side: StickSide, x: number, y: number): void {
    if (side === 'move') this.input.setVirtualMovement(x, y);
    else this.input.setVirtualLook(x, y);
  }

  private releaseStick(stick: FloatingStick): void {
    if (stick.pointerId === null) return;
    stick.pointerId = null;
    this.applyStickValue(stick.side, 0, 0);
    this.stickElement(stick.side)?.classList.remove('is-active');
    const knob = this.stickKnob(stick.side);
    if (knob) knob.style.transform = 'translate(0, 0)';
  }

  private updateStick(event: PointerEvent): void {
    const stick = Object.values(this.sticks).find((entry) => entry.pointerId === event.pointerId);
    if (!stick) return;
    const element = this.stickElement(stick.side);
    const knob = this.stickKnob(stick.side);
    if (!element || !knob) return;
    const max = Math.max(24, element.offsetWidth * 0.34);
    let x = event.clientX - stick.originX;
    let y = event.clientY - stick.originY;
    const length = Math.hypot(x, y);
    if (length > max) {
      x = (x / length) * max;
      y = (y / length) * max;
    }
    this.applyStickValue(stick.side, x / max, y / max);
    knob.style.transform = `translate(${x}px, ${y}px)`;
    event.preventDefault();
  }

  private renderMarket(save: GameSave): void {
    const modalRoot = this.root.querySelector<HTMLElement>('[data-modal-root]');
    if (!modalRoot) return;
    modalRoot.innerHTML = `
      <section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="market-title">
        <div class="market-card"><div class="market-card__header"><span class="eyebrow">BB / ${this.i18n.t('ui.marketStamp')}</span><button class="icon-button" type="button" data-market-close aria-label="${this.i18n.t('shop.close')}">×</button></div>
          <h2 id="market-title">${this.i18n.t('shop.title')}</h2><p>${this.i18n.t('shop.subtitle')}</p>
          <div class="market-inventory">${this.i18n.t('shop.inventory', { bread: save.inventory.bread, soda: save.inventory.soda })}</div>
          <div class="market-money">${this.i18n.t('shop.money', { amount: save.money.toLocaleString(this.i18n.getLocale()) })}</div>
          <div class="market-items">${MARKET_ITEMS.map(
            (item) => `
            <article class="market-item"><span class="market-item__icon market-item__icon--${item.id}" aria-hidden="true">${this.marketIcon(item.id)}</span><div><b>${this.i18n.t(item.nameKey)}</b><small>${save.inventory[item.id]} ×</small></div><button type="button" class="button button--small" data-buy="${item.id}">${this.i18n.t('shop.buy', { price: item.price })}</button></article>`,
          ).join('')}</div>
          <button class="button button--ghost market-close" type="button" data-market-close>${this.i18n.t('shop.close')}</button>
        </div>
      </section>`;
    modalRoot.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((button) => {
      button.addEventListener('click', () => this.callbacks.onBuy(button.dataset.buy ?? ''));
    });
    modalRoot
      .querySelectorAll('[data-market-close]')
      .forEach((button) => button.addEventListener('click', () => this.closeModal()));
  }

  private marketIcon(itemId: string): string {
    switch (itemId) {
      case 'bread':
        return '▱';
      case 'soda':
        return '◉';
      case 'sausage':
        return '∿';
      case 'milk':
        return '▯';
      default:
        return '✦';
    }
  }

  private openMap(): void {
    const frame = this.lastFrame;
    if (!frame || this.modal !== 'none') return;
    const root = this.root.querySelector<HTMLElement>('[data-modal-root]')!;
    this.modal = 'dialog';
    this.dialogueClose = () => this.minimap.focus({ preventScroll: true });
    const labels = WORLD_MARKERS.map((marker) => escapeHtml(this.i18n.t(marker.titleKey)));
    root.innerHTML = `<section class="dialog-shade" role="dialog" aria-modal="true" aria-labelledby="atlas-title"><div class="atlas">
    <header><strong id="atlas-title">${this.i18n.t('hud.map')} / MADRID · 1985</strong><button type="button" data-close-map>${this.i18n.t('game.close')} ×</button></header>
    <canvas width="1350" height="1075" aria-label="Madrid 1985"></canvas>
    <nav>${WORLD_MARKERS.map((m, i) => `<button type="button" aria-pressed="${m.id === frame.activeMarker}"><b>${i + 1}</b>${labels[i]}<small>${Math.round(Math.hypot(m.x - frame.position.x, m.z - frame.position.z))} m</small></button>`).join('')}</nav>
    </div></section>`;
    const canvas = root.querySelector('canvas')!;
    const close = root.querySelector<HTMLButtonElement>('[data-close-map]')!;
    close.onclick = () => this.closeModal();
    close.focus();
    const buttons = root.querySelectorAll('nav button');
    buttons.forEach((button, index) =>
      button.addEventListener('click', () => {
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
        this.drawMinimap(frame, canvas, WORLD_MARKERS[index].id);
      }),
    );
    this.drawMinimap(frame, canvas);
  }

  /** Dibuja y cachea el plano estático (calles, circuito, plazas y parcelas) una sola vez. */
  private getMinimapBackdrop(
    large: boolean,
    width: number,
    height: number,
    pixelWidth: number,
    pixelHeight: number,
  ): HTMLCanvasElement {
    const key = `${large ? 'L' : 'S'}:${pixelWidth}x${pixelHeight}`;
    const cached = this.minimapBase.get(key);
    if (cached) return cached;
    const offscreen = document.createElement('canvas');
    offscreen.width = pixelWidth;
    offscreen.height = pixelHeight;
    const context = offscreen.getContext('2d');
    if (context) {
      context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
      context.fillStyle = large ? 'rgba(13,18,25,.56)' : '#111923';
      context.fillRect(0, 0, width, height);
      const scale = large ? 1 : 0.65;
      const mapX = (x: number) => width / 2 + (x - 20) * scale;
      const mapY = (z: number) => height / 2 - z * scale;
      context.beginPath();
      this.track.forEach((p) => context.lineTo(mapX(p.x), mapY(p.z)));
      context.strokeStyle = '#e98e64';
      context.lineWidth = large ? 2 : 1.4;
      context.stroke();
      context.font = 'bold 6px sans-serif';
      context.fillStyle = '#8fbffa';
      for (const lot of PARKING_LOTS) context.fillText('P', mapX(lot.x) - 2, mapY(lot.z) + 2);
      // Se dibuja la misma red vectorial que genera las calzadas; no una cuadrícula aproximada.
      context.lineCap = 'round';
      context.lineJoin = 'round';
      for (const road of MADRID_STREETS) {
        context.beginPath();
        road.points.forEach((id, index) => {
          const junction = streetJunction(id);
          if (index === 0) context.moveTo(mapX(junction.x), mapY(junction.z));
          else context.lineTo(mapX(junction.x), mapY(junction.z));
        });
        context.strokeStyle = large ? 'rgba(14,19,25,.7)' : '#34404a';
        context.lineWidth = Math.max(2, road.width * scale);
        context.stroke();
        context.strokeStyle = road.tier === 'avenue' ? '#ffdda1' : '#c0cbd2';
        context.lineWidth = road.tier === 'avenue' ? 1.6 : 1;
        context.stroke();
      }
      if (large) {
        // Huella de cada parcela: deja ver dónde queda la ciudad construida sobre el plano.
        context.fillStyle = 'rgba(214, 198, 164, .42)';
        context.strokeStyle = 'rgba(24, 30, 38, .55)';
        context.lineWidth = 0.6;
        for (const lot of LOTS) {
          const x = mapX(lot.x - LOT_HALF),
            y = mapY(lot.z + LOT_HALF),
            w = LOT_HALF * 2 * scale,
            h = LOT_HALF * 2 * scale;
          context.fillRect(x, y, w, h);
          context.strokeRect(x, y, w, h);
        }
      }
      context.fillStyle = '#b69d77';
      for (const junction of MADRID_JUNCTIONS) {
        if (junction.place) {
          context.beginPath();
          context.arc(mapX(junction.x), mapY(junction.z), 1.5, 0, Math.PI * 2);
          context.fill();
        }
      }
      // Parques y fuentes circulares.
      for (const park of PARK_PLAZAS) {
        const px = mapX(park.x);
        const py = mapY(park.z);
        context.fillStyle = 'rgba(72, 138, 76, 0.72)';
        context.beginPath();
        context.arc(px, py, Math.max(2.6, (park.radius + 1.4) * scale), 0, Math.PI * 2);
        context.fill();
        context.fillStyle = '#56c8e8';
        context.beginPath();
        context.arc(px, py, Math.max(1.2, 1.8 * scale), 0, Math.PI * 2);
        context.fill();
      }
      // Plaza del Ayuntamiento y su fuente rectangular.
      context.fillStyle = 'rgba(218, 198, 162, 0.78)';
      context.fillRect(
        mapX(TOWN_HALL_PLAZA.x - TOWN_HALL_PLAZA.width * 0.5),
        mapY(TOWN_HALL_PLAZA.z + TOWN_HALL_PLAZA.depth * 0.5),
        TOWN_HALL_PLAZA.width * scale,
        TOWN_HALL_PLAZA.depth * scale,
      );
      context.fillStyle = '#56c8e8';
      context.fillRect(
        mapX(TOWN_HALL_FOUNTAIN.x - TOWN_HALL_FOUNTAIN.width * 0.5),
        mapY(TOWN_HALL_FOUNTAIN.z + TOWN_HALL_FOUNTAIN.depth * 0.5),
        Math.max(2, TOWN_HALL_FOUNTAIN.width * scale),
        Math.max(3, TOWN_HALL_FOUNTAIN.depth * scale),
      );
      // Etiqueta visible para localizar rápido el Ayuntamiento (Casa de la Villa).
      context.font = large ? 'bold 7px sans-serif' : 'bold 5.5px sans-serif';
      context.fillStyle = '#ffe28a';
      context.fillText(large ? 'AYTO.' : 'A', mapX(-74.65) - (large ? 9 : 2), mapY(4.04) + 3);
    }
    this.minimapBase.set(key, offscreen);
    return offscreen;
  }

  private drawMinimap(frame: HudFrame, canvas = this.minimap, selected = frame.activeMarker): void {
    const context = canvas.getContext('2d');
    if (!context) return;
    const large = canvas !== this.minimap;
    if (!large && this.isMobile) {
      this.minimapTick += 1;
      const key = `${Math.round(frame.position.x)},${Math.round(frame.position.z)},${Math.round(frame.heading * 14)},${selected ?? ''},${frame.police.length}`;
      if (this.minimapLastKey !== '') {
        if (key === this.minimapLastKey && this.minimapTick % 4 !== 0) return;
        if (this.minimapTick % 2 === 1) return;
      }
      this.minimapLastKey = key;
    }
    const width = large ? 270 : 180,
      height = large ? 215 : 180;
    const backdrop = this.getMinimapBackdrop(large, width, height, canvas.width, canvas.height);
    context.setTransform(1, 0, 0, 1, 0, 0);
    if (large) context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(backdrop, 0, 0);
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    const scale = large ? 1 : 0.65;
    const mapX = (x: number) => width / 2 + (x - 20) * scale;
    const mapY = (z: number) => height / 2 - z * scale;
    const target = WORLD_MARKERS.find((marker) => marker.id === selected);
    if (target) {
      context.save();
      context.strokeStyle = 'rgba(97,224,215,.65)';
      context.lineWidth = 1.5;
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(mapX(frame.position.x), mapY(frame.position.z));
      context.lineTo(mapX(target.x), mapY(target.z));
      context.stroke();
      context.restore();
    }
    for (const vehicle of frame.vehicles) {
      if (!vehicle.active) continue;
      context.fillStyle = vehicle.stolen ? '#f26ab8' : '#e4c66e';
      context.fillRect(mapX(vehicle.x) - 2, mapY(vehicle.z) - 2, 4, 4);
    }
    context.fillStyle = '#fa5168';
    frame.police.forEach((police) => {
      context.beginPath();
      context.arc(mapX(police.x), mapY(police.z), 2.5, 0, Math.PI * 2);
      context.fill();
    });
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = 'bold 5px sans-serif';
    WORLD_MARKERS.forEach((marker, index) => {
      const x = mapX(marker.x),
        y = mapY(marker.z),
        active = marker === target;
      context.beginPath();
      context.arc(x, y, large ? 4 : active ? 3.5 : 2.3, 0, Math.PI * 2);
      context.fillStyle = active ? '#ff77b4' : '#ffce83';
      context.fill();
      context.strokeStyle = '#101721';
      context.lineWidth = 0.8;
      context.stroke();
      if (large) {
        context.fillStyle = '#101721';
        context.fillText(String(index + 1), x, y + 0.3);
      }
      if (active) {
        context.beginPath();
        context.arc(x, y, large ? 6 : 5, 0, Math.PI * 2);
        context.strokeStyle = '#ff77b4';
        context.stroke();
      }
    });
    context.save();
    context.translate(mapX(frame.position.x), mapY(frame.position.z));
    context.rotate(-frame.heading);
    context.fillStyle = '#72eee4';
    context.strokeStyle = '#15222a';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(0, -7);
    context.lineTo(5, 5);
    context.lineTo(0, 3);
    context.lineTo(-5, 5);
    context.closePath();
    context.fill();
    context.stroke();
    context.restore();
  }

  private query(selector: string): HTMLElement | null {
    if (this.nodes.has(selector)) return this.nodes.get(selector) ?? null;
    const element = this.root.querySelector<HTMLElement>(selector);
    this.nodes.set(selector, element);
    return element;
  }

  private setText(selector: string, value: string): void {
    if (this.lastTexts.get(selector) === value) return;
    this.lastTexts.set(selector, value);
    const element = this.query(selector);
    if (element) element.textContent = value;
  }
}
