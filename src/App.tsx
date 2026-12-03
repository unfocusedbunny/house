import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HouseView, LEVELS, SUNS, type Level, type ViewState } from './three/HouseView';
import { SPOTS, spotById, type SpotDef } from './data/spots';
import { DemoStore, type Item, type Store } from './data/store';
import { confidentSpot, rankSpots, searchItems, searchSpots, splitAdd } from './data/parse';
import Lab from './Lab';

const MODEL = '/model/manifest.json';
// The find / add panel is parked while Mimi reworks it (Dec 3): flip to true to bring it back.
const FIND = false;
// line style lab for the outline experiments: add ?lab to the link (always on in branch previews)
const LAB = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('lab') || /-git-/.test(location.hostname));
type SpotMeta = { level: Level; indoor: boolean; found: boolean };
// someone logged in on this device before, or is arriving from a login email
const SESSION_KEY = 'sb-jjnozkalnmfxsycazcsl-auth-token';
const hasSession = () => { try { return !!localStorage.getItem(SESSION_KEY) || /access_token|error_description/.test(location.hash); } catch { return false; } };
const loadSupa = () => import('./data/supa');

export default function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HouseView | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<ViewState | null>(null);
  const [progress, setProgress] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [meta, setMeta] = useState<Record<string, SpotMeta>>({});
  const [store, setStore] = useState<Store>(() => new DemoStore());
  const [email, setEmail] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [query, setQuery] = useState('');
  const [spotId, setSpotId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const say = (text: string, undo?: () => void) => setToast({ text, undo });
  const [curtain, setCurtain] = useState(true);

  useEffect(() => store.subscribe(setItems), [store]);

  // ---------- login: the real list replaces the demo while someone is logged in ----------
  const real = useRef<{ store: Store & { stop(): void }; userId: string } | null>(null);
  const authOn = useRef(false);
  const toDemo = useCallback(() => {
    real.current?.store.stop(); real.current = null;
    setEmail(null); setStore(new DemoStore()); setSpotId(null); setItemId(null);
    viewRef.current?.focusSpot(null);
  }, []);
  const startAuth = useCallback(async () => {
    if (authOn.current) return;
    authOn.current = true;
    const m = await loadSupa();
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('error_description')) {   // an old or refused login link
      say('Login link didn’t work: ' + hash.get('error_description'));
      history.replaceState(null, '', location.pathname);
    }
    const apply = async (session: { user: { id: string; email?: string } } | null) => {
      if (!session) { if (real.current) toDemo(); return; }
      if (real.current?.userId === session.user.id) return;   // already showing their list
      real.current?.store.stop();
      const st = new m.SupaStore();
      real.current = { store: st, userId: session.user.id };
      await st.start();
      if (real.current?.store !== st) return;   // replaced while loading
      setEmail(session.user.email ?? 'you'); setStore(st); setSpotId(null); setItemId(null); setLoginOpen(false);
      if (location.hash.includes('access_token')) history.replaceState(null, '', location.pathname);
    };
    // fires once with the current session, then on log in / log out (also from other tabs)
    m.supa().auth.onAuthStateChange((_ev, session) => {
      setTimeout(() => apply(session).catch(e => say('Login trouble: ' + (e.message || e))), 0);
    });
  }, [toDemo]);
  useEffect(() => { if (hasSession()) startAuth().catch(e => say('Login trouble: ' + (e.message || e))); }, [startAuth]);

  const logout = async () => {
    const m = await loadSupa();
    await m.logOut().catch(() => {});
    toDemo();
    say('Logged out');
  };
  const safely = (p: Promise<unknown>) => p.catch(e => say(String(e.message || e)));

  useEffect(() => {
    const v = new HouseView(stageRef.current!);
    viewRef.current = v;
    if (location.search.includes('debug')) (window as unknown as { house: HouseView }).house = v;
    v.onState = setView;
    if (FIND) {
      // tapping a spot opens it; tapping empty space closes it (and leaves what you typed alone)
      v.onSpotClick = id => { setSpotId(id); setItemId(null); if (id) setQuery(''); v.focusSpot(id, false); };
      v.onSpots = info => setMeta(Object.fromEntries(info.map(i => [i.id, i])));
    }
    v.load(MODEL, setProgress)
      .then(() => {
        if (!FIND) return;
        const info = v.registerSpots(SPOTS);
        setMeta(Object.fromEntries(info.map(i => [i.id, i])));
        const missing = info.filter(i => !i.found).map(i => i.id);
        if (missing.length) console.warn('Spots not in the model yet:', missing);
      })
      .catch(e => { console.error(e); setLoadError('The house could not load. Try reloading.'); });
    return () => v.dispose();
  }, []);

  // Sims 2 keys (not while typing): Page Up / Down = floors, Home / End = walls (on a MacBook: fn + arrows),
  // arrows / WASD slide (Shift = faster), < > turn, + - zoom, M = what a drag does
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, select, textarea')) return;
      if (v.hold(e.code, true, e.shiftKey)) { e.preventDefault(); return; }
      if (e.repeat && !['PageUp', 'PageDown'].includes(e.key)) { if ('<>,.+=-_'.includes(e.key)) e.preventDefault(); return; }
      if (e.key === 'PageUp') v.setLevel(v.state.level + 1);
      else if (e.key === 'PageDown') v.setLevel(v.state.level - 1);
      else if (e.key === 'Home') v.stepWalls(-1);
      else if (e.key === 'End') v.stepWalls(1);
      else if (e.key === '<' || e.key === ',') v.turn(-1);
      else if (e.key === '>' || e.key === '.') v.turn(1);
      else if (e.key === '+' || e.key === '=') v.zoom(1);
      else if (e.key === '-' || e.key === '_') v.zoom(-1);
      else if (e.key === 'm' || e.key === 'M') v.toggleMove();
      else if (e.key === '/') { inputRef.current?.focus(); }
      else return;
      e.preventDefault();
    };
    // (a Mac drops the key-up of anything held with Cmd, so letting go of Cmd stops all sliding)
    const onUp = (e: KeyboardEvent) => { if (e.key === 'Meta') viewRef.current?.releaseAll(); else viewRef.current?.hold(e.code, false, e.shiftKey); };
    const drop = () => viewRef.current?.releaseAll();   // switching tabs mid-press: don't keep sliding
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onUp);
    window.addEventListener('blur', drop);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('keyup', onUp); window.removeEventListener('blur', drop); };
  }, []);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 5000 : 2600); return () => clearTimeout(t); }, [toast]);

  const spots = useMemo(() => SPOTS.filter(s => meta[s.id]?.found !== false), [meta]);
  const where = (id: string) => { const m = meta[id]; return !m ? '' : m.indoor ? LEVELS[m.level] : 'Garden'; };

  const go = (sid: string, iid: string | null = null) => {
    setSpotId(sid); setItemId(iid); setQuery('');
    inputRef.current?.blur();
    viewRef.current?.focusSpot(sid, true);
  };
  const add = async (name: string, sid: string) => {
    try {
      const it = await store.add(name, sid);
      say(`Added “${name}” to ${spotById.get(sid)!.label}`);
      go(sid, it.id);
    } catch (e) { say(String((e as Error).message || e)); }
  };

  // what the box means right now: adding ("thing → place") or searching
  const adding = splitAdd(query);
  const ranked = adding ? rankSpots(adding.place, spots, id => meta[id]?.level) : [];
  const sure = adding ? confidentSpot(ranked) : null;
  const foundItems = !adding && query.trim() ? searchItems(query, items) : [];
  const foundSpots = !adding && query.trim() ? searchSpots(query, spots) : [];

  const onEnter = () => {
    if (adding && sure) add(capital(adding.item), sure.id);
    else if (!adding && foundItems[0]) go(foundItems[0].spotId, foundItems[0].id);
    else if (!adding && foundSpots[0]) go(foundSpots[0].id);
  };

  const v = viewRef.current;
  const spot = spotId ? spotById.get(spotId) : undefined;
  const ready = !!view?.ready;
  useEffect(() => { if (ready) { const t = setTimeout(() => setCurtain(false), 400); return () => clearTimeout(t); } }, [ready]);

  const brand = (
    <header className="brand">
      <div>
        <h1>Where’s my stuff?</h1>
        <p>A 3D map of our house</p>
      </div>
      <div className="who">
        {email ? (
          <>
            <span className="badge home" title={`Logged in as ${email}`}>Home</span>
            <button className="link" onClick={logout}>Log out</button>
          </>
        ) : (
          <>
            <span className="badge" title="Visitors see made-up items. Changes vanish when you reload.">Demo</span>
            <button className="link" onClick={() => setLoginOpen(true)}>Log in</button>
          </>
        )}
      </div>
    </header>
  );
  const credits = (
    <footer className="credits">
      <p className="keys">Drag to move, drag with the wheel pressed (or Shift + drag) to turn, scroll to zoom. Keys: arrows/WASD move, &lt; &gt; turn, + − zoom, Page Up/Down floors, Home/End walls (Mac: fn + arrows){FIND ? ', / search' : ''}.</p>
      <p>Built to help find my stuff in my house.</p>
      <p>Made by Mimi, built with Claude.</p>
    </footer>
  );

  return (
    <div className={`app${FIND ? ' find' : ''}${query ? ' typing' : ''}${spot ? ' has-spot' : ''}`}>
      <div className="stage" ref={stageRef} aria-label="3D view of the house" />

      {!FIND && (
        <section className="mini" aria-label="About">
          {brand}
          {credits}
        </section>
      )}

      {FIND && <section className="panel" aria-label="Find and add things">
        {brand}

        <form className="search" onSubmit={e => { e.preventDefault(); onEnter(); }} role="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
          <input
            ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }}
            placeholder="Find, or add: boots → shoe rack" aria-label="Find something, or add it with thing → place"
            autoComplete="off" enterKeyHint="go" spellCheck={false}
          />
          {query && <button type="button" className="clear" aria-label="Clear" onClick={() => setQuery('')}>×</button>}
        </form>

        {query ? (
          <div className="results">
            {adding ? (
              <>
                <p className="lead">Add <b>{capital(adding.item)}</b> to…</p>
                {sure && (
                  <button className="row main" onClick={() => add(capital(adding.item), sure.id)}>
                    <span>{sure.label}</span><small>{place(sure.room, where(sure.id))}</small><kbd>Enter</kbd>
                  </button>
                )}
                {!sure && <p className="hint">No spot called “{adding.place}” yet. Pick one:</p>}
                <div className="chips">
                  {ranked.filter(r => r.spot !== sure).slice(0, sure ? 4 : 99).map(r => (
                    <button key={r.spot.id} className="chip" onClick={() => add(capital(adding.item), r.spot.id)}>
                      {r.spot.label} <small>{where(r.spot.id)}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                {foundItems.map(it => {
                  const s = spotById.get(it.spotId);
                  return (
                    <button key={it.id} className="row" onClick={() => go(it.spotId, it.id)}>
                      <span>{it.name}</span><small>{s?.label} · {place(s?.room ?? '', where(it.spotId))}</small>
                    </button>
                  );
                })}
                {foundSpots.map(s => (
                  <button key={s.id} className="row spot" onClick={() => go(s.id)}>
                    <span>{s.label}</span><small>{place(s.room, where(s.id))} · {count(items, s.id)}</small>
                  </button>
                ))}
                {!foundItems.length && !foundSpots.length && (
                  <p className="hint">Nothing called “{query.trim()}” yet. To add it, type <b>{query.trim()} → place</b>.</p>
                )}
              </>
            )}
          </div>
        ) : spot ? (
          <SpotCard
            spot={spot} where={where(spot.id)} items={items.filter(i => i.spotId === spot.id)} hi={itemId} spots={spots}
            onClose={() => { setSpotId(null); setItemId(null); v?.focusSpot(null); }}
            onAdd={name => add(name, spot.id)}
            onMove={(id, to) => { store.move(id, to).then(() => { say(`Moved to ${spotById.get(to)!.label}`); go(to, id); }, e => say(String(e.message || e))); }}
            onRemove={id => {
              const it = items.find(i => i.id === id);
              safely(store.remove(id).then(() => it && say(`Removed “${it.name}”`, () => { safely(store.add(it.name, it.spotId)); setToast(null); })));
            }}
          />
        ) : (
          <Overview spots={spots} items={items} meta={meta} onPick={id => go(id)} />
        )}

        {credits}
      </section>}

      {view && <Wheel view={view} v={v} />}
      {LAB && <Lab v={v} ready={ready} />}

      {curtain && (
        <div className={`loading${ready ? ' done' : ''}`} role="status" aria-label="Loading the house">
          <h2>Where’s my stuff?</h2>
          {loadError ? <p>{loadError}</p> : (
            <>
              <div className="track" aria-hidden="true"><div className="fill" style={{ transform: `scaleX(${progress})` }} /></div>
              <p aria-hidden="true">Loading the house… {Math.round(progress * 100)}%</p>
            </>
          )}
        </div>
      )}

      {loginOpen && <Login onClose={() => setLoginOpen(false)} onSent={() => { startAuth().catch(() => {}); }} />}

      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && <button className="undo" onClick={toast.undo}>Undo</button>}
        </div>
      )}
    </div>
  );
}

// Sims-style control wheel in the bottom-left corner (Mimi's sketch, Dec 3): walls button with a
// pop-out of wall modes, floor button with up / down, turn + zoom in the middle, extras behind ⋯.
// Little isometric room: walls up = closed box, cutaway = back walls tall + front walls low, down = all low.
// Each face is [path, opacity]; the back faces are trimmed where the low front walls sit, so nothing overlaps.
const FRONT_LOW: [string, number][] = [['M3 14.5L12 19V16.5L3 12z', .7], ['M12 19L21 14.5V12L12 16.5z', 1]];
const FLOOR: [string, number] = ['M5.5 13.25L12 10l6.5 3.25L12 16.5z', .18];
const WALL_ICON: Record<'up' | 'cut' | 'down', [string, number][]> = {
  up: [['M3 5.5L12 1l9 4.5L12 10z', .35], ['M3 14.5L12 19V10L3 5.5z', .7], ['M12 19L21 14.5v-9L12 10z', 1]],
  cut: [['M3 12l2.5 1.25L12 10V1L3 5.5z', .4], ['M12 10l6.5 3.25L21 12V5.5L12 1z', .55], FLOOR, ...FRONT_LOW],
  down: [['M3 12l2.5 1.25L12 10V7.5z', .4], ['M12 10l6.5 3.25L21 12L12 7.5z', .55], FLOOR, ...FRONT_LOW],
};
const WallIcon = ({ m }: { m: 'up' | 'cut' | 'down' }) => (
  <svg viewBox="0 0 24 20" aria-hidden="true">{WALL_ICON[m].map(([d, o]) => <path key={d} d={d} opacity={o} />)}</svg>
);
const WALL_NAME = { up: 'up', cut: 'cutaway', down: 'down' } as const;
const sunTime = (x: number) => {
  const i = Math.min(Math.floor(x), SUNS.length - 2), h = Math.round(SUNS[i].hr + (SUNS[i + 1].hr - SUNS[i].hr) * (x - i));
  return h === 12 ? '12 pm' : h > 12 ? `${h - 12} pm` : `${h} am`;
};

function Wheel({ view, v }: { view: ViewState; v: HouseView | null }) {
  const [open, setOpen] = useState<'walls' | 'more' | null>(null);
  useEffect(() => {   // a pop-out closes when you tap anywhere else
    if (!open) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.fly, .walls, .wmore')) setOpen(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const what = view.level === 2 ? 'Roof' : 'Walls';
  const flip = (w: 'walls' | 'more') => setOpen(o => (o === w ? null : w));
  return (
    <nav className="wheel" aria-label="View">
      <button className="wbtn walls" aria-expanded={open === 'walls'} aria-label={`${what}: ${WALL_NAME[view.walls]}`} title={`${what} (Home / End)`} onClick={() => flip('walls')}>
        <WallIcon m={view.walls} />
      </button>
      {open === 'walls' && (
        <div className="fly walls-fly" role="group" aria-label={what}>
          {(['up', 'cut', 'down'] as const).map(m => (
            <button key={m} className="pill" aria-pressed={view.walls === m} onClick={() => { v?.setWalls(m); setOpen(null); }}>
              <WallIcon m={m} />{what} {WALL_NAME[m]}
            </button>
          ))}
        </div>
      )}

      <div className="floors" role="group" aria-label={`Floor: ${LEVELS[view.level]}`} title="Floors (Page Up / Page Down)">
        <button aria-label="Floor up" disabled={view.level === 2} onClick={() => v?.setLevel(view.level + 1)}>
          <svg viewBox="0 0 20 12" aria-hidden="true"><path d="M3 10l7-7 7 7" /></svg>
        </button>
        <svg className="house" viewBox="0 0 40 38" aria-hidden="true">
          <path d="M3 16L20 3l17 13z" className={view.level === 2 ? 'on' : 'shown'} />
          <rect x="7" y="16" width="26" height="10" className={view.level === 1 ? 'on' : view.level > 1 ? 'shown' : 'off'} />
          <rect x="7" y="26" width="26" height="10" className={view.level === 0 ? 'on' : 'shown'} />
        </svg>
        <span className="sr" aria-live="polite">{LEVELS[view.level]}</span>
        <button aria-label="Floor down" disabled={view.level === 0} onClick={() => v?.setLevel(view.level - 1)}>
          <svg viewBox="0 0 20 12" aria-hidden="true"><path d="M3 2l7 7 7-7" /></svg>
        </button>
      </div>

      <div className="pad" role="group" aria-label="Camera">
        <button className="zin" aria-label="Zoom in" onClick={() => v?.zoom(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button className="zout" aria-label="Zoom out" onClick={() => v?.zoom(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        <button className="tl" aria-label="Turn left" onClick={() => v?.turn(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6.5A8 8 0 1 1 4.5 14" /><path d="M3.5 4v5h5" /></svg></button>
        <button className="tr" aria-label="Turn right" onClick={() => v?.turn(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6.5A8 8 0 1 0 19.5 14" /><path d="M20.5 4v5h-5" /></svg></button>
      </div>

      <button className="wbtn wmore" aria-expanded={open === 'more'} aria-label="More view options" onClick={() => flip('more')}>⋯</button>
      {open === 'more' && (
        <div className="fly more-fly">
          <button className="pill" aria-pressed={view.move} onClick={() => v?.toggleMove()} title="Drag slides the view instead of spinning it (M)">
            Move <small>{view.move ? 'drag slides' : 'drag spins'}</small>
          </button>
          <button className="pill" aria-pressed={view.garden !== 'off'} onClick={() => v?.cycleGarden()}>
            Garden <small>{{ all: 'all', ground: 'ground only', off: 'off' }[view.garden]}</small>
          </button>
          <label className="pill sun">
            Sun
            <input type="range" min={0} max={SUNS.length - 1} step={0.02} value={view.sun} onChange={e => v?.setSun(Number(e.target.value))} aria-valuetext={sunTime(view.sun)} />
            <small>{sunTime(view.sun)}</small>
          </label>
        </div>
      )}
    </nav>
  );
}

function Login(p: { onClose: () => void; onSent: () => void }) {
  const [mail, setMail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [err, setErr] = useState('');
  const send = async () => {
    setState('sending'); setErr('');
    try { const m = await loadSupa(); await m.sendLoginLink(mail.trim()); setState('sent'); p.onSent(); }
    catch (e) { setErr(String((e as Error).message || e)); setState('idle'); }
  };
  return (
    <div className="scrim" onClick={e => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="login-title">
        <div className="head"><h2 id="login-title">Log in</h2><button className="x" aria-label="Close" onClick={p.onClose}>×</button></div>
        {state === 'sent' ? (
          <p>If <b>{mail}</b> is invited, a login link is on its way. Open it on this device; this page logs in by itself.</p>
        ) : (
          <form onSubmit={e => { e.preventDefault(); if (mail.includes('@')) send(); }}>
            <p className="hint">For people who live here. We email you a link, no password.</p>
            <input type="email" required autoFocus value={mail} onChange={e => setMail(e.target.value)} placeholder="you@example.com" aria-label="Email" autoComplete="email" />
            {err && <p className="err" role="alert">{err}</p>}
            <button className="pill" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send me a link'}</button>
          </form>
        )}
      </div>
    </div>
  );
}

function SpotCard(p: {
  spot: SpotDef; where: string; items: Item[]; hi: string | null; spots: SpotDef[];
  onClose: () => void; onAdd: (name: string) => void; onMove: (id: string, to: string) => void; onRemove: (id: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <div className="spotcard">
      <div className="head">
        <div><h2>{p.spot.label}</h2><p>{place(p.spot.room, p.where)}</p></div>
        <button className="x" aria-label="Close" onClick={p.onClose}>×</button>
      </div>
      {p.items.length ? (
        <ul>
          {p.items.map(it => (
            <li key={it.id} className={it.id === p.hi ? 'hi' : ''}>
              <span>{it.name}</span>
              <select aria-label={`Move ${it.name}`} value="" onChange={e => e.target.value && p.onMove(it.id, e.target.value)}>
                <option value="">Move…</option>
                {p.spots.filter(s => s.id !== p.spot.id).map(s => <option key={s.id} value={s.id}>{s.label} ({s.room})</option>)}
              </select>
              <button className="x small" aria-label={`Remove ${it.name}`} onClick={() => p.onRemove(it.id)}>×</button>
            </li>
          ))}
        </ul>
      ) : <p className="hint">Nothing here yet.</p>}
      <form className="addhere" onSubmit={e => { e.preventDefault(); if (text.trim()) { p.onAdd(capital(text.trim())); setText(''); } }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Add something here" aria-label={`Add something to ${p.spot.label}`} enterKeyHint="done" />
        <button className="pill" disabled={!text.trim()}>Add</button>
      </form>
    </div>
  );
}

function Overview(p: { spots: SpotDef[]; items: Item[]; meta: Record<string, SpotMeta>; onPick: (id: string) => void }) {
  const groups: [string, SpotDef[]][] = [
    ['Ground', p.spots.filter(s => p.meta[s.id]?.indoor && p.meta[s.id]?.level === 0)],
    ['Upstairs', p.spots.filter(s => p.meta[s.id]?.indoor && p.meta[s.id]?.level === 1)],
    ['Attic', p.spots.filter(s => p.meta[s.id]?.indoor && p.meta[s.id]?.level === 2)],
    ['Garden', p.spots.filter(s => p.meta[s.id] && !p.meta[s.id].indoor)],
  ];
  return (
    <div className="overview">
      {groups.filter(([, l]) => l.length).map(([name, list]) => (
        <section key={name}>
          <h3>{name}</h3>
          {list.map(s => (
            <button key={s.id} className="row spot" onClick={() => p.onPick(s.id)}>
              <span>{s.label}</span><small>{s.room} · {count(p.items, s.id)}</small>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

const place = (room: string, floor: string) => (room === floor || !floor ? room : `${room} · ${floor}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const count = (items: Item[], sid: string) => { const n = items.filter(i => i.spotId === sid).length; return n === 1 ? '1 thing' : `${n} things`; };
