// Where items are kept. The demo keeps them in memory (made-up items, gone on reload);
// the real one (Supabase, behind the login) will plug in with the same shape.
export type Item = { id: string; name: string; spotId: string; updatedAt: number };

export interface Store {
  readonly kind: 'demo' | 'real';
  subscribe(cb: (items: Item[]) => void): () => void;
  add(name: string, spotId: string): Promise<Item>;
  move(id: string, spotId: string): Promise<void>;
  remove(id: string): Promise<void>;
}

const DEMO: [string, string][] = [
  ['Winter boots', 'shoe-rack'],
  ['Wellies', 'shoe-rack'],
  ['Umbrella', 'stair-cupboard'],
  ['Vacuum bags', 'stair-cupboard'],
  ['Spare light bulbs', 'kitchen-drawers'],
  ['Tea collection', 'kitchen-wall'],
  ['Board games', 'tv-bench'],
  ['Plasters', 'mirror-1'],
  ['Spare toothbrushes', 'mirror-2'],
  ['Hair dryer', 'bath-cabinet'],
  ['Reading glasses', 'bedside'],
  ['Photo albums', 'bookcase'],
  ['Christmas lights', 'attic-1'],
  ['Disco ball', 'attic-2'],
  ['Summer clothes', 'attic-3'],
  ['Suitcases', 'attic-4'],
  ['Bike pump', 'steel-box'],
  ['Picnic blanket', 'crate'],
];

export class DemoStore implements Store {
  readonly kind = 'demo' as const;
  private items: Item[] = DEMO.map(([name, spotId], i) => ({ id: 'd' + i, name, spotId, updatedAt: Date.now() - i * 3.6e6 }));
  private subs = new Set<(items: Item[]) => void>();
  private n = 0;
  private emit() { const copy = [...this.items]; for (const s of this.subs) s(copy); }
  subscribe(cb: (items: Item[]) => void) { this.subs.add(cb); cb([...this.items]); return () => { this.subs.delete(cb); }; }
  async add(name: string, spotId: string) {
    const it = { id: 'n' + ++this.n, name, spotId, updatedAt: Date.now() };
    this.items = [it, ...this.items];
    this.emit();
    return it;
  }
  async move(id: string, spotId: string) {
    this.items = this.items.map(i => (i.id === id ? { ...i, spotId, updatedAt: Date.now() } : i));
    this.emit();
  }
  async remove(id: string) { this.items = this.items.filter(i => i.id !== id); this.emit(); }
}
