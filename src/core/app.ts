import { AppStore, createNewSave, DEFAULT_BINDINGS } from './store';
import { I18n } from './i18n';
import { ErrorBoundary } from './error-boundary';
import type { GameScene } from '../scenes/game-scene';
import { detectDeviceProfile, settingsForPreset } from './quality';
import { enterLandscapeFullscreen, exitFullscreen, isFullscreenActive } from './fullscreen';
import type {
  DeviceProfile,
  GameSave,
  GraphicsSettings,
  KeyBindings,
  Locale,
  PlayableCharacter,
} from './types';
import {
  characterSlotRange,
  normalizeCharacter,
  saveManager,
  SaveStorageError,
  SLOT_COUNT,
} from './save';
import { logger } from './logger';

const LANGUAGE_KEY = 'bb85.language';
const SETTINGS_KEY = 'bb85.settings';
/** Preferencia de pantalla completa (solo móvil: en escritorio se usa la tecla F11 del navegador). */
const FULLSCREEN_KEY = 'bb85.fullscreen';
const BINDINGS_KEY = 'bb85.bindings';

function readLocale(): Locale | null {
  try {
    const locale = localStorage.getItem(LANGUAGE_KEY);
    return locale === 'es' || locale === 'fr' || locale === 'en' || locale === 'pt' ? locale : null;
  } catch {
    return null;
  }
}

function readSettings(profile: DeviceProfile): GraphicsSettings {
  const recommended = settingsForPreset('auto', profile);
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return recommended;
    const stored = JSON.parse(raw) as Partial<GraphicsSettings>;
    // Si el dispositivo móvil conservaba el perfil `auto` legado (topado a 30 FPS con el antiguo
    // preset medio), se actualiza al perfil recomendado respetando brillo y depuración.
    const isLegacyMobileAuto =
      profile.mobile &&
      stored.preset === 'auto' &&
      stored.resolutionScale === 0.82 &&
      stored.drawDistance === 128 &&
      stored.fpsTarget === 30;
    const merged = isLegacyMobileAuto
      ? {
          ...recommended,
          brightness: stored.brightness ?? recommended.brightness,
          debug: stored.debug ?? recommended.debug,
        }
      : { ...recommended, ...stored };
    if (
      !['auto', 'low', 'medium', 'high', 'ultra'].includes(merged.preset) ||
      !['off', 'basic', 'pcf'].includes(merged.shadows) ||
      !['none', 'scanlines', 'vignette', 'bloom'].includes(merged.postEffect) ||
      !['low', 'high'].includes(merged.textureQuality)
    ) {
      return recommended;
    }
    return {
      ...merged,
      resolutionScale: Math.max(0.55, Math.min(1.2, Number(merged.resolutionScale) || 0.82)),
      // El brillo llegó después que el resto de ajustes: en un guardado anterior no existe, y sin
      // este valor por defecto el control de Ajustes se quedaría con un `NaN` y no movería nada.
      brightness: Math.max(0.6, Math.min(1.6, Number(merged.brightness) || 1)),
      drawDistance: Math.max(70, Math.min(260, Number(merged.drawDistance) || 128)),
      trafficDensity: Math.max(0, Math.min(1, Number(merged.trafficDensity) || 0)),
      pedestrianDensity: Math.max(0, Math.min(1, Number(merged.pedestrianDensity) || 0)),
      fpsTarget: merged.fpsTarget === 30 ? 30 : 60,
      dynamicResolution: Boolean(merged.dynamicResolution),
      debug: Boolean(merged.debug),
    };
  } catch (error) {
    logger.warn('Unable to read saved graphics settings.', error);
    return recommended;
  }
}

/**
 * Preferencia de pantalla completa guardada.
 *
 * Es independiente de `GraphicsSettings` a propósito: la pantalla completa la puede soltar el
 * usuario con `Esc` o con el gesto del sistema, así que su estado se consulta al navegador
 * (`isFullscreenActive`) y no se guarda como si fuera un ajuste gráfico. La preferencia solo
 * recuerda lo que pidió el jugador la última vez, para aplicarlo al entrar en Ajustes.
 */
function readFullscreenPreference(): boolean {
  try {
    return localStorage.getItem(FULLSCREEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function readBindings(): KeyBindings {
  try {
    const raw = localStorage.getItem(BINDINGS_KEY);
    if (!raw) return { ...DEFAULT_BINDINGS };
    const stored = JSON.parse(raw) as Partial<Record<keyof KeyBindings, unknown>>;
    const actions = Object.keys(DEFAULT_BINDINGS) as Array<keyof KeyBindings>;
    // Las partidas antiguas no tienen las acciones nuevas: se rellenan con el valor por defecto
    // en vez de resetear todos los rebinds del jugador. Una clave solo puede controlar una acción;
    // si los datos están dañados o generan duplicados, se restablece el conjunto completo.
    const values = actions.map((action) => {
      const value = stored[action];
      return typeof value === 'string' && value.length > 0 && value.length <= 40
        ? value
        : DEFAULT_BINDINGS[action];
    });
    if (new Set(values).size === actions.length) {
      return Object.fromEntries(
        actions.map((action, index) => [action, values[index]]),
      ) as KeyBindings;
    }
    return { ...DEFAULT_BINDINGS };
  } catch {
    return { ...DEFAULT_BINDINGS };
  }
}

export class GameApp {
  readonly i18n: I18n;
  readonly store: AppStore;
  readonly profile: DeviceProfile;
  readonly errorBoundary: ErrorBoundary;
  private readonly sceneRoot: HTMLElement;
  private readonly overlayRoot: HTMLElement;
  private locale: Locale;
  private settings: GraphicsSettings;
  private bindings: KeyBindings;
  private currentGame: GameScene | null = null;
  private menuCleanup: (() => void) | null = null;
  private settingsCleanup: (() => void) | null = null;
  private arcadeTransition: {
    element: HTMLElement;
    minDone: Promise<void>;
    version: number;
    fallbackTimer: number;
  } | null = null;
  private transitionVersion = 0;
  private routeVersion = 0;
  private settingsReturn: 'menu' | 'game' = 'menu';
  private slotsReturn: 'menu' | 'game' = 'menu';
  private returnSave: GameSave | null = null;

  constructor(sceneRoot: HTMLElement, overlayRoot: HTMLElement, errorRoot: HTMLElement) {
    this.sceneRoot = sceneRoot;
    this.overlayRoot = overlayRoot;
    this.profile = detectDeviceProfile();
    this.locale = readLocale() ?? 'es';
    this.i18n = new I18n(this.locale);
    this.settings = readSettings(this.profile);
    this.bindings = readBindings();
    this.store = new AppStore({
      locale: this.locale,
      settings: this.settings,
      keyBindings: this.bindings,
      activeSave: null,
      activeScene: 'language',
    });
    this.errorBoundary = new ErrorBoundary(errorRoot, this.i18n);
  }

  async init(): Promise<void> {
    await saveManager.init();
    this.i18n.setLocale(this.locale);
    if (readLocale()) await this.showMenu();
    else await this.showLanguage();
  }

  async showLanguage(): Promise<void> {
    this.clearArcadeTransition();
    this.disposeMenu();
    this.disposeCurrentGame();
    this.disposeSettings();
    const route = ++this.routeVersion;
    this.store.setState({ activeScene: 'language' });
    this.overlayRoot.innerHTML = '';
    const { mountLanguageScene } = await import('../scenes/language-scene');
    if (route !== this.routeVersion) return;
    mountLanguageScene(this.sceneRoot, this.i18n, (locale) => {
      this.setLocale(locale);
      void this.showMenu();
    });
  }

  async showMenu(options: { zoomed?: boolean } = {}): Promise<void> {
    this.clearArcadeTransition();
    this.disposeMenu();
    this.disposeCurrentGame();
    this.disposeSettings();
    const route = ++this.routeVersion;
    this.store.setState({ activeScene: 'menu' });
    this.overlayRoot.innerHTML = '';
    const [quick, madrilenoSlots, madrilenaSlots] = await Promise.all([
      saveManager.readQuick(),
      saveManager.listCharacterSlots('madrileno'),
      saveManager.listCharacterSlots('madrilena'),
    ]);
    const slotCounts: Record<PlayableCharacter, number> = {
      madrileno: madrilenoSlots.filter((entry) => entry.save !== null).length,
      madrilena: madrilenaSlots.filter((entry) => entry.save !== null).length,
    };
    const { mountMenuScene } = await import('../scenes/menu-scene');
    if (route !== this.routeVersion) return;
    this.menuCleanup = mountMenuScene(
      this.sceneRoot,
      this.i18n,
      Boolean(quick),
      {
        onStart: () => void this.continueGame(),
        onNewGame: (character) => void this.startNewGame(character),
        onSlots: () => void this.showSlots('menu'),
        onSettings: () => void this.showSettings('menu'),
        onCredits: () => undefined,
        onLaunchTransition: (overlay, triggerZoom) =>
          this.startArcadeTransition(overlay, triggerZoom),
      },
      slotCounts,
      { startZoomed: Boolean(options.zoomed) },
    );
  }

  async startNewGame(character: PlayableCharacter): Promise<void> {
    const slot = await saveManager.findFirstFreeSlot(character);
    await this.startGame(createNewSave(slot, character), { persistSlot: true });
  }

  async continueGame(): Promise<void> {
    const quick = await saveManager.readQuick();
    if (quick) await this.startGame(quick, { persistSlot: false });
    else await this.startNewGame('madrileno');
  }

  async startGame(save: GameSave, options: { persistSlot?: boolean } = {}): Promise<void> {
    const persistSlot = options.persistSlot ?? true;
    const transitionVersion = this.arcadeTransition?.version ?? null;
    this.disposeMenu();
    this.disposeCurrentGame();
    this.disposeSettings();
    const route = ++this.routeVersion;
    const normalized = JSON.parse(JSON.stringify(save)) as GameSave;
    normalized.character = normalizeCharacter(normalized.character);
    normalized.slot = Math.min(SLOT_COUNT, Math.max(1, normalized.slot || 1));
    this.store.setState({ activeScene: 'game', activeSave: normalized });
    this.sceneRoot.innerHTML = '';
    this.overlayRoot.innerHTML = '';
    const { mountGameScene } = await import('../scenes/game-scene');
    if (route !== this.routeVersion) {
      if (transitionVersion !== null) this.clearArcadeTransition(transitionVersion);
      return;
    }
    this.currentGame = mountGameScene(
      this.sceneRoot,
      this.overlayRoot,
      this.i18n,
      normalized,
      this.settings,
      this.bindings,
      {
        externalLoading: transitionVersion !== null,
        onReady:
          transitionVersion !== null
            ? () => this.finishArcadeTransition(transitionVersion)
            : undefined,
        onSettings: (snapshot) => void this.showSettings('game', snapshot),
        onSlots: (snapshot) => void this.showSlots('game', snapshot),
        onLoadSave: (loaded) => {
          this.returnSave = null;
          void this.startGame(loaded, { persistSlot: false });
        },
        onMenu: (snapshot) => {
          this.store.setState({ activeSave: snapshot });
          void this.showMenu();
        },
      },
    );
    const persist = persistSlot
      ? saveManager.saveSlot(normalized, normalized.slot)
      : saveManager.saveQuick(normalized);
    void persist.catch(() => this.showNotice(this.i18n.t('toast.saveFailed')));
  }

  async showSettings(returnTo: 'menu' | 'game', saveOverride?: GameSave): Promise<void> {
    this.clearArcadeTransition();
    this.disposeMenu();
    this.settingsReturn = returnTo;
    if (returnTo === 'game') {
      this.returnSave =
        saveOverride ?? this.currentGame?.getSaveSnapshot() ?? this.store.getState().activeSave;
      this.disposeCurrentGame();
    }
    const route = ++this.routeVersion;
    this.disposeSettings();
    this.store.setState({ activeScene: 'settings' });
    this.overlayRoot.innerHTML = '';
    const { mountSettingsScene } = await import('../scenes/settings-scene');
    if (route !== this.routeVersion) return;
    this.settingsCleanup = mountSettingsScene(
      this.sceneRoot,
      this.i18n,
      this.settings,
      this.bindings,
      this.locale,
      this.profile,
      {
        // El estado real lo manda el navegador: puede haber salido con `Esc` desde la última vez.
        fullscreen: isFullscreenActive(),
        fullscreenPreference: readFullscreenPreference(),
        onFullscreenChange: (enabled) => {
          if (enabled) void enterLandscapeFullscreen();
          else void exitFullscreen();
          this.writeStorage(FULLSCREEN_KEY, enabled);
        },
        onBack: () => {
          if (this.settingsReturn === 'game' && this.returnSave) {
            const save = this.returnSave;
            this.returnSave = null;
            void this.startGame(save);
          } else {
            void this.showMenu({ zoomed: true });
          }
        },
        onSettingsChange: (settings) => {
          this.settings = { ...settings };
          this.store.setState({ settings: this.settings });
          this.writeStorage(SETTINGS_KEY, this.settings);
        },
        onBindingsChange: (bindings) => {
          this.bindings = { ...bindings };
          this.store.setState({ keyBindings: this.bindings });
          this.writeStorage(BINDINGS_KEY, this.bindings);
        },
        onLocaleChange: (locale) => this.setLocale(locale),
      },
    );
  }

  async showSlots(returnTo: 'menu' | 'game', saveOverride?: GameSave): Promise<void> {
    this.clearArcadeTransition();
    this.disposeMenu();
    this.slotsReturn = returnTo;
    if (returnTo === 'game') {
      this.returnSave =
        saveOverride ?? this.currentGame?.getSaveSnapshot() ?? this.store.getState().activeSave;
      this.disposeCurrentGame();
    }
    const route = ++this.routeVersion;
    this.disposeSettings();
    this.store.setState({ activeScene: 'slots' });
    this.overlayRoot.innerHTML = '';
    const [slots, quick] = await Promise.all([saveManager.listSlots(), saveManager.readQuick()]);
    const { mountSlotsScene } = await import('../scenes/slots-scene');
    if (route !== this.routeVersion) return;
    const currentSave = this.slotsReturn === 'game' ? this.returnSave : null;
    mountSlotsScene(this.sceneRoot, this.i18n, slots, quick, currentSave, {
      onBack: () => this.leaveSlots(),
      onChooseSlot: (slot, loaded, character) => {
        const isNew = !loaded;
        const save = loaded ?? createNewSave(slot, character);
        save.slot = slot;
        this.returnSave = null;
        void this.startGame(save, { persistSlot: isNew });
      },
      onSaveSlot: (slot) => {
        if (!this.returnSave) return;
        const character = normalizeCharacter(this.returnSave.character);
        const { start, end } = characterSlotRange(character);
        if (slot < start || slot > end) return;
        const save: GameSave = { ...this.returnSave, slot, character };
        void saveManager
          .saveSlot(save, slot)
          .then(() => {
            this.returnSave = save;
            void this.showSlots(this.slotsReturn, save);
          })
          .catch(() => this.showNotice(this.i18n.t('toast.saveFailed')));
      },
      onQuickLoad: () => {
        void saveManager.readQuick().then((save) => {
          if (save) {
            this.returnSave = null;
            void this.startGame(save, { persistSlot: false });
          }
        });
      },
      onQuickSave: () => {
        if (!this.returnSave) return;
        void saveManager
          .saveQuick(this.returnSave)
          .then(() => void this.showSlots(this.slotsReturn, this.returnSave ?? undefined))
          .catch(() => this.showNotice(this.i18n.t('toast.saveFailed')));
      },
      onExport: () => {
        const save = currentSave ?? quick;
        if (save) void saveManager.exportSave(save);
      },
      onImport: (file) => {
        void saveManager
          .importFile(file)
          .then((save) => {
            this.returnSave = null;
            void this.startGame(save);
          })
          .catch((error: unknown) =>
            this.showNotice(
              this.i18n.t(error instanceof SaveStorageError ? 'toast.saveFailed' : 'slots.invalid'),
            ),
          );
      },
    });
  }

  private async leaveSlots(): Promise<void> {
    if (this.slotsReturn === 'game' && this.returnSave) {
      const save = this.returnSave;
      this.returnSave = null;
      await this.startGame(save, { persistSlot: false });
    } else {
      await this.showMenu({ zoomed: true });
    }
  }

  private setLocale(locale: Locale): void {
    this.locale = locale;
    this.i18n.setLocale(locale);
    this.store.setState({ locale });
    try {
      localStorage.setItem(LANGUAGE_KEY, locale);
    } catch {
      logger.warn('Language preference could not be saved.');
    }
  }

  private writeStorage(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      logger.warn('A preference could not be saved.', error);
    }
  }

  private showNotice(message: string): void {
    const notice = document.createElement('div');
    notice.className = 'screen-notice';
    notice.textContent = message;
    this.overlayRoot.append(notice);
    window.setTimeout(() => notice.remove(), 3200);
  }

  private startArcadeTransition(overlay: HTMLElement, triggerZoom: () => void): void {
    this.clearArcadeTransition();
    const version = ++this.transitionVersion;
    const host = this.sceneRoot.parentElement ?? document.body;
    host.append(overlay);
    // Fuerza reflow antes de activar `launching` para que la transición de zoom y la desaparición
    // del efecto retro CRT comiencen exactamente desde el encuadre del menú sin saltos.
    void overlay.offsetWidth;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const runZoom = (): void => {
      if (this.arcadeTransition?.version !== version) return;
      triggerZoom();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(runZoom);
    else runZoom();

    const minMs = reduced ? 120 : 960;
    const minDone = new Promise<void>((resolve) => {
      window.setTimeout(resolve, minMs);
    });
    const fallbackTimer = window.setTimeout(() => this.clearArcadeTransition(version), 13000);
    this.arcadeTransition = { element: overlay, minDone, version, fallbackTimer };
  }

  private finishArcadeTransition(version: number): void {
    const active = this.arcadeTransition;
    if (!active || active.version !== version) return;
    void active.minDone.then(() => {
      const current = this.arcadeTransition;
      if (!current || current.version !== version) return;
      current.element.classList.add('is-fading-out');
      const remove = (): void => this.clearArcadeTransition(version);
      current.element.addEventListener('transitionend', remove, { once: true });
      window.setTimeout(remove, 480);
    });
  }

  private clearArcadeTransition(version?: number): void {
    const current = this.arcadeTransition;
    if (!current) return;
    if (version !== undefined && current.version !== version) return;
    window.clearTimeout(current.fallbackTimer);
    current.element.remove();
    this.arcadeTransition = null;
  }

  private disposeMenu(): void {
    this.menuCleanup?.();
    this.menuCleanup = null;
  }

  private disposeCurrentGame(): void {
    if (!this.currentGame) return;
    this.currentGame.dispose();
    this.currentGame = null;
  }

  private disposeSettings(): void {
    this.settingsCleanup?.();
    this.settingsCleanup = null;
  }
}
