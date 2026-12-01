export interface MarketItem {
  id: 'bread' | 'soda' | 'sausage' | 'milk';
  nameKey: string;
  price: number;
}

export const MARKET_ITEMS: MarketItem[] = [
  { id: 'bread', nameKey: 'shop.bread', price: 35 },
  { id: 'soda', nameKey: 'shop.soda', price: 28 },
  { id: 'sausage', nameKey: 'shop.sausage', price: 72 },
  { id: 'milk', nameKey: 'shop.milk', price: 42 },
];
