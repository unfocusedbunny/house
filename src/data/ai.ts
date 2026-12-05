// Asking Claude what went where, for a sentence said into the mic (Mimi, Dec 5). The server side is api/dictate.ts,
// which keeps the key. Any trouble (no key yet, no signal, too slow) gives null, and the word rules in parse.ts
// have a go instead, so the mic always works.
import type { SpotDef } from './spots';

export type Understood = { things: string[]; spot: string | null; detail: string; maybe: string[] };

const WAIT = 12_000;   // a slow answer: the word rules are quicker than waiting any longer

export async function askClaude(said: string, spots: SpotDef[], floorOf: (s: SpotDef) => string, token: string): Promise<Understood | null> {
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), WAIT);
  try {
    const res = await fetch('/api/dictate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        said,
        spots: spots.map(s => ({ id: s.id, name: s.label, room: s.room, floor: floorOf(s), also: s.aliases })),
      }),
      signal: stop.signal,
    });
    if (!res.ok) return null;
    const u = (await res.json()) as Understood;
    return Array.isArray(u.things) ? u : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
