import type { GameSave, VehicleStatus } from './types';
import { logger } from './logger';

const DATABASE_NAME = 'barrio-bajo-local';
const STORE_NAME = 'saves';
const QUICK_KEY = 'quick';
const SLOT_COUNT = 3;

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
    typeof save.slot === 'number' &&
    Number.isFinite(save.chapter) &&
    Number.isFinite(save.money) &&
    typeof player?.x === 'number' &&
    Number.isFinite(player.z) &&
    Number.isFinite(player.yaw) &&
    typeof inventory?.bread === 'number' &&
    Number.isFinite(inventory.soda) &&
    Number.isFinite(inventory.sausage) &&
    Number.isFinite(inventory.milk) &&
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
  private database: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase | null> | null = null;

  async init(): Promise<void> {
    await this.openDatabase();
  }

  async readQuick(): Promise<GameSave | null> {
    return this.read('quick');
  }

  async readSlot(slot: number): Promise<GameSave | null> {
    if (slot < 1 || slot > SLOT_COUNT) return null;
    return this.read(slot);
  }

  async listSlots(): Promise<Array<GameSave | null>> {
    return Promise.all(Array.from({ length: SLOT_COUNT }, (_, index) => this.readSlot(index + 1)));
  }

  async saveQuick(save: GameSave): Promise<void> {
    const copy = cloneSave({ ...save, updatedAt: Date.now() });
    this.writeLocal('quick', copy);
    await this.writeDatabase(QUICK_KEY, copy);
  }

  async saveSlot(save: GameSave, slot = save.slot): Promise<void> {
    if (slot < 1 || slot > SLOT_COUNT) throw new Error('Save slot must be between 1 and 3');
    const copy = cloneSave({ ...save, slot, updatedAt: Date.now() });
    this.writeLocal(slot, copy);
    await this.writeDatabase(String(slot), copy);
    await this.saveQuick(copy);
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
    const fromDatabase = await this.readDatabase(key);
    if (isSave(fromDatabase)) return this.normalize(fromDatabase);

    try {
      const raw = localStorage.getItem(localKey(slot));
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      if (isSave(value)) return this.normalize(value);
    } catch (error) {
      logger.warn('Could not read a local save.', error);
    }
    return null;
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
      playTimeSeconds: Math.max(0, save.playTimeSeconds || 0),
      updatedAt: Number.isFinite(save.updatedAt) ? save.updatedAt : Date.now(),
    };
  }

  private writeLocal(slot: number | 'quick', save: GameSave): void {
    try {
      localStorage.setItem(localKey(slot), JSON.stringify(save));
    } catch (error) {
      logger.warn('LocalStorage is full or unavailable; IndexedDB remains enabled.', error);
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

  private async writeDatabase(key: string, save: GameSave): Promise<void> {
    const database = await this.openDatabase();
    if (!database) return;
    await new Promise<void>((resolve) => {
      try {
        const transaction = database.transaction(STORE_NAME, 'readwrite');
        transaction.objectStore(STORE_NAME).put(save, key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          logger.warn('Could not write to IndexedDB.', transaction.error);
          resolve();
        };
        transaction.onabort = () => resolve();
      } catch (error) {
        logger.warn('Could not open an IndexedDB save transaction.', error);
        resolve();
      }
    });
  }
}

export const saveManager = new SaveManager();
