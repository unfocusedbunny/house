// One-line add: "winter boots → shoe rack" (also ->, =>, > or :). Plain word matching, no AI.
// Words like "in" or "at" don't count, so a search like "boots in shoe rack" never adds anything by accident.
import type { SpotDef } from './spots';
import type { Item } from './store';
import type { Level } from '../three/HouseView';

const SEP = /\s*(?:→|->|=>|>|:)\s*/g;
const STOP = new Set(['the', 'my', 'a', 'an', 'our', 'of', 'to', 'on']);
const FLOOR_WORDS: Record<string, Level> = { upstairs: 1, up: 1, downstairs: 0, ground: 0, down: 0, attic: 2, loft: 2 };

export const words = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));

/** Pulls a "#category" out of what you typed: "ski boots #clothes" -> Clothes. It starts with a letter,
 *  so "Box #3" stays a name. */
export function takeCategory(text: string): { text: string; category: string | null } {
  const m = text.match(/(?:^|\s)#(\p{L}[\p{L}\p{N}-]{0,39})(?=\s|$)/u);
  if (!m) return { text, category: null };
  const c = m[1].replace(/-/g, ' ');
  return { text: text.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), category: c.charAt(0).toUpperCase() + c.slice(1) };
}

/** Splits "item → place". Returns null when there's no place part (yet). */
export function splitAdd(text: string): { item: string; place: string } | null {
  let last: RegExpExecArray | null = null;
  for (const m of text.matchAll(SEP)) last = m as RegExpExecArray;
  if (!last || last.index === undefined) return null;
  const item = text.slice(0, last.index).trim();
  const place = text.slice(last.index + last[0].length).trim();
  if (!item || !place) return null;
  return { item, place };
}

const wordHit = (q: string, w: string) => w === q || (q.length >= 3 && w.startsWith(q)) || (q.length >= 4 && q.startsWith(w) && w.length >= 4);

/** Ranks spots for a typed place. score 1 = every typed word found. */
export function rankSpots(place: string, spots: SpotDef[], levelOf: (id: string) => Level | undefined) {
  const q = words(place);
  const floorHint = q.map(w => FLOOR_WORDS[w]).find(l => l !== undefined);
  const qs = q.filter(w => FLOOR_WORDS[w] === undefined || w === 'attic');
  return spots
    .map(s => {
      const bag = new Set(words([s.label, s.room, ...s.aliases].join(' ')));
      const hits = qs.filter(w => [...bag].some(b => wordHit(w, b))).length;
      let score = qs.length ? hits / qs.length : 0;
      if (floorHint !== undefined) score += levelOf(s.id) === floorHint ? 0.25 : -0.25;
      // exact label wins ties ("attic drawers 2" over "attic drawers 1")
      if (words(s.label).join(' ') === qs.join(' ')) score += 0.5;
      return { spot: s, score };
    })
    .sort((a, b) => b.score - a.score);
}

/** The spot to use without asking, or null if it's not clear. */
export function confidentSpot(ranked: { spot: SpotDef; score: number }[]) {
  const [a, b] = ranked;
  if (!a || a.score < 0.99) return null;
  if (b && b.score >= a.score) return null;   // a tie: ask
  return a.spot;
}

// a thing matches on its name or its category ("clothes" finds everything filed under Clothes)
export function searchItems(query: string, items: Item[]) {
  const q = words(query);
  if (!q.length) return [];
  return items
    .map(it => {
      const w = words(it.name + ' ' + (it.category ?? ''));
      const hits = q.filter(x => w.some(y => wordHit(x, y))).length;
      return { it, score: hits / q.length };
    })
    .filter(r => r.score >= 0.99)
    .map(r => r.it);
}

export function searchSpots(query: string, spots: SpotDef[]) {
  const q = words(query);
  if (!q.length) return [];
  return spots.filter(s => {
    const bag = words([s.label, s.room, ...s.aliases].join(' '));
    return q.every(x => bag.some(y => wordHit(x, y)));
  });
}
