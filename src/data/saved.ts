// Your list as it was the last time it loaded, kept on this device so finding things works with no signal
// (the cellar, the attic, a train). Only for people who are logged in; logging out wipes it.
// It's look-only: adding and moving wait until there's signal again, so nothing clashes with the other phone.
import type { CustomSpot, Item, Store } from './store';

const KEY = 'ow-saved-list';
export type Saved = { userId: string; email: string; at: number; items: Item[]; spots: CustomSpot[]; people: [string, string][] };

export function readSaved(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return s?.v === 1 && Array.isArray(s.items) && Array.isArray(s.spots) ? s : null;
  } catch { return null; }
}
export function writeSaved(s: Saved) { try { localStorage.setItem(KEY, JSON.stringify({ v: 1, ...s })); } catch { /* full or private mode: no saved copy */ } }
export function clearSaved() { try { localStorage.removeItem(KEY); } catch { /* fine */ } }

export const OFFLINE = 'No signal: finding works, but adding and moving wait until you’re back online.';

export class SavedStore implements Store {
  readonly kind = 'saved' as const;
  readonly details = false;
  readonly saved: Saved;
  private names: Map<string, string>;
  constructor(saved: Saved) { this.saved = saved; this.names = new Map(saved.people); }
  subscribe(cb: (items: Item[]) => void) { cb([...this.saved.items]); return () => {}; }
  subscribeSpots(cb: (spots: CustomSpot[]) => void) { cb([...this.saved.spots]); return () => {}; }
  who(id: string | null | undefined) { return !id ? null : id === this.saved.userId ? 'you' : this.names.get(id) ?? null; }
  private no(): Promise<never> { return Promise.reject(new Error(OFFLINE)); }
  add(): Promise<Item> { return this.no(); }
  move() { return this.no(); }
  edit() { return this.no(); }
  remove() { return this.no(); }
  restore() { return this.no(); }
  lend() { return this.no(); }
  saveSpot() { return this.no(); }
  removeSpot() { return this.no(); }
}
