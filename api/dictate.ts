// The AI step for saying where you put things (Mimi, Dec 5). The phone hears a sentence like "I'm putting my
// underwear into the drawer, it's in the third section of the wardrobe in the master bedroom, drawer number 2 from
// the top"; this asks Claude what went where and sends back the things, the spot and the exact place inside it.
// The app still shows its "Is this right?" card before anything is saved, and when this can't answer (no key yet,
// no signal, a hiccup) the plain word rules in src/data/parse.ts have a go instead.
//
// The Claude API key lives only here, on the server (Vercel environment variable ANTHROPIC_API_KEY), and only the
// two of us can use it: the app sends the Supabase login with each request, and the database says if it's a member.
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';

// the same public address and publishable key as src/data/supa.ts: the database rules decide who's a member
const SUPA_URL = 'https://jjnozkalnmfxsycazcsl.supabase.co';
const SUPA_KEY = 'sb_publishable_ZymGv8XvfuM9aHBGvkFhsA_4SVsv5l-';
// Claude Opus 5.5 at low effort: about 1-2 cents a sentence. 'claude-haiku-5-5' is the cheaper, quicker one
// (no server-side fallback there: take the `fallbacks` lines out too if you switch).
const MODEL = 'claude-opus-5-5';

type SpotIn = { id: string; name: string; room?: string; floor?: string; also?: string[] };
export type Understood = { things: string[]; spot: string | null; detail: string; maybe: string[] };

const SYSTEM = `You work out what someone put away where, in their own house. They said one sentence into their phone, so speech recognition may have misheard a word or two, and they talk the way people talk.

Answer with:
- things: each thing they put there, as a short name they'd write on a label ("Underwear", "Winter boots", "Phone charger"). First letter capital, no "my" or "the". Split lists ("gloves, scarf and hat" is three things). The place is never a thing.
- spot: the id of the storage spot they mean, from the list. Use the furniture, room and floor they name ("master bedroom" is the Bedroom, "upstairs" means the upstairs floor). If no spot fits, or two fit equally well, use "" and put the likely ones in maybe.
- detail: where exactly inside that spot, if they said it: section, shelf, drawer, side, box, bag. Short and plain, numbers as digits, like "Section 3, drawer 2 from the top" or "Top shelf, left". "" if they didn't say. Don't repeat the spot's own name.
- maybe: when spot is "", up to 3 likely spot ids, best first. Otherwise [].

Only use ids from the list.`;

const SCHEMA = {
  type: 'object',
  properties: {
    things: { type: 'array', items: { type: 'string' } },
    spot: { type: 'string' },
    detail: { type: 'string' },
    maybe: { type: 'array', items: { type: 'string' } },
  },
  required: ['things', 'spot', 'detail', 'maybe'],
  additionalProperties: false,
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The spot list as Claude reads it: one line each, "wardrobe: Wardrobe (Bedroom, upstairs; also: closet, clothes)". */
function spotLines(spots: SpotIn[]) {
  return spots.map(s => {
    const where = [text(s.room, 40), text(s.floor, 20)].filter(Boolean).join(', ');
    const also = (Array.isArray(s.also) ? s.also : []).map(a => text(a, 40)).filter(Boolean).slice(0, 8);
    return `${s.id}: ${s.name}${where || also.length ? ` (${where}${where && also.length ? '; ' : ''}${also.length ? 'also: ' + also.join(', ') : ''})` : ''}`;
  }).join('\n');
}

/** Claude's answer, made safe: only ids from the list, short names, nothing odd. */
function tidy(raw: unknown, ids: Set<string>): Understood | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const things = (Array.isArray(r.things) ? r.things : []).map(t => text(t, 80)).filter(Boolean).slice(0, 12);
  const spot = typeof r.spot === 'string' && ids.has(r.spot) ? r.spot : null;
  const maybe = (Array.isArray(r.maybe) ? r.maybe : []).filter((m): m is string => typeof m === 'string' && ids.has(m) && m !== spot);
  return { things, spot, detail: text(r.detail, 120), maybe: [...new Set(maybe)].slice(0, 3) };
}

/** Logged in, and on the members list (supabase/02_members.sql)? */
async function member(token: string) {
  const db = createClient(SUPA_URL, SUPA_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return false;
  const ok = await db.rpc('is_member');
  return ok.data === true;
}

export default {
  async fetch(req: Request) {
    if (req.method !== 'POST') return json({ error: 'post-only' }, 405);
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json({ error: 'login' }, 401);
    if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'no-key' }, 503);

    let body: { said?: unknown; spots?: unknown };
    try { const b: unknown = await req.json(); body = b && typeof b === 'object' ? b : {}; } catch { return json({ error: 'bad-request' }, 400); }
    const said = text(body.said, 600);
    const spots = (Array.isArray(body.spots) ? body.spots : [])
      .filter((s): s is SpotIn => !!s && typeof s === 'object' && /^[\w-]{1,80}$/.test(String((s as SpotIn).id)) && typeof (s as SpotIn).name === 'string')
      .slice(0, 150)
      .map(s => ({ ...s, name: text(s.name, 60) }));
    if (!said || !spots.length) return json({ error: 'bad-request' }, 400);

    try { if (!(await member(token))) return json({ error: 'login' }, 401); } catch { return json({ error: 'login-check' }, 502); }

    // (the app stops waiting after 12 s, so this gives up just before: no paying for answers nobody sees)
    const client = new Anthropic({ timeout: 11_000, maxRetries: 0 });
    try {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        // if a safety check ever turns a sentence down, another Claude model answers instead
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content: `<spots>\n${spotLines(spots)}\n</spots>\n\n<said>${said}</said>` }],
      });
      if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return json({ error: res.stop_reason }, 502);
      // the last text: if a safety check turned the sentence down halfway, the fallback model's answer comes after
      const out = res.content.findLast(b => b.type === 'text');
      const heard = out && out.type === 'text' ? tidy(JSON.parse(out.text), new Set(spots.map(s => s.id))) : null;
      if (!heard) return json({ error: 'empty' }, 502);
      return json(heard);
    } catch (e) {
      // (the key and the sentence never go in the log, only what kind of trouble it was)
      const kind = e instanceof Anthropic.AuthenticationError ? 'bad-key'
        : e instanceof Anthropic.RateLimitError ? 'busy'
          : e instanceof Anthropic.APIConnectionTimeoutError ? 'slow'
            : e instanceof Anthropic.APIError ? `api-${e.status ?? '?'}`
              : e instanceof SyntaxError ? 'bad-json' : 'other';
      console.error('dictate:', kind, e instanceof Anthropic.APIError ? `request ${e.requestID ?? '?'}` : '');
      return json({ error: kind }, 502);
    }
  },
};
