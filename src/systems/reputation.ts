import type { GameSave } from '../core/types';

export type ReputationKind = 'barrioReputation' | 'policeReputation' | 'contactReputation';

export class ReputationSystem {
  add(save: GameSave, kind: ReputationKind, amount: number): number {
    const before = save[kind];
    save[kind] = Math.max(0, Math.min(100, Math.round(before + amount)));
    return save[kind] - before;
  }
}
