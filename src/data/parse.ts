// One-line add: "winter boots → shoe rack" (also ->, =>, > or :). Plain word matching, no AI.
// Words like "in" or "at" don't count, so a search like "boots in shoe rack" never adds anything by accident.
import type { SpotDef } from './spots';
import type { Item } from './store';
import type { Level } from '../three/HouseView';

const SEP = /\s*(?:→|->|=>|>|:)\s*/g;
// little words that never decide a match, so a plain question works: "where are my boots?" looks for "boots"
const STOP = new Set(['the', 'my', 'a', 'an', 'our', 'of', 'to', 'on', 'in', 'at', 'where', 'wheres', 'is', 'are', 'was', 'were',
  'did', 'do', 'does', 'i', 'we', 'me', 'it', 'its', 'put', 'find', 'what', 'whats', 'have', 'some', 'any', 'for']);
// (as words() gives them back: "upstairs" comes out as "upstair")
const FLOOR_WORDS: Record<string, Level> = { upstair: 1, up: 1, downstair: 0, ground: 0, down: 0, attic: 2, loft: 2 };

// one word, one form: "boots" = "boot", "batteries" = "battery", "glasses" = "glass" (plain rules, no dictionary).
// "cookie" and "cookies" both come out as "cooky": odd to look at, but they match.
const stem = (w: string) =>
  w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y'
    : w.length > 4 && w.endsWith('ie') ? w.slice(0, -2) + 'y'
    : w.length > 4 && /(ss|x|z|ch|sh)es$/.test(w) ? w.slice(0, -2)
      : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') ? w.slice(0, -1)
        : w;
// Each emoji counts as a word of its own (Mimi, Dec 4: emoji in names), so 🎄 finds "🎄 Decorations". Skin tones and
// the little emoji/text switch characters don't count, so 👍🏽 finds 👍.
const EMOJI = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}/gu;   // (flags are two regional letters)
const clean = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(EMOJI, ' $& ')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator} ]+/gu, ' ').split(/\s+/).filter(Boolean);
// letters in any language, and emoji; other symbols drop out. Accents don't count, so "Kuche" finds "Küche"
export const words = (s: string) => clean(s).filter(w => !STOP.has(w)).map(stem);

/** What you typed, minus a question round it: "where did I put the tape measure" -> "tape measure". */
export function thingName(text: string) {
  const all = text.trim().replace(/[?!.]+$/, '').split(/\s+/);
  let i = 0;
  while (i < all.length - 1 && STOP.has(clean(all[i])[0] ?? '')) i++;
  return all.slice(i).join(' ');
}

/** Pulls a "#category" out of what you typed: "ski boots #clothes" -> Clothes. It starts with a letter,
 *  so "Box #3" stays a name. */
export function takeCategory(text: string): { text: string; category: string | null } {
  const m = text.match(/(?:^|\s)#(\p{L}[\p{L}\p{N}-]{0,39})(?=\s|$)/u);
  if (!m) return { text, category: null };
  const c = m[1].replace(/-/g, ' ');
  return { text: text.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), category: c.charAt(0).toUpperCase() + c.slice(1) };
}

/** Splits "item → place". Returns null when there's no place part (yet); with `open`, "item →" counts too
 *  (place ''), so you can pick the place from a list. */
export function splitAdd(text: string, open = false): { item: string; place: string } | null {
  let last: RegExpExecArray | null = null;
  for (const m of text.matchAll(SEP)) last = m as RegExpExecArray;
  if (!last || last.index === undefined) return null;
  const item = text.slice(0, last.index).trim();
  const place = text.slice(last.index + last[0].length).trim();
  if (!item || (!place && !(open && /(?:→|->|=>)\s*$/.test(text)))) return null;
  return { item, place };
}

const wordHit = (q: string, w: string) => w === q || (q.length >= 3 && w.startsWith(q)) || (q.length >= 4 && q.startsWith(w) && w.length >= 4);

// typos: one letter wrong, missing, extra or swapped ("sissors", "wardobe"); two in long words.
// Short words never count as typos of each other ("boot" is not "book").
function near(a: string, b: string) {
  if (a.length < 5 || b.length < 5) return false;
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max) return false;
  // edit distance with swaps (Damerau), stopping early once it's clearly too far
  let pp: number[] = [], p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, pp[j - 2] + 1);
      c.push(d); best = Math.min(best, d);
    }
    if (best > max) return false;
    pp = p; p = c;
  }
  return p[b.length] <= max;
}
// how well one typed word matches a bag of words: 1 = the word (or the start of it), 0.8 = a typo away, 0 = no
const wordScore = (q: string, bag: string[]) => (bag.some(w => wordHit(q, w)) ? 1 : bag.some(w => near(q, w)) ? 0.8 : 0);
/** 0..1: how much of what you typed is found in the bag (each word counts once; typos count a bit less) */
const matchScore = (q: string[], bag: string[]) => (q.length ? q.reduce((a, w) => a + wordScore(w, bag), 0) / q.length : 0);

/** Ranks spots for a typed place. score 1 = every typed word found. */
export function rankSpots(place: string, spots: SpotDef[], levelOf: (id: string) => Level | undefined) {
  const q = words(place);
  const floorHint = q.map(w => FLOOR_WORDS[w]).find(l => l !== undefined);
  const qs = q.filter(w => FLOOR_WORDS[w] === undefined || w === 'attic');
  return spots
    .map(s => {
      const bag = words([s.label, s.room, ...s.aliases].join(' '));
      let score = matchScore(qs, bag);
      if (floorHint !== undefined) score += levelOf(s.id) === floorHint ? 0.25 : -0.25;
      // exact label wins ties ("attic drawers 2" over "attic drawers 1")
      if (words(s.label).join(' ') === qs.join(' ')) score += 0.5;
      return { spot: s, score };
    })
    .sort((a, b) => b.score - a.score);
}

/** The spot to use without asking (or, after a typo, the one it most likely means), or null if it's not clear. */
export function confidentSpot(ranked: { spot: SpotDef; score: number }[]) {
  const [a, b] = ranked;
  if (!a || a.score < 0.75) return null;
  if (b && b.score >= a.score - (a.score < 0.99 ? 0.15 : 0)) return null;   // a tie (or nearly, after a typo): ask
  return a.spot;
}

// what a thing can be found by: its name, its category, and who has it if it's lent out ("anna", "lent")
const bagOf = (it: Item) => words(it.name + ' ' + (it.category ?? '') + (it.lentTo ? ' lent lend borrowed ' + it.lentTo : ''));
// a thing matches on its name or its category ("clothes" finds everything filed under Clothes).
// Best first: every word found, typos count a bit less. Nothing has every word? Then the ones with at least half
// of them, marked `partly` ("winter coat" shows Winter boots, but still offers to add a winter coat).
export function findItems(query: string, items: Item[]): { found: Item[]; partly: boolean } {
  const q = words(query);
  if (!q.length) return { found: [], partly: false };
  const scored = items.map(it => { const bag = bagOf(it); return { it, bag, score: matchScore(q, bag) }; });
  const all = scored.filter(r => r.score >= 0.79 && q.every(w => wordScore(w, r.bag) > 0));
  const exact = all.filter(r => r.score >= 0.99);   // spelled right: the typo guesses aren't needed
  const pick = exact.length ? exact : all.length ? all : q.length > 1 ? scored.filter(r => r.score >= 0.5) : [];
  return { found: pick.sort((a, b) => b.score - a.score).map(r => r.it), partly: !all.length && pick.length > 0 };
}
export const searchItems = (query: string, items: Item[]) => findItems(query, items).found;

export function searchSpots(query: string, spots: SpotDef[]) {
  const q = words(query);
  if (!q.length) return [];
  return spots
    .map(s => { const bag = words([s.label, s.room, ...s.aliases].join(' ')); return { s, ok: q.every(w => wordScore(w, bag) > 0), score: matchScore(q, bag) }; })
    .filter((r, _, all) => r.ok && (r.score >= 0.99 || !all.some(x => x.ok && x.score >= 0.99)))
    .sort((a, b) => b.score - a.score)
    .map(r => r.s);
}

/** Two names for the same thing? ("Winter boots" and "winter boot") */
export const sameName = (a: string, b: string) => words(a).join(' ') === words(b).join(' ') && words(a).length > 0;

// ---------- saying it out loud (Mimi, Dec 4) ----------
// The mic turns what you said into text; this works out what went where, any old way you put it:
// "I put the winter boots away in the upstairs wardrobe", "gloves, scarf and hat in the wardrobe",
// "the drill goes in the stair cupboard". Plain word rules, no AI: the place is the part after a little word like
// "in" or "on" that best matches a spot; the things are what comes before it, split at commas and "and".
// It never saves by itself: the app shows what it understood first, to fix with a tap.
// (An AI step could slot in here later: same input, same answer, for the sentences these rules get wrong.)
const PLACE_WORD = /\b(?:in front of|on top of|next to|in|into|inside|on|onto|under|underneath|beneath|behind|beside|at|to|by)\b/gi;
const FILLER = new Set(['ok', 'okay', 'so', 'um', 'umm', 'uh', 'erm', 'alright', 'and', 'then', 'also', 'just', 'now', 'oh']);
const WHO = new Set(['i', "i've", 'ive', "i'm", 'im', "i'll", 'ill', "i'd", 'we', "we've", 'weve', "we're", "we'll", 'you', "you've"]);
const AUX = new Set(['have', 'has', 'had', 'just', 'already', 'also', 'will', 'did', 'went', 'and', 'finally']);
const VERB = new Set(['put', 'puts', 'putting', 'placed', 'place', 'placing', 'left', 'leave', 'leaving', 'stored', 'store', 'storing',
  'moved', 'move', 'moving', 'stuck', 'stick', 'hung', 'hang', 'hanging', 'dropped', 'drop', 'kept', 'keep', 'stashed', 'stash',
  'tucked', 'tuck', 'threw', 'throw', 'popped', 'pop', 'brought', 'bring', 'took', 'take', 'filed', 'file', 'packed', 'pack']);
// starting straight with one of these is fine ("put the drill in…"); "left" only counts after "I" ("left shoe" stays)
const START_VERB = new Set(['put', 'place', 'move', 'store', 'stash', 'stick', 'keep', 'hang', 'tuck', 'pop', 'drop', 'file', 'pack']);
const ARTICLE = new Set(['the', 'my', 'our', 'a', 'an', 'some', 'his', 'her', 'their', 'your', 'this', 'these', 'those', 'that', 'both']);
const TAIL = new Set(['away', 'back', 'there', 'here', 'now', 'is', 'are', 'was', 'were', 'go', 'goes', 'went', 'belong', 'belongs', 'live', 'lives',
  'stay', 'stays', 'again', 'too', 'just', 'safely', 'please']);

// "attic drawers two" = "attic drawers 2"
const NUM: Record<string, string> = { one: '1', first: '1', two: '2', second: '2', three: '3', third: '3', four: '4', fourth: '4' };
const digits = (s: string) => s.replace(/\b(one|first|two|second|three|third|four|fourth)\b/gi, m => NUM[m.toLowerCase()]);

const BACK = new Set(['away', 'back']);   // "put away the boots", "put back my keys"
const low = (w: string) => w.toLowerCase().replace(/[.,!?;:]+$/, '');
function tidyThing(s: string, first: boolean) {
  const w = s.trim().split(/\s+/).filter(Boolean);
  const drop = (set: Set<string>) => { let n = 0; while (w.length > 1 && set.has(low(w[0]))) { w.shift(); n++; } return n; };
  if (first) {
    drop(FILLER);
    // "put the drill…" starts with a verb, "stick blender" doesn't: only a verb with "the", "my"… after it goes
    if (drop(WHO)) { drop(AUX); drop(VERB); drop(BACK); } else if (w.length > 2 && START_VERB.has(low(w[0])) && (ARTICLE.has(low(w[1])) || BACK.has(low(w[1])))) { w.shift(); drop(BACK); }
  }
  drop(ARTICLE);
  while (w.length > 1 && TAIL.has(low(w[w.length - 1]))) w.pop();
  return w.join(' ').replace(/^[,.;:\s]+|[,.;:\s]+$/g, '');
}
const splitThings = (s: string) =>
  s.split(/\s*[,;]\s*|\s+(?:and also|and then|and|plus|as well as|&)\s+/i).map((t, i) => tidyThing(t, i === 0)).filter(t => words(t).length);

export type Heard = { said: string; things: string[]; place: string; spot: SpotDef | null; ranked: { spot: SpotDef; score: number }[] };

/** What a spoken (or typed) sentence puts where. `spot` is null when the place isn't clear: then ask, best guesses first. */
export function hear(said: string, spots: SpotDef[], levelOf: (id: string) => Level | undefined): Heard {
  const text = said.replace(/[’‘]/g, "'").replace(/[.!?\s]+$/, '').trim();
  const typed = splitAdd(text);   // "boots → wardrobe" works here too
  const cands = typed ? [{ thing: typed.item, place: typed.place }]
    : [...text.matchAll(PLACE_WORD)].map(m => ({ thing: text.slice(0, m.index), place: text.slice(m.index! + m[0].length) }));
  let best: (Heard & { score: number }) | null = null;
  for (const c of cands) {
    const things = splitThings(c.thing);
    if (!things.length || !words(c.place).length) continue;
    const ranked = rankSpots(digits(c.place), spots, levelOf);
    const spot = confidentSpot(ranked);
    // a clear spot beats a vague one; on a tie the earlier split wins ("hat on the shelf in the guest room")
    const score = (spot ? 2 : 0) + (ranked[0]?.score ?? 0);
    if (!best || score > best.score + 1e-6) best = { said, things, place: c.place.trim(), spot, ranked, score };
  }
  if (!best) return { said, things: splitThings(text), place: '', spot: null, ranked: [] };
  return { said: best.said, things: best.things, place: best.place, spot: best.spot, ranked: best.ranked };
}

/** Things you already have that a spoken name could mean: the same name, or (when it's the only one) a closer
 *  description of it ("boots" when there's only Winter boots). */
export function sameThings(name: string, items: Item[]): { twin: Item | null; options: Item[] } {
  const twin = items.find(i => sameName(i.name, name)) ?? null;
  if (twin) return { twin, options: [twin] };
  const f = findItems(name, items);
  return { twin: null, options: f.partly ? [] : f.found.slice(0, 3) };
}
