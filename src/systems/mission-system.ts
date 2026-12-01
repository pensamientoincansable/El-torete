import type { GameSave } from '../core/types';
import type { WorldMarkerDefinition } from '../data/missions';
import { CHAPTERS } from '../data/missions';
import type { ReputationSystem } from './reputation';

export type MissionInteraction = 'advance' | 'market' | 'deliver' | 'finish' | 'hint' | 'none';

export interface MissionTransition {
  status: MissionInteraction;
  previousChapter: number;
  nextChapter: number;
}

/** Encadena los cinco capítulos usando interacciones concretas del mapa. */
export class MissionSystem {
  constructor(private readonly reputation: ReputationSystem) {}

  current(save: GameSave): (typeof CHAPTERS)[number] {
    return CHAPTERS[Math.min(CHAPTERS.length - 1, Math.max(0, save.chapter - 1))];
  }

  activeMarker(save: GameSave): WorldMarkerDefinition['id'] {
    if (save.chapter === 3 && save.inventory.bread > 0 && save.inventory.soda > 0)
      return 'orphanage';
    return this.current(save).marker;
  }

  interact(save: GameSave, marker: WorldMarkerDefinition['id']): MissionTransition {
    const chapter = save.chapter;
    const transition: MissionTransition = {
      status: 'none',
      previousChapter: chapter,
      nextChapter: chapter,
    };

    if (marker === 'market') {
      transition.status = 'market';
      return transition;
    }

    if (chapter === 1 && marker === 'mechanic') {
      this.reputation.add(save, 'barrioReputation', 10);
      return this.advance(save);
    }

    if (chapter === 2 && marker === 'scrapyard') {
      transition.status = 'hint';
      return transition;
    }

    if (chapter === 3 && marker === 'orphanage') {
      transition.status = 'deliver';
      return transition;
    }

    if (chapter === 4 && marker === 'contact') {
      save.envelopeCollected = true;
      this.reputation.add(save, 'contactReputation', 12);
      return this.advance(save);
    }

    if (chapter === 5 && marker === 'exit') {
      save.finished = true;
      transition.status = 'finish';
      return transition;
    }

    transition.status = 'hint';
    return transition;
  }

  onVehicleSold(save: GameSave): MissionTransition | null {
    if (save.chapter !== 2) return null;
    return this.advance(save);
  }

  onGroceriesDelivered(save: GameSave): MissionTransition {
    if (save.chapter !== 3) {
      return { status: 'none', previousChapter: save.chapter, nextChapter: save.chapter };
    }
    return this.advance(save);
  }

  private advance(save: GameSave): MissionTransition {
    const previousChapter = save.chapter;
    save.chapter = Math.min(5, save.chapter + 1);
    return { status: 'advance', previousChapter, nextChapter: save.chapter };
  }
}
