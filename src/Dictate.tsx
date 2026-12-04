// Saying where you put something (Mimi, Dec 4): tap the mic, say "gloves, scarf and hat in the upstairs wardrobe",
// check what it understood, tap Save. The browser does the listening (its own speech recognition, free, no key);
// src/data/parse.ts works out what went where. Nothing is saved until you tap Save.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { SpotDef } from './data/spots';
import type { Item } from './data/store';
import { hear, sameThings } from './data/parse';
import type { Level } from './three/HouseView';
import { Ico } from './Controls';

// ---------- the listening ----------
type Rec = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
const Ctor = () => {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
/** The browser can listen (Chrome, Edge, Safari on iPhone and Mac; not Firefox). */
export const canDictate = () => typeof window !== 'undefined' && !!Ctor();

type Heard = { text: string; done: boolean; error: string | null };
/** One go at listening. Made straight from the tap (an iPhone only lets a page listen right after a tap). */
let ids = 0;
export class Listener {
  readonly id = ++ids;
  private rec: Rec | null = null;
  private subs = new Set<() => void>();
  state: Heard = { text: '', done: false, error: null };
  constructor() {
    const C = Ctor();
    if (!C) { this.state = { text: '', done: true, error: 'not-supported' }; return; }
    const r = new C();
    // the word rules are English; a phone set to German or Spanish would otherwise hear German or Spanish
    r.lang = /^en\b/i.test(navigator.language) ? navigator.language : 'en-GB';
    r.interimResults = true;     // the words show up while you speak
    r.continuous = false;        // one sentence: it stops by itself when you pause
    r.maxAlternatives = 1;
    r.onresult = e => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      this.set({ text: text.trim() });
    };
    r.onerror = e => { if (e.error !== 'aborted') this.set({ error: e.error }); };
    r.onend = () => this.set({ done: true });
    this.rec = r;
    try { r.start(); } catch { this.set({ done: true, error: 'start' }); }
  }
  private set(p: Partial<Heard>) { this.state = { ...this.state, ...p }; this.subs.forEach(f => f()); }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  /** "Done": stop listening and use what it heard so far. */
  finish() { try { this.rec?.stop(); } catch { this.set({ done: true }); } }
  cancel() { if (!this.rec) return; this.rec.onend = null; this.rec.onresult = null; try { this.rec.abort(); } catch { /* gone already */ } this.rec = null; }
}
const PROBLEM: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in the browser’s settings, then try again.',
  'service-not-allowed': 'This browser won’t listen here. On an iPhone, check that Siri and dictation are on.',
  'audio-capture': 'No microphone found.',
  'network': 'Listening needs signal.',
  'no-speech': 'Didn’t hear anything.',
};

// ---------- the card ----------
type Line = { key: number; name: string; use: string | null };   // use: an item's id to move it, 'new', or null = the best guess
export type Saved = { name: string; move: Item | null };
let keys = 0;

export function DictateCard(p: {
  listener: Listener; again: () => Listener | null;
  spots: SpotDef[]; items: Item[]; levelOf: (id: string) => Level | undefined; placeOf: (s: SpotDef) => string;
  onSave: (lines: Saved[], spotId: string) => void; onCancel: () => void;
}) {
  const [listener, setListener] = useState(p.listener);
  const heard = useSyncExternalStore(listener.subscribe, () => listener.state);
  const [lines, setLines] = useState<Line[] | null>(null);   // null while listening
  const [sid, setSid] = useState<string | null>(null);
  const [ranked, setRanked] = useState<SpotDef[]>([]);
  const [said, setSaid] = useState('');

  // when it stops listening: work out what you said
  useEffect(() => {
    if (!heard.done || lines || !heard.text) return;
    const h = hear(heard.text, p.spots, p.levelOf);
    setSaid(heard.text);
    setLines(h.things.map(name => ({ key: ++keys, name: name.charAt(0).toUpperCase() + name.slice(1), use: null })));
    setSid(h.spot?.id ?? null);
    setRanked(h.ranked.filter(r => r.score > 0).slice(0, 4).map(r => r.spot));
  }, [heard, lines, p.spots, p.levelOf]);
  useEffect(() => () => listener.cancel(), [listener]);   // closing the card stops the mic

  const tryAgain = () => { const l = p.again(); if (!l) return; setLines(null); setSid(null); setRanked([]); setListener(l); };
  // (a spot deleted meanwhile, maybe on the other phone, counts as not picked)
  const spot = sid ? p.spots.find(s => s.id === sid) : undefined;
  const at = spot ? spot.id : null;
  // the spots by floor and room, for the "Goes in" list
  const { spots, placeOf } = p;
  const groups = useMemo(() => {
    const g = new Map<string, SpotDef[]>();
    for (const s of spots) { const k = placeOf(s); g.set(k, [...(g.get(k) ?? []), s]); }
    return [...g];
  }, [spots, placeOf]);

  const lineInfo = (l: Line) => {
    const { twin, options } = sameThings(l.name, p.items);
    const use = l.use ?? (twin ? twin.id : 'new');
    return { options, move: use === 'new' ? null : options.find(o => o.id === use) ?? null };
  };
  const ready = (lines ?? []).filter(l => l.name.trim());
  const save = () => { if (at && ready.length) p.onSave(ready.map(l => ({ name: l.name.trim(), move: lineInfo(l).move })), at); };
  const edit = (key: number, patch: Partial<Line>) => setLines(ls => ls!.map(l => (l.key === key ? { ...l, ...patch } : l)));

  const listening = !lines;
  const failed = listening && heard.done && !heard.text;
  return (
    <section className="card glass dictate" aria-label="Say where you put it">
      <div className="grab" aria-hidden="true" />
      <div className="head">
        <div>
          <h2>{listening ? (failed ? 'Didn’t catch that' : 'Listening…') : 'Is this right?'}</h2>
          <p className="sub">{listening ? 'Say it like: winter boots in the upstairs wardrobe' : <>You said: <q>{said}</q></>}</p>
        </div>
        <div className="tools"><button className="iconbtn" aria-label="Cancel" onClick={p.onCancel}><Ico n="x" /></button></div>
      </div>

      {listening ? (
        <>
          {failed
            ? <p className="hint" role="alert">{PROBLEM[heard.error ?? 'no-speech'] ?? 'Something went wrong while listening.'}</p>
            : <p className={`live${heard.text ? '' : ' wait'}`} aria-live="polite"><MicIcon />{heard.text || 'Go ahead, I’m listening'}</p>}
          <div className="row-btns">
            <button className="link" onClick={p.onCancel}>Cancel</button>
            {failed
              ? <button className="pill" onClick={tryAgain}><MicIcon />Try again</button>
              : <button className="pill" onClick={() => listener.finish()}>Done</button>}
          </div>
        </>
      ) : (
        <form className="editor heard" onSubmit={e => { e.preventDefault(); save(); }}>
          <ul className="said">
            {lines!.map(l => {
              const { options, move } = lineInfo(l);
              const there = move && move.spotId === at;
              return (
                <li key={l.key}>
                  <div className="line">
                    <input value={l.name} onChange={e => edit(l.key, { name: e.target.value, use: null })} aria-label="Thing" maxLength={200} />
                    <button type="button" className="clear" aria-label={`Leave out ${l.name}`} onClick={() => setLines(ls => ls!.filter(x => x.key !== l.key))}><Ico n="x" /></button>
                  </div>
                  {options.length > 0 && (
                    <select value={move ? move.id : 'new'} onChange={e => edit(l.key, { use: e.target.value })} aria-label={`New, or one you have: ${l.name}`}>
                      <option value="new">New thing</option>
                      {options.map(o => <option key={o.id} value={o.id}>Move your {o.name} ({p.spots.find(s => s.id === o.spotId)?.label ?? 'no spot'})</option>)}
                    </select>
                  )}
                  {there && <small className="meta">It’s there already</small>}
                </li>
              );
            })}
          </ul>
          {!lines!.length && <p className="hint">Nothing left to save. Try again?</p>}
          <label className="goes"><span>Goes in</span>
            <select value={at ?? ''} onChange={e => setSid(e.target.value || null)}>
              {!at && <option value="">Pick a spot…</option>}
              {groups.map(([g, ss]) => (
                <optgroup key={g} label={g}>{ss.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
              ))}
            </select>
          </label>
          {spot ? <p className="where">{p.placeOf(spot)}</p> : ranked.length > 0 && (
            <div className="chips">
              <span className="lead">Did you mean</span>
              {ranked.map(s => <button type="button" key={s.id} className="chip" onClick={() => setSid(s.id)}>{s.label}</button>)}
            </div>
          )}
          <div className="row-btns">
            <button type="button" className="link" onClick={tryAgain}>Say it again</button>
            <button className="pill" disabled={!at || !ready.length}>{ready.length > 1 ? `Save ${ready.length} things` : 'Save'}</button>
          </div>
        </form>
      )}
    </section>
  );
}

export const MicIcon = () => (
  <svg className="ico mic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>
);
