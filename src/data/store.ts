// Where items are kept. The demo keeps them in memory (made-up items, gone on reload);
// the real one (Supabase, behind the login) has the same shape.
import type { Level } from '../three/HouseView';

export type Item = { id: string; name: string; spotId: string; category: string | null; updatedAt: number };
export type ItemEdit = { name?: string; category?: string | null };
// Your own changes to the spots: a pin you dropped (has `pos`), or a new name for a built-in spot (no `pos`).
// `hidden`: its dot stays off even with Dots on (it still shows when it's open or a search finds it).
export type CustomSpot = { id: string; name: string; pos: [number, number, number] | null; level: Level | null; hidden?: boolean };

export interface Store {
  readonly kind: 'demo' | 'real';
  subscribe(cb: (items: Item[]) => void): () => void;
  add(name: string, spotId: string, category?: string | null): Promise<Item>;
  move(id: string, spotId: string): Promise<void>;
  edit(id: string, patch: ItemEdit): Promise<void>;   // rename, or change its category
  remove(id: string): Promise<void>;
  subscribeSpots(cb: (spots: CustomSpot[]) => void): () => void;
  saveSpot(s: CustomSpot): Promise<void>;   // new pin, or a new name
  removeSpot(id: string): Promise<void>;
}

export const newPinId = () => 'pin-' + crypto.randomUUID();

// suggestions for the category picker; you can type any other
export const CATEGORIES = ['Clothes', 'Tools', 'Seasonal', 'Kitchen', 'Bathroom', 'Paperwork', 'Sport', 'Fun'];

const DEMO: [string, string, string | null][] = [
  ['Winter boots', 'shoe-rack', 'Clothes'],
  ['Wellies', 'shoe-rack', 'Clothes'],
  ['Umbrella', 'stair-cupboard', null],
  ['Vacuum bags', 'stair-cupboard', 'Tools'],
  ['Spare light bulbs', 'kitchen-drawers', 'Tools'],
  ['Tea collection', 'kitchen-wall', 'Kitchen'],
  ['Board games', 'tv-bench', 'Fun'],
  ['Plasters', 'mirror-1', 'Bathroom'],
  ['Spare toothbrushes', 'mirror-2', 'Bathroom'],
  ['Hair dryer', 'bath-cabinet', 'Bathroom'],
  ['Reading glasses', 'bedside', null],
  ['Ski jackets', 'wardrobe', 'Clothes'],
  ['Photo albums', 'bookcase', 'Paperwork'],
  ['Christmas lights', 'attic-1', 'Seasonal'],
  ['Disco ball', 'attic-2', 'Fun'],
  ['Summer clothes', 'attic-3', 'Clothes'],
  ['Suitcases', 'attic-4', null],
  ['Bike pump', 'steel-box', 'Sport'],
  ['Picnic blanket', 'crate', 'Seasonal'],
  ['Yoga mat', 'pin-demo-sofa', 'Sport'],
];
const DEMO_SPOTS: CustomSpot[] = [{ id: 'pin-demo-sofa', name: 'Behind the sofa', pos: [10.15, 0.95, -1.8], level: 0 }];

class Subs<T> {
  private subs = new Set<(v: T[]) => void>();
  private get: () => T[];
  constructor(get: () => T[]) { this.get = get; }
  add(cb: (v: T[]) => void) { this.subs.add(cb); cb([...this.get()]); return () => { this.subs.delete(cb); }; }
  emit() { const copy = [...this.get()]; for (const s of this.subs) s(copy); }
}

export class DemoStore implements Store {
  readonly kind = 'demo' as const;
  private items: Item[] = DEMO.map(([name, spotId, category], i) => ({ id: 'd' + i, name, spotId, category, updatedAt: Date.now() - i * 3.6e6 }));
  private spots: CustomSpot[] = [...DEMO_SPOTS];
  private itemSubs = new Subs(() => this.items);
  private spotSubs = new Subs(() => this.spots);
  private n = 0;
  subscribe(cb: (items: Item[]) => void) { return this.itemSubs.add(cb); }
  async add(name: string, spotId: string, category: string | null = null) {
    const it = { id: 'n' + ++this.n, name, spotId, category, updatedAt: Date.now() };
    this.items = [it, ...this.items];
    this.itemSubs.emit();
    return it;
  }
  async move(id: string, spotId: string) { this.change(id, { spotId }); }
  async edit(id: string, patch: ItemEdit) { this.change(id, patch); }
  private change(id: string, p: Partial<Item>) {
    this.items = this.items.map(i => (i.id === id ? { ...i, ...p, updatedAt: Date.now() } : i));
    this.itemSubs.emit();
  }
  async remove(id: string) { this.items = this.items.filter(i => i.id !== id); this.itemSubs.emit(); }
  subscribeSpots(cb: (spots: CustomSpot[]) => void) { return this.spotSubs.add(cb); }
  async saveSpot(s: CustomSpot) { this.spots = [...this.spots.filter(x => x.id !== s.id), s]; this.spotSubs.emit(); }
  async removeSpot(id: string) { this.spots = this.spots.filter(x => x.id !== id); this.spotSubs.emit(); }
}
