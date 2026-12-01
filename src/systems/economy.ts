import type { GameSave } from '../core/types';
import { MARKET_ITEMS } from '../data/items';
import { VEHICLES, vehicleValue } from '../data/vehicles';
import type { ReputationSystem } from './reputation';

export type PurchaseResult = 'bought' | 'not-enough-money' | 'unknown-item';
export type SaleResult =
  | { status: 'sold'; amount: number; vehicleId: string }
  | { status: 'no-vehicle' }
  | { status: 'police-nearby' };

export class EconomySystem {
  constructor(private readonly reputation: ReputationSystem) {}

  buy(save: GameSave, itemId: string): PurchaseResult {
    const item = MARKET_ITEMS.find((candidate) => candidate.id === itemId);
    if (!item) return 'unknown-item';
    if (save.money < item.price) return 'not-enough-money';
    save.money -= item.price;
    save.inventory[item.id] += 1;
    return 'bought';
  }

  deliverGroceries(save: GameSave): boolean {
    if (save.inventory.bread < 1 || save.inventory.soda < 1) return false;
    save.inventory.bread -= 1;
    save.inventory.soda -= 1;
    save.deliveredGroceries = true;
    save.money += 90;
    this.reputation.add(save, 'barrioReputation', 18);
    this.reputation.add(save, 'contactReputation', 5);
    return true;
  }

  sellCurrentVehicle(save: GameSave): SaleResult {
    if (save.heat >= 3) return { status: 'police-nearby' };
    const vehicleId = save.activeVehicleId;
    if (!vehicleId || save.vehicleStatus[vehicleId] !== 'stolen') {
      return { status: 'no-vehicle' };
    }
    const vehicle = VEHICLES.find((candidate) => candidate.id === vehicleId);
    const garageIndex = save.garage.findIndex((entry) => entry.vehicleId === vehicleId);
    if (!vehicle || garageIndex < 0) return { status: 'no-vehicle' };
    const [garageVehicle] = save.garage.splice(garageIndex, 1);
    const amount = vehicleValue(vehicle, garageVehicle.condition, save.heat, save.chapter);
    save.money += amount;
    save.activeVehicleId = null;
    save.vehicleStatus[vehicleId] = 'sold';
    this.reputation.add(save, 'contactReputation', 8);
    this.reputation.add(save, 'barrioReputation', 4);
    return { status: 'sold', amount, vehicleId };
  }
}
