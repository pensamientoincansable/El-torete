import type { GameSave } from '../core/types';
import type { ReputationSystem } from './reputation';

type Position = { x: number; z: number };
export type SodaUseResult = 'used' | 'no-soda' | 'no-heat';

/** Búsqueda policial ligera: sin física ni lógica de servidor. */
export class PoliceSystem {
  private calmSeconds = 0;
  private lastCrime: Position = { x: 0, z: 0 };
  private readonly reputation: ReputationSystem;

  constructor(reputation: ReputationSystem) {
    this.reputation = reputation;
  }

  reportCrime(save: GameSave, position: Position): void {
    save.heat = Math.min(5, save.heat + 1);
    this.reputation.add(save, 'policeReputation', -2);
    this.lastCrime = { ...position };
    this.calmSeconds = 0;
  }

  throwSoda(save: GameSave, position: Position): SodaUseResult {
    if (save.heat <= 0) return 'no-heat';
    if (save.inventory.soda <= 0) return 'no-soda';

    save.inventory.soda -= 1;
    save.heat = Math.max(0, save.heat - 1);
    this.lastCrime = { ...position };
    this.calmSeconds = 0;
    return 'used';
  }

  update(save: GameSave, position: Position, delta: number, isNight: boolean): boolean {
    if (save.heat <= 0) return false;
    this.calmSeconds += delta;
    const distance = Math.hypot(position.x - this.lastCrime.x, position.z - this.lastCrime.z);
    const cooldown = isNight ? 24 : 19;
    if (this.calmSeconds < cooldown || (distance < 24 && this.calmSeconds < cooldown + 12)) {
      return false;
    }
    save.heat = Math.max(0, save.heat - 1);
    this.reputation.add(save, 'policeReputation', 1);
    this.calmSeconds = 0;
    this.lastCrime = { ...position };
    return true;
  }

  pursuitStrength(heat: number, isNight: boolean): number {
    return Math.min(5, heat + (isNight && heat > 0 ? 1 : 0));
  }
}
