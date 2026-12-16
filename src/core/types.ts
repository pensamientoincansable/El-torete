export type Locale = 'es' | 'fr' | 'en' | 'pt';
export type QualityPreset = 'auto' | 'low' | 'medium' | 'high' | 'ultra';
export type ShadowQuality = 'off' | 'basic' | 'pcf';
export type PostEffect = 'none' | 'scanlines' | 'vignette' | 'bloom';
export type CameraMode = 'third' | 'first';
export type VehicleStatus = 'parked' | 'stolen' | 'sold';
export type PlayableCharacter = 'madrileno' | 'madrilena';

export const PLAYABLE_CHARACTERS: readonly PlayableCharacter[] = ['madrileno', 'madrilena'];
export const DEFAULT_CHARACTER: PlayableCharacter = 'madrileno';

export interface GraphicsSettings {
  preset: QualityPreset;
  resolutionScale: number;
  drawDistance: number;
  shadows: ShadowQuality;
  trafficDensity: number;
  pedestrianDensity: number;
  postEffect: PostEffect;
  textureQuality: 'low' | 'high';
  fpsTarget: 30 | 60;
  dynamicResolution: boolean;
  debug: boolean;
  /**
   * Brillo general de la escena, de 0.6 a 1.6. Sube o baja luces, cielo y emisivos a la vez,
   * para compensar pantallas muy apagadas o jugar de noche sin deslumbrar.
   */
  brightness: number;
}

export type InputAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'interact'
  | 'steal'
  | 'run'
  | 'jump'
  | 'attack'
  | 'crouch'
  | 'useItem';

export type KeyBindings = Record<InputAction, string>;

export interface VectorSave {
  x: number;
  z: number;
  yaw: number;
}

export interface GameSave {
  version: 1;
  slot: number;
  /** Personaje jugable asociado a la partida (por defecto `madrileno`). */
  character?: PlayableCharacter;
  chapter: number;
  money: number;
  barrioReputation: number;
  policeReputation: number;
  contactReputation: number;
  inventory: {
    bread: number;
    soda: number;
    sausage: number;
    milk: number;
  };
  vehicleStatus: Record<string, VehicleStatus>;
  vehiclePositions: Record<string, VectorSave>;
  garage: Array<{ vehicleId: string; condition: number }>;
  activeVehicleId: string | null;
  player: VectorSave;
  heat: number;
  deliveredGroceries: boolean;
  envelopeCollected: boolean;
  finished: boolean;
  crate?: { x: number; z: number; held: boolean; broken: boolean };
  tutorialCompleted?: boolean;
  sideJobs?: Record<string, boolean>;
  vehicleDetails?: Record<string, { fuel: number; paint: number; tuned: boolean }>;
  playTimeSeconds: number;
  updatedAt: number;
}

export interface DeviceProfile {
  preset: Exclude<QualityPreset, 'auto'>;
  gpu: string;
  mobile: boolean;
  webgl: boolean;
}
