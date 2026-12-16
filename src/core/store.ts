import {
  DEFAULT_CHARACTER,
  type GameSave,
  type GraphicsSettings,
  type KeyBindings,
  type Locale,
  type PlayableCharacter,
} from './types';

export interface RuntimeState {
  locale: Locale;
  settings: GraphicsSettings;
  keyBindings: KeyBindings;
  activeSave: GameSave | null;
  activeScene: 'language' | 'menu' | 'settings' | 'slots' | 'game';
}

const defaultBindings: KeyBindings = {
  moveForward: 'KeyW',
  moveBackward: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  interact: 'KeyE',
  steal: 'KeyF',
  run: 'ShiftLeft',
  jump: 'Space',
  attack: 'KeyG',
  crouch: 'KeyC',
  useItem: 'KeyQ',
};

export const DEFAULT_BINDINGS: KeyBindings = defaultBindings;

export const DEFAULT_SETTINGS: GraphicsSettings = {
  preset: 'auto',
  resolutionScale: 0.85,
  drawDistance: 135,
  shadows: 'off',
  trafficDensity: 0.55,
  pedestrianDensity: 0.6,
  postEffect: 'vignette',
  textureQuality: 'low',
  fpsTarget: 60,
  dynamicResolution: true,
  debug: false,
  brightness: 1,
};

export function createNewSave(
  slot = 1,
  character: PlayableCharacter = DEFAULT_CHARACTER,
): GameSave {
  return {
    version: 1,
    slot,
    character,
    chapter: 1,
    money: 380,
    barrioReputation: 18,
    policeReputation: 0,
    contactReputation: 0,
    inventory: { bread: 0, soda: 0, sausage: 0, milk: 0 },
    vehicleStatus: {},
    vehiclePositions: {},
    garage: [],
    activeVehicleId: null,
    player: { x: -34, z: -39, yaw: 0 },
    heat: 0,
    deliveredGroceries: false,
    envelopeCollected: false,
    finished: false,
    tutorialCompleted: false,
    sideJobs: {},
    vehicleDetails: {},
    playTimeSeconds: 0,
    updatedAt: Date.now(),
  };
}

/** Store reactivo mínimo para compartir ajustes y partida entre escenas. */
export class AppStore {
  private state: RuntimeState;
  private readonly listeners = new Set<(state: RuntimeState) => void>();

  constructor(initialState: RuntimeState) {
    this.state = initialState;
  }

  getState(): RuntimeState {
    return this.state;
  }

  setState(update: Partial<RuntimeState> | ((current: RuntimeState) => RuntimeState)): void {
    this.state = typeof update === 'function' ? update(this.state) : { ...this.state, ...update };
    for (const listener of this.listeners) listener(this.state);
  }

  subscribe(listener: (state: RuntimeState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
