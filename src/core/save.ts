import {
  DEFAULT_CHARACTER,
  PLAYABLE_CHARACTERS,
  type GameSave,
  type PlayableCharacter,
  type VehicleStatus,
} from './types';
import { logger } from './logger';

const DATABASE_NAME = 'barrio-bajo-local';
const STORE_NAME = 'saves';
const QUICK_KEY = 'quick';
/** Número de ranuras dedicadas a cada personaje jugable (`madrileño` y `madrileña`). */
export const SLOTS_PER_CHARACTER = 5;
export const SLOT_COUNT = SLOTS_PER_CHARACTER * PLAYABLE_CHARACTERS.length;

export interface CharacterSlotEntry {
  /** Índice global en el almacenamiento (`1..5` madrileño, `6..10` madrileña). */
  slot: number;
  /** Índice visible dentro de las 5 ranuras del personaje (`1..5`). */
  localSlot: number;
  save: GameSave | null;
}

export function normalizeCharacter(value: unknown): PlayableCharacter {
  return value === 'madrilena' ? 'madrilena' : DEFAULT_CHARACTER;
}

export function characterSlotRange(character: PlayableCharacter): { start: number; end: number } {
  const index = character === 'madrilena' ? 1 : 0;
  const start = index * SLOTS_PER_CHARACTER + 1;
  return { start, end: start + SLOTS_PER_CHARACTER - 1 };
}

export function characterForSlot(slot: number): PlayableCharacter {
  return slot > SLOTS_PER_CHARACTER ? 'madrilena' : DEFAULT_CHARACTER;
}

export function toGlobalSlot(character: PlayableCharacter, localSlot: number): number {
  if (!Number.isInteger(localSlot) || localSlot < 1 || localSlot > SLOTS_PER_CHARACTER) {
    throw new Error(`Character save slot must be between 1 and ${SLOTS_PER_CHARACTER}`);
  }
  return characterSlotRange(character).start + localSlot - 1;
}

export function toLocalSlot(slot: number): number {
  const clamped = Math.min(SLOT_COUNT, Math.max(1, Math.floor(slot || 1)));
  return ((clamped - 1) % SLOTS_PER_CHARACTER) + 1;
}

export class SaveStorageError extends Error {}

function localKey(slot: number | 'quick'): string {
  return `bb85.save.${slot}`;
}

function isSave(value: unknown): value is GameSave {
  if (!value || typeof value !== 'object') return false;
  const save = value as Partial<GameSave>;
  const inventory = save.inventory;
  const player = save.player;
  const garage = save.garage;
  return (
    save.version === 1 &&
    Number.isFinite(save.slot) &&
    Number.isFinite(save.chapter) &&
    Number.isFinite(save.money) &&
    Number.isFinite(player?.x) &&
    Number.isFinite(player?.z) &&
    Number.isFinite(player?.yaw) &&
    Number.isFinite(inventory?.bread) &&
    Number.isFinite(inventory?.soda) &&
    Number.isFinite(inventory?.sausage) &&
    Number.isFinite(inventory?.milk) &&
    !!save.vehicleStatus &&
    typeof save.vehicleStatus === 'object' &&
    !Array.isArray(save.vehicleStatus) &&
    Array.isArray(garage) &&
    garage.every(
      (entry) =>
        !!entry &&
        typeof entry === 'object' &&
        typeof entry.vehicleId === 'string' &&
        Number.isFinite(entry.condition),
    )
  );
}

function cloneSave(save: GameSave): GameSave {
  return JSON.parse(JSON.stringify(save)) as GameSave;
}

/** IndexedDB para ranuras; localStorage actúa como respaldo y partida rápida. */
export class SaveManager {
  private writeQueue: Promise<void> = Promise.resolve();
  private lastTimestamp = 0;
  private database: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase | null> | null = null;

  async init(): Promise<void> {
    await this.openDatabase();
  }

  async readQuick(): Promise<GameSave | null> {
    return this.read('quick');
  }

  async readSlot(slot: number): Promise<GameSave | null> {
    if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) return null;
    return this.read(slot);
  }

  async listSlots(): Promise<Array<GameSave | null>> {
    return Promise.all(Array.from({ length: SLOT_COUNT }, (_, index) => this.readSlot(index + 1)));
  }

  /** Devuelve las 5 ranuras pertenecientes al personaje indicado (`1..5` o `6..10`). */
  async listCharacterSlots(character: PlayableCharacter): Promise<CharacterSlotEntry[]> {
    const { start } = characterSlotRange(character);
    return Promise.all(
      Array.from({ length: SLOTS_PER_CHARACTER }, async (_, index) => {
        const slot = start + index;
        return { slot, localSlot: index + 1, save: await this.readSlot(slot) };
      }),
    );
  }

  /** Devuelve la primera ranura libre del personaje o, si las 5 están llenas, su primera ranura. */
  async findFirstFreeSlot(character: PlayableCharacter): Promise<number> {
    const entries = await this.listCharacterSlots(character);
    return entries.find((entry) => entry.save === null)?.slot ?? entries[0].slot;
  }

  async saveQuick(save: GameSave): Promise<void> {
    const copy = cloneSave({ ...save, updatedAt: this.nextTimestamp() });
    const localSaved = this.writeLocal('quick', copy);
    await this.enqueueWrite(async () => {
      const databaseSaved = await this.writeDatabase(QUICK_KEY, copy);
      if (!localSaved && !databaseSaved)
        throw new SaveStorageError('Could not save to local storage');
    });
  }

  async saveSlot(save: GameSave, slot = save.slot): Promise<void> {
    if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT)
      throw new Error('Save slot must be between 1 and 10');
    const copy = cloneSave({ ...save, slot, updatedAt: this.nextTimestamp() });
    // El respaldo se escribe antes de cualquier espera, incluso al cerrar la página.
    const localSlot = this.writeLocal(slot, copy);
    const localQuick = this.writeLocal('quick', copy);
    await this.enqueueWrite(async () => {
      const databaseSlot = await this.writeDatabase(String(slot), copy);
      const databaseQuick = await this.writeDatabase(QUICK_KEY, copy);
      if ((!localSlot && !databaseSlot) || (!localQuick && !databaseQuick)) {
        throw new SaveStorageError('Could not save to local storage');
      }
    });
  }

  private nextTimestamp(): number {
    this.lastTimestamp = Math.max(Date.now(), this.lastTimestamp + 1);
    return this.lastTimestamp;
  }

  private enqueueWrite(write: () => Promise<void>): Promise<void> {
    const result = this.writeQueue.then(write);
    this.writeQueue = result.catch(() => undefined);
    return result;
  }

  async importFile(file: File): Promise<GameSave> {
    const parsed: unknown = JSON.parse(await file.text());
    const candidate =
      parsed && typeof parsed === 'object' && 'save' in parsed
        ? (parsed as { save: unknown }).save
        : parsed;
    if (!isSave(candidate)) throw new Error('Invalid Barrio Bajo save file');
    const copy = this.normalize(candidate);
    copy.slot = Math.min(SLOT_COUNT, Math.max(1, Number(copy.slot) || 1));
    copy.updatedAt = Date.now();
    await this.saveSlot(copy, copy.slot);
    return copy;
  }

  async exportSave(save: GameSave): Promise<void> {
    const payload = JSON.stringify(
      { game: 'Barrio Bajo: Madrid 1985', version: 1, exportedAt: new Date().toISOString(), save },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `barrio-bajo-slot-${save.slot}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  private async read(slot: number | 'quick'): Promise<GameSave | null> {
    const key = slot === 'quick' ? QUICK_KEY : String(slot);
    await this.writeQueue;
    const fromDatabase = await this.readDatabase(key);
    let local: unknown = null;
    try {
      const raw = localStorage.getItem(localKey(slot));
      if (raw) local = JSON.parse(raw) as unknown;
    } catch (error) {
      logger.warn('Could not read a local save.', error);
    }
    const dbSave = isSave(fromDatabase) ? fromDatabase : null;
    const localSave = isSave(local) ? local : null;
    const newest =
      localSave && (!dbSave || (localSave.updatedAt || 0) >= (dbSave.updatedAt || 0))
        ? localSave
        : dbSave;
    if (!newest) return null;
    if (Number.isFinite(newest.updatedAt)) {
      this.lastTimestamp = Math.max(this.lastTimestamp, newest.updatedAt);
    }
    return this.normalize(newest);
  }

  private normalize(save: GameSave): GameSave {
    const clamp = (value: number, min: number, max: number): number =>
      Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
    const validStatus: VehicleStatus[] = ['parked', 'stolen', 'sold'];
    const vehicleStatus = Object.fromEntries(
      Object.entries(save.vehicleStatus ?? {}).map(([id, status]) => [
        id,
        validStatus.includes(status) ? status : 'parked',
      ]),
    ) as Record<string, VehicleStatus>;
    const vehiclePositions = Object.fromEntries(
      Object.entries(save.vehiclePositions ?? {})
        .filter(
          ([, position]) =>
            position &&
            Number.isFinite(position.x) &&
            Number.isFinite(position.z) &&
            Number.isFinite(position.yaw),
        )
        .map(([id, position]) => [
          id,
          {
            x: clamp(position.x, -100, 100),
            z: clamp(position.z, -99, 100),
            yaw: clamp(position.yaw, -Math.PI * 8, Math.PI * 8),
          },
        ]),
    );
    const inventory = save.inventory ?? { bread: 0, soda: 0, sausage: 0, milk: 0 };
    const garage = (save.garage ?? [])
      .filter((entry) => typeof entry.vehicleId === 'string')
      .map((entry) => ({ vehicleId: entry.vehicleId, condition: clamp(entry.condition, 0.18, 1) }));
    return {
      ...save,
      slot: Math.floor(clamp(save.slot || 1, 1, SLOT_COUNT)),
      character: normalizeCharacter(save.character),
      chapter: Math.floor(clamp(save.chapter || 1, 1, 5)),
      money: Math.floor(clamp(save.money, 0, 9999999)),
      barrioReputation: clamp(save.barrioReputation, 0, 100),
      policeReputation: clamp(save.policeReputation, 0, 100),
      contactReputation: clamp(save.contactReputation, 0, 100),
      vehicleStatus,
      vehiclePositions,
      garage,
      inventory: {
        bread: Math.floor(clamp(inventory.bread, 0, 99)),
        soda: Math.floor(clamp(inventory.soda, 0, 99)),
        sausage: Math.floor(clamp(inventory.sausage, 0, 99)),
        milk: Math.floor(clamp(inventory.milk, 0, 99)),
      },
      activeVehicleId: typeof save.activeVehicleId === 'string' ? save.activeVehicleId : null,
      player: {
        x: clamp(save.player.x, -100, 100),
        z: clamp(save.player.z, -99, 100),
        yaw: clamp(save.player.yaw, -Math.PI * 8, Math.PI * 8),
      },
      heat: Math.floor(clamp(save.heat, 0, 5)),
      deliveredGroceries: Boolean(save.deliveredGroceries),
      envelopeCollected: Boolean(save.envelopeCollected),
      finished: Boolean(save.finished),
      crate:
        save.crate && Number.isFinite(save.crate.x) && Number.isFinite(save.crate.z)
          ? {
              x: clamp(save.crate.x, -100, 100),
              z: clamp(save.crate.z, -99, 100),
              held: Boolean(save.crate.held),
              broken: Boolean(save.crate.broken),
            }
          : undefined,
      tutorialCompleted: save.tutorialCompleted !== false,
      sideJobs: save.sideJobs && typeof save.sideJobs === 'object' ? save.sideJobs : {},
      vehicleDetails: Object.fromEntries(
        Object.entries(save.vehicleDetails ?? {})
          .filter(
            ([, detail]) => detail && Number.isFinite(detail.fuel) && Number.isFinite(detail.paint),
          )
          .map(([id, detail]) => [
            id,
            {
              fuel: clamp(detail.fuel, 0, 100),
              paint: Math.floor(clamp(detail.paint, 0, 0xffffff)),
              tuned: Boolean(detail.tuned),
            },
          ]),
      ),
      playTimeSeconds: Math.max(0, save.playTimeSeconds || 0),
      updatedAt: Number.isFinite(save.updatedAt) ? save.updatedAt : Date.now(),
    };
  }

  private writeLocal(slot: number | 'quick', save: GameSave): boolean {
    try {
      localStorage.setItem(localKey(slot), JSON.stringify(save));
      return true;
    } catch (error) {
      logger.warn('LocalStorage is full or unavailable; trying IndexedDB.', error);
      return false;
    }
  }

  private async openDatabase(): Promise<IDBDatabase | null> {
    if (this.database) return this.database;
    if (this.openPromise) return this.openPromise;
    if (!('indexedDB' in window)) return null;

    this.openPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DATABASE_NAME, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(STORE_NAME)) {
            database.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => {
          this.database = request.result;
          this.database.onversionchange = () => this.database?.close();
          resolve(this.database);
        };
        request.onerror = () => {
          logger.warn('IndexedDB unavailable; falling back to localStorage.', request.error);
          resolve(null);
        };
        request.onblocked = () => {
          logger.warn('IndexedDB upgrade is blocked by another open tab.');
          resolve(null);
        };
      } catch (error) {
        logger.warn('Could not open IndexedDB.', error);
        resolve(null);
      }
    });
    return this.openPromise;
  }

  private async readDatabase(key: string): Promise<unknown> {
    const database = await this.openDatabase();
    if (!database) return null;
    return new Promise((resolve) => {
      try {
        const request = database
          .transaction(STORE_NAME, 'readonly')
          .objectStore(STORE_NAME)
          .get(key);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => resolve(null);
      } catch (error) {
        logger.warn('Could not read from IndexedDB.', error);
        resolve(null);
      }
    });
  }

  private async writeDatabase(key: string, save: GameSave): Promise<boolean> {
    const database = await this.openDatabase();
    if (!database) return false;
    return new Promise<boolean>((resolve) => {
      try {
        const transaction = database.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).put(save, key);
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = () => {
          logger.warn('Could not write to IndexedDB.', transaction.error);
          resolve(false);
        };
        transaction.onabort = () => resolve(false);
      } catch (error) {
        logger.warn('Could not open an IndexedDB save transaction.', error);
        resolve(false);
      }
    });
  }
}

export const saveManager = new SaveManager();
