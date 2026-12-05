// Where items are kept. The demo keeps them in memory (made-up items, gone on reload);
// the real one (Supabase, behind the login) has the same shape.
import type { Level } from '../three/HouseView';

export type Item = {
  id: string; name: string; spotId: string; category: string | null; updatedAt: number;
  // who put it where it is now, when, and the spot it came from (none: it was added there). Needs 05_moved_and_lent.sql.
  movedAt?: number | null; movedBy?: string | null; movedFrom?: string | null;
  lentTo?: string | null; lentAt?: number | null;   // lent out: who has it, since when (its spot is where it goes back)
  detail?: string | null;   // where exactly inside the spot: "Section 3, drawer 2 from the top". Needs 06_exact_place.sql.
};
export type ItemEdit = { name?: string; category?: string | null; detail?: string | null };
// Your own changes to the spots: a pin you dropped (has `pos`), or a new name for a built-in spot (no `pos`).
// `hidden`: its dot stays off even with Dots on (it still shows when it's open or a search finds it).
export type CustomSpot = { id: string; name: string; pos: [number, number, number] | null; level: Level | null; hidden?: boolean };

export interface Store {
  readonly kind: 'demo' | 'real' | 'saved';   // saved: the copy on this device, for when there's no signal (saved.ts)
  readonly details: boolean;   // can keep where exactly a thing is in its spot (06_exact_place.sql was run)
  subscribe(cb: (items: Item[]) => void): () => void;
  add(name: string, spotId: string, category?: string | null, detail?: string | null): Promise<Item>;
  // detail: where exactly in the new spot; left out, a thing that changes spot loses its old one
  move(id: string, spotId: string, detail?: string | null): Promise<void>;
  edit(id: string, patch: ItemEdit): Promise<void>;   // rename, or change its category
  remove(id: string): Promise<void>;
  // Undo of a delete: the same thing back, with its id, category and who has it if it's lent out (code review, Dec 5)
  restore(it: Item): Promise<void>;
  lend(id: string, to: string | null): Promise<void>;   // null: you got it back
  subscribeSpots(cb: (spots: CustomSpot[]) => void): () => void;
  saveSpot(s: CustomSpot): Promise<void>;   // new pin, or a new name
  removeSpot(id: string): Promise<void>;
  who(id: string | null | undefined): string | null;   // "you", the other person's name, or null if it's not known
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
// a few things moved lately (hours ago, from which spot), so the demo shows who moved what
const DEMO_MOVES: Record<string, [number, string]> = {
  'Winter boots': [3, 'stair-cupboard'],
  'Reading glasses': [26, 'tv-bench'],
  'Yoga mat': [50, 'bookcase'],
};
// and a couple lent out (to whom, days ago)
const DEMO_LENT: Record<string, [string, number]> = {
  'Picnic blanket': ['Anna', 6],
  'Board games': ['the neighbours', 2],
};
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
  readonly details = true;
  // the sample things were put away by Mimi over the last few days; what you add or move in the demo is "you"
  private items: Item[] = DEMO.map(([name, spotId, category], i) => {
    const mv = DEMO_MOVES[name], at = Date.now() - (mv ? mv[0] : 30 + i * 7) * 3.6e6;
    const lent = DEMO_LENT[name];
    return { id: 'd' + i, name, spotId, category, updatedAt: at, movedAt: at, movedBy: 'mimi', movedFrom: mv?.[1] ?? null,
      lentTo: lent?.[0] ?? null, lentAt: lent ? Date.now() - lent[1] * 864e5 : null };
  }).sort((a, b) => b.updatedAt - a.updatedAt);
  private spots: CustomSpot[] = [...DEMO_SPOTS];
  private itemSubs = new Subs(() => this.items);
  private spotSubs = new Subs(() => this.spots);
  private n = 0;
  subscribe(cb: (items: Item[]) => void) { return this.itemSubs.add(cb); }
  async add(name: string, spotId: string, category: string | null = null, detail: string | null = null) {
    const it: Item = { id: 'n' + ++this.n, name, spotId, category, detail, updatedAt: Date.now(), movedAt: Date.now(), movedBy: 'you', movedFrom: null };
    this.items = [it, ...this.items];
    this.itemSubs.emit();
    return it;
  }
  async move(id: string, spotId: string, detail?: string | null) {
    const it = this.items.find(i => i.id === id);
    if (!it) return;
    if (it.spotId !== spotId) this.change(id, { spotId, movedAt: Date.now(), movedBy: 'you', movedFrom: it.spotId, detail: detail ?? null });
    else if (detail !== undefined && detail !== (it.detail ?? null)) this.change(id, { detail });
  }
  async edit(id: string, patch: ItemEdit) { this.change(id, patch); }
  async lend(id: string, to: string | null) { this.change(id, { lentTo: to, lentAt: to ? Date.now() : null }); }
  private change(id: string, p: Partial<Item>) {
    this.items = this.items.map(i => (i.id === id ? { ...i, ...p, updatedAt: Date.now() } : i)).sort((a, b) => b.updatedAt - a.updatedAt);
    this.itemSubs.emit();
  }
  async remove(id: string) { this.items = this.items.filter(i => i.id !== id); this.itemSubs.emit(); }
  async restore(it: Item) { this.items = [it, ...this.items.filter(i => i.id !== it.id)].sort((a, b) => b.updatedAt - a.updatedAt); this.itemSubs.emit(); }
  subscribeSpots(cb: (spots: CustomSpot[]) => void) { return this.spotSubs.add(cb); }
  async saveSpot(s: CustomSpot) { this.spots = [...this.spots.filter(x => x.id !== s.id), s]; this.spotSubs.emit(); }
  async removeSpot(id: string) { this.spots = this.spots.filter(x => x.id !== id); this.spotSubs.emit(); }
  who(id: string | null | undefined) { return id === 'you' ? 'you' : id === 'mimi' ? 'Mimi' : null; }
}
