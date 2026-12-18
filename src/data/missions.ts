import { SERVICE_POINTS } from '../scenes/city-plan';
import { TOWN_HALL_MARKER } from '../scenes/park-layout';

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
    | 'neighbor'
    | 'townhall';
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
  {
    id: 'mechanic',
    titleKey: 'npc.mechanic',
    x: SERVICE_POINTS.mechanic.x,
    z: SERVICE_POINTS.mechanic.z,
    color: 0xf5bf57,
    radius: 3.8,
  },
  {
    id: 'market',
    titleKey: 'npc.market',
    x: SERVICE_POINTS.market.x,
    z: SERVICE_POINTS.market.z,
    color: 0xf38f69,
    radius: 4.2,
  },
  {
    id: 'orphanage',
    titleKey: 'npc.orphanage',
    x: SERVICE_POINTS.orphanage.x,
    z: SERVICE_POINTS.orphanage.z,
    color: 0x74d5c8,
    radius: 4.2,
  },
  {
    id: 'scrapyard',
    titleKey: 'npc.scrapyard',
    x: SERVICE_POINTS.scrapyard.x,
    z: SERVICE_POINTS.scrapyard.z,
    color: 0xf1bd58,
    radius: 5,
  },
  {
    id: 'contact',
    titleKey: 'npc.contact',
    x: SERVICE_POINTS.contact.x,
    z: SERVICE_POINTS.contact.z,
    color: 0xe767b8,
    radius: 4,
  },
  {
    id: 'fuel',
    titleKey: 'npc.fuel',
    x: SERVICE_POINTS.fuel.x,
    z: SERVICE_POINTS.fuel.z,
    color: 0x70cdeb,
    radius: 4,
  },
  {
    id: 'workshop',
    titleKey: 'npc.workshop',
    x: SERVICE_POINTS.workshop.x,
    z: SERVICE_POINTS.workshop.z,
    color: 0xe49c52,
    radius: 4,
  },
  {
    id: 'bank',
    titleKey: 'npc.bank',
    x: SERVICE_POINTS.bank.x,
    z: SERVICE_POINTS.bank.z,
    color: 0xd6bf77,
    radius: 4,
  },
  {
    id: 'jewelry',
    titleKey: 'npc.jewelry',
    x: SERVICE_POINTS.jewelry.x,
    z: SERVICE_POINTS.jewelry.z,
    color: 0xd79eda,
    radius: 4,
  },
  {
    id: 'courier',
    titleKey: 'npc.courier',
    x: SERVICE_POINTS.courier.x,
    z: SERVICE_POINTS.courier.z,
    color: 0xb2d484,
    radius: 3,
  },
  {
    id: 'neighbor',
    titleKey: 'npc.neighbor',
    x: SERVICE_POINTS.neighbor.x,
    z: SERVICE_POINTS.neighbor.z,
    color: 0xb2d484,
    radius: 3,
  },
  { id: 'exit', titleKey: 'npc.exit', x: 0, z: -86, color: 0x56d8d5, radius: 5 },
  {
    id: 'townhall',
    titleKey: 'npc.townhall',
    x: TOWN_HALL_MARKER.x,
    z: TOWN_HALL_MARKER.z,
    color: 0xf7d774,
    radius: 4.2,
  },
];

export const ACTIVE_MARKER_BY_CHAPTER: Record<number, WorldMarkerDefinition['id']> = {
  1: 'mechanic',
  2: 'scrapyard',
  3: 'market',
  4: 'contact',
  5: 'exit',
};
