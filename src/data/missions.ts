export interface WorldMarkerDefinition {
  id:
    | 'mechanic'
    | 'market'
    | 'orphanage'
    | 'scrapyard'
    | 'contact'
    | 'exit'
    | 'fuel'
    | 'workshop'
    | 'bank'
    | 'jewelry'
    | 'courier'
    | 'neighbor';
  titleKey: string;
  x: number;
  z: number;
  color: number;
  radius: number;
}

export const CHAPTERS = [
  {
    number: 1,
    titleKey: 'mission.1.title',
    objectiveKey: 'mission.1.objective',
    dialogueKey: 'mission.1.dialogue',
    marker: 'mechanic',
  },
  {
    number: 2,
    titleKey: 'mission.2.title',
    objectiveKey: 'mission.2.objective',
    dialogueKey: 'mission.2.dialogue',
    marker: 'scrapyard',
  },
  {
    number: 3,
    titleKey: 'mission.3.title',
    objectiveKey: 'mission.3.objective',
    dialogueKey: 'mission.3.dialogue',
    marker: 'market',
  },
  {
    number: 4,
    titleKey: 'mission.4.title',
    objectiveKey: 'mission.4.objective',
    dialogueKey: 'mission.4.dialogue',
    marker: 'contact',
  },
  {
    number: 5,
    titleKey: 'mission.5.title',
    objectiveKey: 'mission.5.objective',
    dialogueKey: 'mission.5.dialogue',
    marker: 'exit',
  },
] as const;

export const WORLD_MARKERS: WorldMarkerDefinition[] = [
  { id: 'mechanic', titleKey: 'npc.mechanic', x: -7, z: 10, color: 0xf5bf57, radius: 3.8 },
  { id: 'market', titleKey: 'npc.market', x: -29, z: -20, color: 0xf38f69, radius: 4.2 },
  { id: 'orphanage', titleKey: 'npc.orphanage', x: -34, z: -39, color: 0x74d5c8, radius: 4.2 },
  { id: 'scrapyard', titleKey: 'npc.scrapyard', x: 37, z: -27, color: 0xf1bd58, radius: 5 },
  { id: 'contact', titleKey: 'npc.contact', x: 28, z: 28, color: 0xe767b8, radius: 4 },
  { id: 'fuel', titleKey: 'npc.fuel', x: 36, z: 4, color: 0x70cdeb, radius: 4 },
  { id: 'workshop', titleKey: 'npc.workshop', x: -36, z: 4, color: 0xe49c52, radius: 4 },
  { id: 'bank', titleKey: 'npc.bank', x: 4, z: 36, color: 0xd6bf77, radius: 4 },
  { id: 'jewelry', titleKey: 'npc.jewelry', x: 4, z: -36, color: 0xd79eda, radius: 4 },
  { id: 'courier', titleKey: 'npc.courier', x: 36, z: 42, color: 0xb2d484, radius: 3 },
  { id: 'neighbor', titleKey: 'npc.neighbor', x: -36, z: 36, color: 0xb2d484, radius: 3 },
  { id: 'exit', titleKey: 'npc.exit', x: 0, z: -86, color: 0x56d8d5, radius: 5 },
];

export const ACTIVE_MARKER_BY_CHAPTER: Record<number, WorldMarkerDefinition['id']> = {
  1: 'mechanic',
  2: 'scrapyard',
  3: 'market',
  4: 'contact',
  5: 'exit',
};
