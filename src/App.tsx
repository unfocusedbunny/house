import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { HouseView, type Level, type PinDef, type ScreenSpot, type ViewState } from './three/HouseView';
import { SPOTS, type SpotDef } from './data/spots';
import { CATEGORIES, DemoStore, newPinId, type CustomSpot, type Item, type ItemEdit, type Store } from './data/store';
import { clearSaved, OFFLINE, readSaved, SavedStore } from './data/saved';
import { confidentSpot, findItems, rankSpots, sameName, searchSpots, splitAdd, takeCategory, thingName } from './data/parse';
import Lab from './Lab';
import { Pie, type PieItem } from './Pie';
import { canDictate, DictateCard, Listener, type Saved } from './Dictate';
import { FLOOR_KEYS, Ico, LittleHouse, Sun, ViewBar, WALL_ICON, type FloorKey } from './Controls';
import { pictureFor } from './data/emoji';
import { askClaude } from './data/ai';

const MODEL = '/model/manifest.json';
// line style lab for the outline experiments: add ?lab to the link (always on in branch previews)
const LAB = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('lab') || /-git-/.test(location.hostname));
type SpotMeta = { level: Level; indoor: boolean; found: boolean };
// someone logged in on this device before, or is arriving from a login email
const SESSION_KEY = 'sb-jjnozkalnmfxsycazcsl-auth-token';
const hasSession = () => { try { return !!localStorage.getItem(SESSION_KEY) || /access_token|error_description/.test(location.hash); } catch { return false; } };
const loadSupa = () => import('./data/supa');
// the quick tour shows once per device (Mimi, Dec 3); the ? card can bring it back
const TOUR_KEY = 'ow-tour-seen';
const seenTour = () => { try { return localStorage.getItem(TOUR_KEY) === '1'; } catch { return false; } };
// the dots on the storage spots: on unless you switched them off on this device
const DOTS_KEY = 'ow-dots';
const dotsOnAtStart = () => { try { return localStorage.getItem(DOTS_KEY) !== 'off'; } catch { return true; } };
// the mic is for the two of us (logged in); add ?mic to the link to try it on the sample house
const MIC_DEMO = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mic');
const NEW_PIN = 'pin-new';   // the pin you're dropping right now, before it has a name
const wide = () => window.innerWidth >= 820;
// how much of the screen the find card covers, so a found spot lands where you can still see it
// (and the buttons along the top, and the bar along the bottom)
const cardInsets = () => (wide()
  ? { right: 392, bottom: 84, top: 72 }
  : { right: 0, bottom: Math.min(window.innerHeight * 0.46, 400) + 92, top: 72 });
// the card's two looks (Mimi, Dec 4): a list, or pictures (an emoji for each thing); remembered on this device
const VIEW_KEY = 'ow-card-view';
type CardView = 'list' | 'pics';
const cardViewAtStart = (): CardView => { try { return localStorage.getItem(VIEW_KEY) === 'pics' ? 'pics' : 'list'; } catch { return 'list'; } };
// which floor a spot is on, for its colour: blue door = ground, ochre shutters = upstairs, red roof = attic, hedge = garden
const floorOf = (m: SpotMeta | undefined): FloorKey => (!m ? 'ground' : !m.indoor ? 'garden' : FLOOR_KEYS[m.level]);
// would the card, or the search bar at the top, hide this point on screen?
const hiddenAt = (p: { x: number; y: number } | undefined, ins: { right: number; bottom: number; top: number }) =>
  !!p && (p.y < ins.top || (wide() ? p.x > window.innerWidth - ins.right : p.y > window.innerHeight - ins.bottom));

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
  // no signal: navigator says so, or the list couldn't load and the copy saved on this device is showing (since when)
  const [online, setOnline] = useState(() => navigator.onLine);
  const [stale, setStale] = useState<number | null>(null);
  const staleRef = useRef<number | null>(null);
  const setStaleAt = (at: number | null) => { staleRef.current = at; setStale(at); };
  const [loginOpen, setLoginOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [customs, setCustoms] = useState<CustomSpot[]>([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);   // the search box has focus
  const [moreFor, setMoreFor] = useState<string | null>(null);   // "More spots…" opened for this typed place
  const [twinOk, setTwinOk] = useState<string | null>(null);     // "Add a second one" picked for this line
  const [spotId, setSpotId] = useState<string | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [dots, setDots] = useState(dotsOnAtStart);
  // Drop a pin: waiting for a tap, then naming it (carry: a thing that moves into the new pin, from its menu)
  const [placing, setPlacing] = useState<null | { at: PinDef | null; carry?: string }>(null);
  const [dictating, setDictating] = useState<Listener | null>(null);   // the mic card is open
  // the round menu (Sims-style) on a spot or on a thing in the card, centred where you tapped
  const [pie, setPie] = useState<null | { kind: 'spot' | 'thing'; id: string; x: number; y: number }>(null);
  const [editId, setEditId] = useState<string | null>(null);     // the thing open in the card's editor
  const [editLend, setEditLend] = useState(false);               // ...and the editor is "Lend to…", not its name and category
  const [cardMode, setCardMode] = useState<CardMode>('list');    // the card's name field, or its add box focused
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const say = (text: string, undo?: () => void) => setToast({ text, undo });
  const [curtain, setCurtain] = useState(true);
  const [settled, setSettled] = useState(false);   // loaded, spots in place, first frames drawn: the curtain can lift
  const [help, setHelp] = useState(false);
  const [acct, setAcct] = useState(false);   // your login: who you are, a password for the home-screen app, Log out
  const [tour, setTour] = useState(() => !seenTour());
  const [cardView, setCardView] = useState<CardView>(cardViewAtStart);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, cardView); } catch { /* fine */ } }, [cardView]);
  useKeyboardInset();
  // the help card and the login card close on Escape or a tap anywhere else
  useEffect(() => {
    if (!help && !acct) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.pop, .tb, .vmore')) { setHelp(false); setAcct(false); } };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [help, acct]);   // (Escape: see escRef, so it closes only the card on top)
  // opened (also from a row in the phone's ⋯ sheet): focus goes into it, so the keyboard and screen readers follow
  useEffect(() => { if (help) document.getElementById('helpcard')?.focus(); }, [help]);
  useEffect(() => { if (acct) document.getElementById('acct')?.focus(); }, [acct]);
  const endTour = () => { setTour(false); try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* private mode: it just shows again next time */ } };

  useEffect(() => store.subscribe(setItems), [store]);
  const itemsRef = useRef(items);
  itemsRef.current = items;   // the latest list, for menu actions picked a while after the menu opened
  useEffect(() => store.subscribeSpots(setCustoms), [store]);

  // ---------- login: the real list replaces the demo while someone is logged in ----------
  const real = useRef<{ store: Store & { stop(): void }; userId: string } | null>(null);
  const authOn = useRef(false);
  // what "Look inside" opened (and its timer), so it shuts again when you move on
  const lookedIn = useRef<string | null>(null);
  const lookT = useRef(0);
  const closeAll = useCallback(() => {
    setSpotId(null); setItemId(null); setPlacing(null); setPie(null); setEditId(null); setCardMode('list'); setDictating(null);
    const v = viewRef.current;
    clearTimeout(lookT.current);
    if (v && lookedIn.current) v.setOpen(lookedIn.current, false);
    lookedIn.current = null;
    if (v) { v.placing = false; v.focusSpot(null); }
  }, []);
  const toDemo = useCallback(() => {
    real.current?.store.stop(); real.current = null;
    clearSaved(); setStaleAt(null);
    setEmail(null); setStore(new DemoStore()); closeAll();
  }, [closeAll]);
  const storeRef = useRef(store);
  storeRef.current = store;
  const retry = useRef<() => void>(() => {});   // try the live list again (signal's back, or the phone woke up)
  const startAuth = useCallback(async () => {
    if (authOn.current) return;
    authOn.current = true;
    // your list from last time shows at once, also with no signal; the live one takes over as soon as it's in
    const saved = readSaved();
    if (saved) { setStore(new SavedStore(saved)); setEmail(saved.email); }
    const m = await loadSupa();
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('error_description')) {   // an old or refused login link
      say('Login link didn’t work: ' + hash.get('error_description'));
      history.replaceState(null, '', location.pathname);
    }
    const showingSaved = (userId?: string) => { const s = storeRef.current; return s instanceof SavedStore && (!userId || s.saved.userId === userId) ? s : null; };
    const keepSaved = (s: SavedStore) => {
      if (staleRef.current === null) say(offlineNote(s.saved.at));   // once, not on every retry
      setStaleAt(s.saved.at);
    };
    const apply = async (session: { user: { id: string; email?: string } } | null) => {
      if (!session) {
        // still logged in on this device, but there was no signal to renew the login: keep showing the saved list
        const sv = showingSaved();
        if (sv && hasSession()) { keepSaved(sv); return; }
        // the login ran out or was ended elsewhere: say so, or new things would quietly land in the demo
        if (real.current || sv) { toDemo(); say('You were logged out. Log in again to see your own list.'); }
        return;
      }
      if (real.current?.userId === session.user.id) return;   // already showing their list
      real.current?.store.stop();
      const st = new m.SupaStore(session.user.id, session.user.email ?? 'you');
      real.current = { store: st, userId: session.user.id };
      // a barely-there signal shouldn't keep you waiting: after 10 s (with the saved copy showing; 20 s the first time
      // on this device) it counts as no signal
      const wait = showingSaved(session.user.id) ? 10000 : 20000;
      const slow = new Promise<never>((_, no) => setTimeout(() => no(new Error('it took too long')), wait));
      try { await Promise.race([st.start(), slow]); } catch (e) {
        const mine = real.current?.store === st;
        if (mine) real.current = null;   // so the next try starts fresh
        st.stop();
        if (!mine) return;   // logged out (or replaced) meanwhile: leave the screen as that left it
        const sv = showingSaved(session.user.id);
        if (sv) { keepSaved(sv); return; }   // no signal (or the database didn't answer): the saved copy stays
        // Nothing saved on this device yet (the first login here): never fall back to the sample house, where
        // things you add would quietly get lost (code review, Dec 5). An empty list that waits for signal shows
        // instead, with the Offline chip, and the live one is tried again every half minute.
        const none = new SavedStore({ userId: session.user.id, email: session.user.email ?? 'you', at: 0, items: [], spots: [], people: [] });
        setEmail(session.user.email ?? 'you'); setStore(none); setLoginOpen(false); closeAll();
        keepSaved(none);
        // not the signal but something else (the database answered with an error): say what; it's still tried again
        const why = String((e as Error).message || e);
        if (navigator.onLine && !/fetch|network|load failed|too long/i.test(why)) say(`Your list didn’t load yet (${why}). Trying again every half minute.`);
        return;
      }
      if (real.current?.store !== st) return;   // replaced while loading
      const same = !!showingSaved(session.user.id);   // the saved copy of the same list: leave open what's open
      setEmail(session.user.email ?? 'you'); setStore(st); setStaleAt(null); setLoginOpen(false);
      if (!same) closeAll();
      if (location.hash.includes('access_token')) history.replaceState(null, '', location.pathname);
    };
    // fires once with the current session, then on log in / log out (also from other tabs)
    m.supa().auth.onAuthStateChange((_ev, session) => {
      setTimeout(() => apply(session).catch(e => say('Login trouble: ' + (e.message || e))), 0);
    });
    retry.current = () => { m.supa().auth.getSession().then(r => apply(r.data.session)).catch(() => {}); };
  }, [toDemo, closeAll]);
  // someone logged in here before: their list (a saved copy left behind after logging out never shows)
  useEffect(() => { if (hasSession()) startAuth().catch(e => say('Login trouble: ' + (e.message || e))); else clearSaved(); }, [startAuth]);
  // showing the saved copy: try the live list again every half minute (a phone can say it's online when it
  // barely is), and at once when the signal comes back or the phone wakes up
  useEffect(() => {
    if (stale === null) return;
    const t = setInterval(() => { if (navigator.onLine && !document.hidden) retry.current(); }, 30000);
    return () => clearInterval(t);
  }, [stale]);
  useEffect(() => {
    const again = () => { if (staleRef.current !== null && navigator.onLine && !document.hidden) retry.current(); };
    const on = () => { setOnline(true); again(); }, off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', on); window.removeEventListener('offline', off);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);
  const offline = !!email && (!online || stale !== null);

  const logout = async () => {
    const m = await loadSupa();
    await m.logOut().catch(() => {});
    toDemo();
    say('Logged out');
  };
  const safely = (p: Promise<unknown>) => p.catch(e => say(String(e.message || e)));

  // ---------- the 3D house ----------
  const openSpot = useRef<(id: string | null, x: number, y: number) => void>(() => {});
  useEffect(() => {
    const v = new HouseView(stageRef.current!);
    viewRef.current = v;
    if (location.search.includes('debug')) (window as unknown as { house: HouseView }).house = v;
    v.onState = setView;
    // tapping a spot opens its menu; tapping empty space closes the card (and leaves what you typed alone)
    v.onSpotClick = (id, x, y) => openSpot.current(id, x, y);
    v.onSpots = info => setMeta(m => ({ ...m, ...Object.fromEntries(info.map(i => [i.id, i])) }));
    v.onPlace = at => {
      if (!at) { say('Tap a floor or a piece of furniture'); return; }
      setPlacing(p => ({ ...p, at }));   // placing stays on: another tap moves the pin before you save it (and keeps what it carries)
    };
    v.load(MODEL, setProgress)
      .then(() => {
        const info = v.registerSpots(SPOTS);
        setMeta(m => ({ ...m, ...Object.fromEntries(info.map(i => [i.id, i])) }));
        const missing = info.filter(i => !i.found).map(i => i.id);
        if (missing.length) console.warn('Spots not in the model yet:', missing);
        // the curtain lifts once the page around the house has been built and drawn too (two frames later),
        // so the opening glide has the frames to itself (Mimi, Dec 4: load everything before it opens)
        requestAnimationFrame(() => requestAnimationFrame(() => setSettled(true)));
      })
      .catch(e => { console.error(e); setLoadError('The house could not load. Try reloading.'); });
    return () => v.dispose();
  }, []);
  const ready = !!view?.ready;

  // your own pins (and the one you're dropping) go into the 3D view as spots
  useEffect(() => {
    const v = viewRef.current;
    if (!v || !ready) return;
    const list: PinDef[] = customs.filter(c => c.pos).map(c => ({ id: c.id, pos: c.pos!, level: c.level ?? 0 }));
    if (placing?.at) list.push({ ...placing.at, id: NEW_PIN });
    const info = v.setPins(list);
    setMeta(m => {
      const n = Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith('pin-')));
      for (const i of info) n[i.id] = i;
      return n;
    });
  }, [customs, placing, ready]);

  // all the spots: built-in ones (with your new names) and your own pins
  const spots = useMemo(() => {
    const named = new Map(customs.map(c => [c.id, c.name]));
    const built: SpotDef[] = SPOTS.filter(s => meta[s.id]?.found).map(s => {
      const n = named.get(s.id);
      return n ? { ...s, label: n, aliases: [...s.aliases, s.label] } : s;   // the old name still finds it
    });
    const mine: SpotDef[] = customs.filter(c => c.pos && meta[c.id]).map(c => ({ id: c.id, label: c.name, room: '', object: '', aliases: [], mine: true }));
    return [...built, ...mine];
  }, [customs, meta]);
  const spotOf = useMemo(() => new Map(spots.map(s => [s.id, s])), [spots]);
  const spotOfRef = useRef(spotOf);
  spotOfRef.current = spotOf;   // for Undo buttons pressed a few seconds later
  const where = (id: string) => { const m = meta[id]; return !m ? '' : m.indoor ? FLOOR_NAME[m.level] : 'garden'; };
  const levelOf = useCallback((id: string) => meta[id]?.level, [meta]);
  // "Bedroom, upstairs": the groups in the mic card's list of spots
  const placeOf = useCallback((s: SpotDef) => {
    const m = meta[s.id];
    return s.mine ? 'Your pins' : place(s.room, !m ? '' : m.indoor ? FLOOR_NAME[m.level] : 'garden');
  }, [meta]);
  const categories = useMemo(() => {
    const used = new Set(items.map(i => i.category).filter((c): c is string => !!c));
    return [...new Set([...CATEGORIES, ...used])].sort((a, b) => a.localeCompare(b));
  }, [items]);

  // "Sam moved it here yesterday, from Shoe rack" / "You put it here on Dec 3"
  const movedNote = (it: Item) => {
    if (it.lentTo) return `Lent to ${it.lentTo} ${since(it.lentAt)}`;
    if (!it.movedAt) return null;
    const who = store.who(it.movedBy), t = when(it.movedAt);
    if (!it.movedFrom) return `${who ? capital(who) + ' put it here' : 'Put here'} ${t}`;
    const from = spotOf.get(it.movedFrom)?.label;
    return `${who ? capital(who) + ' moved it here' : 'Moved here'} ${t}${from ? `, from ${from}` : ''}`;
  };
  const lentOut = useMemo(() => items.filter(i => i.lentTo).sort((a, b) => (a.lentAt ?? 0) - (b.lentAt ?? 0)), [items]);
  const borrowers = useMemo(() => [...new Set(lentOut.map(i => i.lentTo!))], [lentOut]);
  // the last few things anyone moved this week, for the search panel
  const recent = useMemo(() => items
    .filter(i => i.movedFrom && i.movedAt && Date.now() - i.movedAt < 7 * DAY && spotOf.has(i.spotId))
    .sort((a, b) => b.movedAt! - a.movedAt!).slice(0, 4), [items, spotOf]);

  // ---------- opening a spot, searching, adding ----------
  const go = (sid: string, iid: string | null = null) => {
    const v = viewRef.current;
    shutLooked(sid);
    setDictating(null);
    setSpotId(sid); setItemId(iid); setQuery(''); setPlacing(null); setPie(null); setEditId(null); setCardMode('list');
    inputRef.current?.blur();
    if (v) { v.placing = false; v.insets = cardInsets(); v.focusSpot(sid, true); }
  };
  // "Look inside": the spot's card, without moving the view unless the card would cover it
  const showSpot = (id: string | null) => {
    const v = viewRef.current;
    if (!v) return;
    shutLooked(id);
    if (id !== spotId) { setEditId(null); setCardMode('list'); }
    setSpotId(id); setItemId(null);
    if (id) setQuery('');
    // only move the view when the card would cover what you tapped
    const p = id ? v.screenSpots().get(id) : undefined, ins = cardInsets();
    const covered = hiddenAt(p, ins);
    v.insets = ins;
    v.focusSpot(id, covered);
  };
  // "Look inside" (Mimi, Dec 4): fly in close to it and open its doors and drawers; they shut again when you
  // close the card or open another spot (doors you opened yourself stay as you left them)
  const shutLooked = (keep: string | null = null) => {
    const was = lookedIn.current;
    if (was && was === keep) return;   // still looking inside it (its doors may still be about to open)
    clearTimeout(lookT.current);
    lookedIn.current = null;
    if (was) viewRef.current?.setOpen(was, false);
  };
  const lookInside = (id: string) => {
    const v = viewRef.current;
    if (!v) return;
    shutLooked(id);
    if (id !== spotId) { setEditId(null); setCardMode('list'); }
    setSpotId(id); setItemId(null); setQuery('');
    v.insets = cardInsets();
    v.focusSpot(id, true, true);
    if (!v.canOpen(id) || v.isOpen(id)) return;
    lookedIn.current = id;
    lookT.current = window.setTimeout(() => { if (lookedIn.current === id) v.setOpen(id, true); }, 550);   // as the camera arrives
  };
  openSpot.current = (id, x, y) => {
    if (placing || dictating) return;   // dropping a pin: taps place it; the mic card: finish that first
    if (!id) { close(); return; }
    setQuery(''); inputRef.current?.blur();
    setPie({ kind: 'spot', id, x, y });
  };
  const close = () => { shutLooked(); setSpotId(null); setItemId(null); setPie(null); setEditId(null); setCardMode('list'); viewRef.current?.focusSpot(null); };

  const add = async (raw: string, sid: string, tag: string | null = null) => {
    const { text, category: c } = takeCategory(raw);
    const category = tag ?? c, name = capital(text);
    if (!name) { say('Type what to add first, like: winter boots → shoe rack'); return; }
    if (!spotOf.has(sid)) { say('That spot is gone (maybe deleted on the other phone)'); return; }
    try {
      const it = await store.add(name, sid, category);
      say(`Added “${name}” to ${spotOf.get(sid)?.label ?? 'it'}`);
      go(sid, it.id);
    } catch (e) { say(String((e as Error).message || e)); }
  };

  // ---------- saying it (the mic) ----------
  const micOk = canDictate() && (!!email || MIC_DEMO) && !offline;
  const micBtn = micOk && !dictating;   // one go at a time
  // the listening starts right here in the tap (an iPhone only lets a page listen straight after a tap)
  const startDictate = () => { const l = new Listener(); close(); setQuery(''); inputRef.current?.blur(); setSearching(false); setDictating(l); };
  // Claude works out the sentence (logged in only: the key is ours, on the server); the demo gets the word rules
  const understand = useCallback(async (said: string) => {
    const token = await (await loadSupa()).accessToken().catch(() => null);
    const floor = (s: SpotDef) => { const m = meta[s.id]; return !m ? '' : m.indoor ? FLOOR_NAME[m.level] : 'garden'; };
    return token ? askClaude(said, spots, floor, token) : null;
  }, [spots, meta]);
  const saveHeard = async (lines: Saved[], sid: string, detail: string) => {
    if (!spotOf.has(sid)) { say('That spot is gone (maybe deleted on the other phone)'); return; }
    setDictating(null);
    const exact = detail || null;
    // it's there already (unless you said a new "exactly where" for it, and the database can keep that)
    const already = (it: Item) => it.spotId === sid && (!exact || exact === it.detail || !store.details);
    const there = lines.filter(l => l.move && already(l.move)).length;
    const added: Item[] = [], moved: { it: Item; from: string }[] = [];
    let err = '';
    for (const l of lines) {
      try {
        if (l.move) {
          if (already(l.move)) continue;
          await store.move(l.move.id, sid, exact);
          moved.push({ it: l.move, from: l.move.spotId });
        } else {
          const { text, category } = takeCategory(l.name);
          if (text) added.push(await store.add(capital(text), sid, category, exact));
        }
      } catch (e) { err = String((e as Error).message || e); break; }
    }
    const names = [...added.map(i => i.name), ...moved.map(m => m.it.name)];
    const what = names.length === 1 ? `“${names[0]}”` : names.length === 2 ? `“${names[0]}” and “${names[1]}”` : `${names.length} things`;
    const verb = !moved.length ? 'Added' : !added.length ? 'Moved' : 'Put';
    const undo = () => {
      setToast(null);
      safely(Promise.all([...added.map(i => store.remove(i.id)), ...moved.filter(m => spotOfRef.current.has(m.from)).map(m => store.move(m.it.id, m.from, m.it.detail ?? null))]));
    };
    const left = lines.length - there - names.length;   // not saved
    // the exact place needs 06_exact_place.sql: everything else is saved, and it says what's missing
    const noExact = exact && !store.details && names.length ? ' (not exactly where yet: that needs 06_exact_place.sql run in Supabase)' : '';
    if (err) say(names.length ? `${verb} ${what}; ${left === 1 ? 'one more' : `${left} more`} didn’t save: ${err}` : err, names.length ? undo : undefined);
    else if (names.length) say(`${verb} ${what} to ${label(sid)}${noExact}`, undo);
    go(sid, added[0]?.id ?? moved[0]?.it.id ?? lines[0]?.move?.id ?? null);
  };

  // what the box means right now: adding ("thing → place") or searching
  const tagged = takeCategory(query);   // "#clothes" can go anywhere in the line
  const adding = splitAdd(tagged.text, true);   // "scissors →" (no place yet) lists the spots to pick from
  const ranked = adding ? rankSpots(adding.place, spots, id => meta[id]?.level) : [];
  const sure = adding?.place ? confidentSpot(ranked) : null;
  const sureExact = !!sure && ranked[0].score >= 0.99;   // or only after a typo ("wardobe"): then it asks "did you mean"
  // you already have one with that name: the line moves it instead of adding a second one (unless you say so)
  const twin = adding && twinOk !== query ? items.find(i => sameName(i.name, adding.item)) ?? null : null;
  const like = adding && !twin && sure ? findItems(adding.item, items) : null;
  const alike = like && !like.partly ? like.found.filter(i => i.spotId !== sure!.id).slice(0, 1) : [];
  const putHere = (sid: string) => {
    if (!adding) return;
    if (!twin) { add(adding.item, sid, tagged.category); return; }
    moveHere(twin, sid);
    if (tagged.category && tagged.category !== twin.category) safely(store.edit(twin.id, { category: tagged.category }));
  };
  const isAdd = !!adding;
  // things whose spot is gone (a pin deleted on the other phone while something moved into it)
  const lost = useMemo(() => (ready ? items.filter(i => !spotOf.has(i.spotId)) : []), [ready, items, spotOf]);
  const openThing = (id: string) => { inputRef.current?.blur(); setSearching(false); setPie({ kind: 'thing', id, x: window.innerWidth / 2, y: window.innerHeight / 2 }); };
  const { foundItems, partly, foundSpots, hits } = useMemo(() => {
    const { found: fi, partly } = !isAdd && query.trim() ? findItems(query, items) : { found: [], partly: false };
    const fs = !isAdd && query.trim() ? searchSpots(query, spots) : [];
    // the spots a search points at light up; the rest fade while you type
    return { foundItems: fi, partly, foundSpots: fs, hits: new Set([...fi.map(i => i.spotId), ...fs.map(s => s.id)]) };
  }, [isAdd, query, items, spots]);

  const onEnter = () => {
    if (adding && sure) putHere(sure.id);
    else if (!adding && foundItems[0] && !partly) go(foundItems[0].spotId, foundItems[0].id);
    else if (!adding && foundSpots[0]) go(foundSpots[0].id);
  };

  // the results stay open while focus is in the box or in the list under it (Tab reaches the chips)
  const blurT = useRef(0);
  const leaveSearch = (e: React.FocusEvent) => {
    const to = e.relatedTarget as HTMLElement | null;
    if (to && (to === inputRef.current || to.closest('.results'))) return;
    clearTimeout(blurT.current);
    blurT.current = window.setTimeout(() => setSearching(false), 150);
  };

  // ---------- drop a pin ----------
  const startPin = (carry?: string) => {
    const v = viewRef.current;
    if (!v) return;
    close(); setQuery(''); setDictating(null);
    v.placing = true;
    setPlacing({ at: null, carry });
  };
  const pendingGo = useRef<string | null>(null);
  const cancelPin = () => { if (viewRef.current) viewRef.current.placing = false; setPlacing(null); };
  const savePin = async (name: string, first: string) => {
    const at = placing?.at, carry = placing?.carry;
    if (!at) return;
    const id = newPinId();
    try {
      await store.saveSpot({ id, name, pos: at.pos, level: at.level });
      if (viewRef.current) viewRef.current.placing = false;
      setPlacing(null);
      if (carry && itemsRef.current.some(i => i.id === carry)) await store.move(carry, id);
      else if (first.trim()) { const { text, category } = takeCategory(first); if (text) await store.add(capital(text), id, category); }
      say(`Pinned “${name}”`);
      pendingGo.current = id;   // opens once the new pin is in the house (next render)
    } catch (e) { say(String((e as Error).message || e)); }
  };

  // ---------- keys ----------
  // Sims 2 keys (not while typing): Page Up / Down = floors, Home / End = walls (on a MacBook: fn + arrows),
  // arrows / WASD slide (Shift = faster), < > turn, + - zoom, M = what a drag does, / = search, Esc = close
  const escRef = useRef<() => boolean>(() => false);
  escRef.current = () => {
    if (help || acct) { setHelp(false); setAcct(false); return true; }
    if (pie) { setPie(null); return true; }
    if (dictating) { setDictating(null); return true; }
    if (placing) { cancelPin(); return true; }
    if (spotId) { close(); return true; }
    return false;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (!v || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, select, textarea, .pie')) return;
      if (e.key === 'Escape') { if (escRef.current()) e.preventDefault(); return; }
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
  useEffect(() => { try { localStorage.setItem(DOTS_KEY, dots ? 'on' : 'off'); } catch { /* fine */ } }, [dots]);

  const v = viewRef.current;
  const spot = spotId ? spotOf.get(spotId) : undefined;
  useEffect(() => {
    if (!settled) return;
    viewRef.current?.startIntro();
    const t = setTimeout(() => setCurtain(false), 400);
    return () => clearTimeout(t);
  }, [settled]);
  // The offline copy (scripts/sw.js) is only for the two of us (finding with no signal), so it's set up once someone
  // is logged in, a few seconds after the house is in. Visitors to the demo don't download the login code and the
  // estate for nothing, and a copy left from before (or after logging out) is taken away (code review, Dec 5).
  useEffect(() => {
    if (!settled || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    const sw = navigator.serviceWorker;
    if (!email) {
      if (hasSession()) return;   // still logging in: wait for that
      const t = setTimeout(() => {
        sw.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
        caches.keys().then(ks => ks.filter(k => k.startsWith('ow-')).forEach(k => caches.delete(k))).catch(() => {});
      }, 3000);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => sw.register('/sw.js').catch(() => {}), 3000);
    return () => clearTimeout(t);
  }, [settled, email]);
  useEffect(() => { if (spotId && !spotOf.has(spotId)) close(); });   // its pin was removed (here or on the other phone)
  useEffect(() => { const id = pendingGo.current; if (id && spotOf.has(id)) { pendingGo.current = null; go(id); } });
  // a pin tapped where the "New pin" card will cover it: slide the view so you can still see it
  const placedAt = placing?.at;
  useEffect(() => {
    const v = viewRef.current;
    if (!v || !placedAt) return;
    const p = v.screenSpots().get(NEW_PIN), ins = cardInsets();
    const covered = hiddenAt(p, ins);
    if (covered) { v.insets = ins; v.focusSpot(NEW_PIN, true); }
  }, [placedAt]);

  const custom = spot ? customs.find(c => c.id === spot.id) : undefined;
  const rename = (name: string) => {
    if (!spot) return;
    const base = SPOTS.find(s => s.id === spot.id);
    if (base && (!name || name === base.label)) {   // back to its own name
      if (custom?.hidden) safely(store.saveSpot({ ...custom, name: base.label }));   // (the row also keeps its dot hidden)
      else if (custom) safely(store.removeSpot(spot.id));
      return;
    }
    if (!name) return;
    safely(store.saveSpot({ id: spot.id, name, pos: custom?.pos ?? null, level: custom?.level ?? null, hidden: custom?.hidden }));
  };

  // ---------- what the round menus do ----------
  const label = (sid: string) => spotOf.get(sid)?.label ?? 'there';
  const moveThing = (it: Item, to: string) => {
    const from = it.spotId;
    if (!spotOf.has(to)) { say('That spot is gone (maybe deleted on the other phone)'); return; }
    store.move(it.id, to).then(() => {
      say(`Moved “${it.name}” to ${label(to)}`, () => { setToast(null); if (spotOfRef.current.has(from)) safely(store.move(it.id, from, it.detail ?? null)); else say('Its old spot is gone'); });
      go(to, it.id);
    }, e => say(String(e.message || e)));
  };
  // "boots → hall cupboard" when you already have boots: they move (or, if they're there already, it shows them)
  const moveHere = (it: Item, to: string) => { if (it.spotId === to) go(to, it.id); else moveThing(it, to); };
  const throwOut = (it: Item, done: string) => {
    if (editId === it.id) setEditId(null);
    safely(store.remove(it.id).then(() => say(`${done} “${it.name}”`, () => { safely(store.restore(it)); setToast(null); })));
  };
  // a pin goes with what's in it: moved somewhere else first, or deleted too (Undo brings it all back)
  const removePin = async (pid: string, to: string | null) => {
    const keep = customs.find(c => c.id === pid);
    if (!keep) return;
    const things = itemsRef.current.filter(i => i.spotId === pid);
    if (spotId === pid) close();
    try {
      await Promise.all(things.map(t => (to ? store.move(t.id, to) : store.remove(t.id))));
      await store.removeSpot(pid);
    } catch (e) { say(String((e as Error).message || e)); return; }
    const what = !things.length ? '' : to ? `, ${things.length === 1 ? 'its thing' : 'its things'} went to ${label(to)}` : things.length === 1 ? ' and the thing in it' : ` and the ${things.length} things in it`;
    say(`Deleted the pin “${keep.name}”${what}`, () => {
      setToast(null);
      safely(store.saveSpot(keep).then(() => Promise.all(things.map(t => (to ? store.move(t.id, pid, t.detail ?? null) : store.restore(t))))));
    });
  };
  // a built-in spot's dot can be hidden (it still shows when it's open or a search finds it)
  const setHidden = (sid: string, hide: boolean) => {
    const base = SPOTS.find(s => s.id === sid), c = customs.find(x => x.id === sid);
    if (!base) return;
    const name = c?.name ?? base.label;
    const plain = !c || (c.name === base.label && !c.pos);   // the row would only be there to hide the dot
    const save = (h: boolean) => (!h && plain ? store.removeSpot(sid) : store.saveSpot({ id: sid, name, pos: c?.pos ?? null, level: c?.level ?? null, hidden: h }));
    safely(save(hide).then(() => say(hide ? `Hid the dot on ${name}. Tap the furniture to show it again` : `The dot on ${name} is back`, () => { safely(save(!hide)); setToast(null); })));
  };
  const hiddenIds = useMemo(() => new Set(customs.filter(c => c.hidden).map(c => c.id)), [customs]);

  // Move to › floor › room › spot (a room with one spot, or a floor with one room, skips a step)
  const moveTree = (except: string, run: (to: string) => void): PieItem[] => {
    const floors: PieItem[] = [];
    for (const f of ['ground floor', 'upstairs', 'attic', 'garden']) {
      const here = spots.filter(s => s.id !== except && where(s.id) === f);
      if (!here.length) continue;
      const rooms = new Map<string, SpotDef[]>();
      for (const s of here) { const r = s.mine ? 'Your pins' : s.room || capital(f); rooms.set(r, [...(rooms.get(r) ?? []), s]); }
      const leaf = (s: SpotDef): PieItem => ({ label: s.label, run: () => run(s.id) });
      const sub = rooms.size === 1 ? here.map(leaf) : [...rooms].map(([r, ss]) => (ss.length === 1 ? leaf(ss[0]) : { label: r, sub: ss.map(leaf) }));
      floors.push({ label: capital(f), sub });
    }
    return floors;
  };
  const lend = (it: Item, to: string) => safely(store.lend(it.id, to).then(() => say(`Lent “${it.name}” to ${to}`)));
  const gotBack = (it: Item) => safely(store.lend(it.id, null).then(() => say(`“${it.name}” is back`, () => { setToast(null); lend(it, it.lentTo!); })));
  const editThing = (id: string, lending: boolean) => {
    if (offline) { say(OFFLINE); return; }   // say so now, not after typing it all in
    setCardMode('list'); setEditLend(lending); setEditId(id);
  };
  const thingMenu = (it: Item): PieItem[] => [
    { label: 'Move to', sub: [...moveTree(it.spotId, to => moveThing(it, to)), { label: 'A new pin', run: () => startPin(it.id) }] },
    { label: 'Edit', run: () => editThing(it.id, false) },
    it.lentTo
      ? { label: 'Got it back', hint: it.lentTo, run: () => gotBack(it) }
      : { label: 'Lend', run: () => editThing(it.id, true) },
    { label: 'Throw out', sub: [
      { label: 'Bin', run: () => throwOut(it, 'Binned') },
      { label: 'Recycle', run: () => throwOut(it, 'Recycled') },
      { label: 'Give away', run: () => throwOut(it, 'Gave away') },
    ] },
    { label: 'Delete', danger: true, run: () => throwOut(it, 'Deleted') },
  ];
  const spotMenu = (s: SpotDef): PieItem[] => {
    const v = viewRef.current, n = items.filter(i => i.spotId === s.id).length;
    const list: PieItem[] = [{ label: 'Look inside', hint: count(items, s.id), run: () => lookInside(s.id) }];
    if (v?.canOpen(s.id)) { const open = v.isOpen(s.id); list.push({ label: open ? 'Close' : 'Open', run: () => { if (lookedIn.current === s.id) { clearTimeout(lookT.current); lookedIn.current = null; } v.setOpen(s.id, !open); } }); }
    list.push(
      { label: 'Add a thing', run: () => { showSpot(s.id); setCardMode('add'); } },
      { label: 'Rename', run: () => { showSpot(s.id); setCardMode('rename'); } },
    );
    if (s.mine) list.push(n
      ? { label: 'Delete pin', danger: true, sub: [
        { label: n === 1 ? 'Move its thing to' : 'Move its things to', sub: moveTree(s.id, to => removePin(s.id, to)) },
        { label: n === 1 ? 'Delete it too' : 'Delete them too', danger: true, run: () => removePin(s.id, null) },
      ] }
      : { label: 'Delete pin', danger: true, run: () => removePin(s.id, null) });
    else list.push(hiddenIds.has(s.id) ? { label: 'Show dot', run: () => setHidden(s.id, false) } : { label: 'Hide dot', run: () => setHidden(s.id, true) });
    return list;
  };
  const pieSpot = pie?.kind === 'spot' ? spotOf.get(pie.id) : undefined;
  const pieThing = pie?.kind === 'thing' ? items.find(i => i.id === pie.id) : undefined;
  useEffect(() => { if (pie && !pieSpot && !pieThing) setPie(null); }, [pie, pieSpot, pieThing]);   // removed meanwhile (maybe on the other phone)

  const markers = useMemo(() => {
    const out = new Map<string, number>();   // things lent out from each spot (a little arrow on its dot)
    for (const i of lentOut) out.set(i.spotId, (out.get(i.spotId) ?? 0) + 1);
    const list = spots.map(s => ({ id: s.id, label: s.label, mine: !!s.mine, hidden: hiddenIds.has(s.id), out: out.get(s.id) ?? 0, floor: floorOf(meta[s.id]) }));
    if (placedAt) list.push({ id: NEW_PIN, label: 'New pin', mine: true, hidden: false, out: 0, floor: floorOf(meta[NEW_PIN]) });
    return list;
  }, [spots, placedAt, hiddenIds, lentOut, meta]);
  // how many things on each floor, beside the little house
  const floorCounts = useMemo(() => {
    const c: Record<FloorKey, number> = { ground: 0, up: 0, attic: 0, garden: 0 };
    for (const i of items) { const m = meta[i.spotId]; if (m) c[floorOf(m)]++; }
    return c;
  }, [items, meta]);
  const sel = placing?.at ? NEW_PIN : spotId;
  const typing = !!query.trim();

  const est = useEstate(view, v, () => say('Couldn’t load the estate. Try again?'));
  const initial = email ? ([...email.trim()][0] ?? '').toUpperCase() : '';
  const offlineTap = () => { say(stale !== null ? offlineNote(stale) : OFFLINE); if (stale !== null && navigator.onLine) retry.current(); };

  return (
    <div className={`app find${typing || searching ? ' typing' : ''}${spot || placing?.at || dictating ? ' has-spot' : ''}${placing ? ' placing' : ''}`}>
      {/* no app name on the screen for now (Mimi, Dec 4); screen readers still get it */}
      <h1 className="sr">Wachthaus: Finding my stuff</h1>
      <div className="stage" ref={stageRef} aria-label="3D view of the house" />
      {ready && v && (
        <Markers
          v={v} list={markers} sel={sel} hits={typing ? hits : null} dots={dots}
          onPick={(id, el) => { if (id === NEW_PIN) return; const r = el.getBoundingClientRect(); openSpot.current(id, r.left + r.width / 2, r.top + r.height / 2); }}
        />
      )}

      <p className="signed">Made by Mimi with Claude</p>

      {tour && !curtain && (
        <section className="tour glass" aria-label="Quick tour">
          <h2>Quick tour</h2>
          <ul>
            <li><Ico n={WALL_ICON.cut} />Walls: up, cutaway or down</li>
            <li><Ico n="home" /><span>Tap a floor on the little house, or its arrows<span className="ph">, or swipe it</span></span></li>
            <li><Ico n="turnR" /><span>Turn the house<span className="lp"> and zoom</span><span className="ph">, pinch to zoom</span></span></li>
            <li><Ico n="more" /><span>Drag, look, garden and the sun<span className="ph">, the estate, help and log in</span></span></li>
            <li><Ico n="dots" />Dots: where things are stored</li>
            <li><Ico n="pinPlus" />Drop a pin anywhere else</li>
          </ul>
          <button className="pill" onClick={endTour}>Got it</button>
        </section>
      )}

      {placing ? (
        <div className="findbar placing-bar" role="status">
          <span className="banner">{placing.at ? 'Name your pin' : placing.carry ? 'Tap where it goes' : 'Tap where it is'}</span>
          <button className="pill soft glass" onClick={cancelPin}>Cancel</button>
        </div>
      ) : (
        <div className="findbar">
          <form className="search glass" onSubmit={e => { e.preventDefault(); onEnter(); }} role="search">
            <Ico n="search" className="lens" />
            <input
              ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
              onFocus={() => { clearTimeout(blurT.current); setSearching(true); }} onBlur={leaveSearch}
              onKeyDown={e => { if (e.key === 'Escape') { if (query) setQuery(''); else inputRef.current?.blur(); } }}
              placeholder={wide() ? 'Find, or add: boots → shoe rack' : 'Find, or add'} aria-label="Find something, or add it with thing → place"
              autoComplete="off" enterKeyHint="go" spellCheck={false}
            />
            {query
              ? <button type="button" className="clear" aria-label="Clear" onClick={() => setQuery('')}><Ico n="x" /></button>
              : micBtn && <button type="button" className="clear mic" aria-label="Say where you put something" title="Say where you put something" onClick={startDictate}><Ico n="mic" /></button>}
          </form>
          {/* walls up hides the dots inside, so the button only looks on when they can show; a tap then cuts the walls away */}
          <button className="round glass" aria-pressed={dots && view?.walls !== 'up'} aria-label="Dots"
            onClick={() => { if (view?.walls === 'up') { setDots(true); viewRef.current?.setWalls('cut'); } else setDots(d => !d); }}
            title={view?.walls === 'up' ? 'Cut the walls away to show the dots' : 'Show the dots on the storage spots'}>
            <Ico n="dots" />
          </button>
          <button className="round glass" aria-label="Drop a pin" onClick={() => startPin()} title="Drop a pin for a place that isn't a cupboard or a shelf">
            <Ico n="pinPlus" />
          </button>
          {(typing || (searching && !spot)) && (
            <div className="results" onPointerDown={e => e.preventDefault()} onBlur={leaveSearch}>
              {!typing ? (
                <>
                  <p className="lead">Find by category</p>
                  <div className="chips">
                    {categories.filter(c => items.some(i => i.category === c)).map(c => (
                      <button key={c} className="chip" onClick={() => setQuery(c)}>{c}</button>
                    ))}
                  </div>
                  <p className="hint">Or type what you’re looking for. To add something: <b>boots → shoe rack</b>.</p>
                  {recent.length > 0 && (
                    <>
                      <p className="lead">Moved lately</p>
                      {recent.map(it => {
                        const who = store.who(it.movedBy);
                        return (
                          <button key={it.id} className="row" onClick={() => go(it.spotId, it.id)}>
                            <span>{it.name}</span><small>{who ? `${capital(who)} moved it` : 'Moved'} to {label(it.spotId)} {when(it.movedAt!)}</small>
                          </button>
                        );
                      })}
                    </>
                  )}
                  {lentOut.length > 0 && (
                    <>
                      <p className="lead">Lent out</p>
                      {lentOut.map(it => (
                        <button key={it.id} className="row" onClick={() => (spotOf.has(it.spotId) ? go(it.spotId, it.id) : openThing(it.id))}>
                          <span>{it.name}</span><small>{it.lentTo} has it, {since(it.lentAt)}</small>
                        </button>
                      ))}
                    </>
                  )}
                  {lost.length > 0 && (
                    <>
                      <p className="lead">Lost things</p>
                      {lost.map(it => (
                        <button key={it.id} className="row" onClick={() => openThing(it.id)}>
                          <span>{it.name}</span><small>Its spot is gone. Tap to move it</small>
                        </button>
                      ))}
                    </>
                  )}
                </>
              ) : adding ? (() => {
                const others = ranked.filter(r => r.spot !== sure);
                const matches = others.filter(r => r.score > 0);
                // a short list of the likely ones first; everything only when nothing fits or you ask for it
                const all = !adding.place || moreFor === adding.place || (!sure && !matches.length);
                const chips = all ? others : matches.slice(0, sure ? 4 : 5);
                const tw = twin && spotOf.get(twin.spotId);
                return (
                  <>
                    {twin
                      ? <p className="lead">You already have <b>{twin.name}</b>{tw ? <>, in {tw.label}</> : null}. Move it to…</p>
                      : <p className="lead">Add <b>{capital(adding.item)}</b> to…</p>}
                    {sure && !sureExact && <p className="hint">No spot called “{adding.place}”. Did you mean:</p>}
                    {sure && (
                      <button className="row main" onClick={() => putHere(sure.id)}>
                        <span>{twin?.spotId === sure.id ? `It’s in ${sure.label} already` : sure.label}</span><small>{place(sure.room, where(sure.id))}</small><kbd>Enter</kbd>
                      </button>
                    )}
                    {!sure && adding.place && <p className="hint">{matches.length ? 'Which one?' : <>No spot called “{adding.place}” yet. Pick one:</>}</p>}
                    <div className="chips">
                      {chips.map(r => (
                        <button key={r.spot.id} className="chip" onClick={() => putHere(r.spot.id)}>
                          {r.spot.label} <small>{capital(where(r.spot.id))}</small>
                        </button>
                      ))}
                      {!all && others.length > chips.length && <button className="chip more" onClick={() => setMoreFor(adding.place)}>More spots…</button>}
                    </div>
                    {twin && <p className="hint"><button className="link" onClick={() => setTwinOk(query)}>Add a second one instead</button></p>}
                    {alike.map(it => (
                      <p key={it.id} className="hint"><button className="link" onClick={() => moveHere(it, sure!.id)}>Or move your {it.name} there</button> (now in {spotOf.get(it.spotId)?.label ?? 'no spot'})</p>
                    ))}
                  </>
                );
              })() : (
                <>
                  {(!foundItems.length || partly) && !foundSpots.length && (() => {
                    const name = capital(thingName(query));
                    return (
                      <>
                        <p className="hint">Nothing called “{name}” yet.</p>
                        <button className="row" onClick={() => { setQuery(name + ' → '); inputRef.current?.focus(); }}>
                          <span>Add “{name}”</span><small>Then pick where it goes</small>
                        </button>
                        {partly && <p className="hint">Partly matching:</p>}
                      </>
                    );
                  })()}
                  {foundItems.map(it => {
                    const s = spotOf.get(it.spotId);
                    return (
                      <button key={it.id} className="row" onClick={() => (s ? go(it.spotId, it.id) : openThing(it.id))}>
                        <span>{it.name}{it.category && <em className="tag">{it.category}</em>}{it.lentTo && <em className="tag lent">lent out</em>}</span>
                        <small>{it.lentTo && s ? `Lent to ${it.lentTo} ${since(it.lentAt)}, goes back in ${s.label}`
                          : s ? `${s.label}${it.detail ? ` (${it.detail.charAt(0).toLowerCase() + it.detail.slice(1)})` : ''}, ${place(s.room, where(it.spotId)).toLowerCase()}` : 'Lost: its spot is gone. Tap to move it'}</small>
                      </button>
                    );
                  })}
                  {foundSpots.map(s => (
                    <button key={s.id} className="row spot" onClick={() => go(s.id)}>
                      <span>{s.label}</span><small>{place(s.room, where(s.id))}, {count(items, s.id)}</small>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* top right: the castle estate, help and you (on a phone these three are in the bottom bar's ⋯) */}
      <div className="topr">
        {offline && <button className="offchip glass" onClick={offlineTap}><Ico n="offline" />Offline</button>}
        {view?.ready && (
          <button className={`round glass tb estate${est.on ? ' on' : ''}`} onClick={est.go} aria-busy={est.loading} aria-label={est.label}
            title={est.on ? 'Back to our house' : 'See the castle estate round the house'}>
            <Ico n={est.on ? 'home' : 'castle'} />
          </button>
        )}
        <button className="round glass tb" aria-label="Help" title="Help" aria-expanded={help} aria-controls="helpcard" onClick={() => { setAcct(false); setHelp(h => !h); }}>
          <Ico n="help" />
        </button>
        {email
          ? <button className="round glass tb you" aria-label={`Logged in as ${email}`} title={`Logged in as ${email}`} aria-expanded={acct} aria-controls="acct" onClick={() => { setHelp(false); setAcct(a => !a); }}>{initial}</button>
          : <button className="round glass tb" aria-label="Log in" title="Log in (for people who live here)" onClick={() => setLoginOpen(true)}><Ico n="person" /></button>}
      </div>
      {est.loading && <p className="estate-load" role="status">{est.label}</p>}
      {help && (
        <section className="pop helpcard glass" id="helpcard" aria-label="Help" tabIndex={-1}>
          <p className="about">A 3D map of our house, so I can find my stuff. Built so far: the house, furniture, finding my stuff and doors that open. Made in Blender (Python scripts) + React and three.js, on Vercel and Supabase. Designed by me, coded by Claude.</p>
          <p className="keys">Drag to spin and tilt, Shift + drag to slide, scroll to zoom. Keys: arrows/WASD move, &lt; &gt; turn, + − zoom, Page Up/Down floors, Home/End walls (Mac: fn + arrows), M drag slides, / search.</p>
          <p className="touch">One finger turns the house, two fingers slide it or pinch to zoom. Tap the little house's arrows, or swipe it up or down, to change floors.</p>
          <p className="how">Add things in one line: <b>winter boots → shoe rack</b>. Add <b>#clothes</b> to file it under a category.</p>
          {micOk && <p className="how">Or tap the mic and say it: <b>gloves, scarf and hat in the wardrobe</b>.</p>}
          <button className="pill soft" onClick={() => { setHelp(false); setTour(true); }}>Show the quick tour</button>
        </section>
      )}
      {acct && email && (
        <section className="pop acct glass" id="acct" aria-label="Your login" tabIndex={-1}>
          <p className="who">Logged in as <b>{email}</b></p>
          {!offline && <SetPassword />}
          <button className="pill soft" onClick={() => { setAcct(false); logout(); }}>Log out</button>
        </section>
      )}

      {placing?.at ? (
        <NewPin key="new" where={where(NEW_PIN)} floor={floorOf(meta[NEW_PIN])} carry={items.find(i => i.id === placing.carry) ?? null} onSave={savePin} onCancel={cancelPin} />
      ) : dictating ? (
        <DictateCard
          key={String(dictating.id)} listener={dictating} again={() => new Listener()}
          spots={spots} items={items} levelOf={levelOf} placeOf={placeOf} understand={store.kind === 'real' ? understand : undefined}
          onSave={saveHeard} onCancel={() => setDictating(null)}
        />
      ) : spot && !typing ? (
        <SpotCard
          key={spot.id}
          spot={spot} where={where(spot.id)} floor={floorOf(meta[spot.id])} items={items.filter(i => i.spotId === spot.id)} hi={itemId} categories={categories} note={movedNote}
          view={cardView} onView={setCardView}
          hidden={hiddenIds.has(spot.id)} mode={cardMode} onMode={setCardMode} editId={editId} onEditId={setEditId}
          editLend={editLend} borrowers={borrowers} onLend={(it, to) => lend(it, to)}
          onClose={close}
          onRename={rename}
          onRemovePin={() => removePin(spot.id, null)}
          onShowDot={() => setHidden(spot.id, false)}
          onAdd={name => add(name, spot.id)}
          onEdit={(id, patch) => safely(store.edit(id, patch))}
          onThing={(id, el) => {
            // the menu pops out beside the card (laptop) or above it (phone), so it doesn't sit on the list
            const r = el.getBoundingClientRect(), c = el.closest('.card')!.getBoundingClientRect();
            const roomLeft = c.left >= window.innerWidth - c.right;
            setPie(wide() ? { kind: 'thing', id, x: roomLeft ? c.left - 230 : c.right + 230, y: r.top + r.height / 2 } : { kind: 'thing', id, x: window.innerWidth / 2, y: c.top - 160 });
          }}
        />
      ) : null}

      {pie && (pieSpot || pieThing) && (
        <Pie
          key={`${pie.kind}:${pie.id}:${pie.x}:${pie.y}`} x={pie.x} y={pie.y} hub={<Sun size={42} bare />}
          title={pieSpot ? pieSpot.label : pieThing!.name}
          items={pieSpot ? spotMenu(pieSpot) : thingMenu(pieThing!)}
          onClose={() => setPie(null)}
        />
      )}

      {view && (
        <>
          <LittleHouse level={view.level} counts={floorCounts} onLevel={l => { v?.setLevel(l); if (tour) endTour(); }} />
          <ViewBar view={view} v={v} onUse={tour ? endTour : undefined} extra={
            <div className="mrows ph">
              {view.ready && <button className="mrow go" onClick={est.go} aria-busy={est.loading}><Ico n={est.on ? 'home' : 'castle'} />{est.label}</button>}
              <button className="mrow go" onClick={() => { setAcct(false); setHelp(true); }}><Ico n="help" />Help and the quick tour</button>
              {email
                ? <button className="mrow go" onClick={() => { setHelp(false); setAcct(true); }}><span className="you-dot" aria-hidden="true">{initial}</span>Logged in as {email}</button>
                : <button className="mrow go" onClick={() => setLoginOpen(true)}><Ico n="person" />Log in</button>}
            </div>
          } />
        </>
      )}
      {LAB && <Lab v={v} ready={ready} appLook={view?.look} />}

      {curtain && (
        <div className={`loading${settled ? ' done' : ''}`} role="status" aria-label="Loading the house">
          <Sun size={64} className="spin" />
          <h2>Wachthaus: Finding my stuff</h2>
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

// Login emails can carry a code to type in as well (see supabase/README.md). Off until the email template has the
// code in it: Supabase only lets you change the template with your own email sender (Mimi, Dec 4).
const CODE_IN_EMAIL = false;

// opened from the home screen (an iPhone keeps that app's logins apart from Safari's, so a login link can't reach it)
const homeApp = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

function Login(p: { onClose: () => void; onSent: () => void }) {
  const [mail, setMail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'checking'>('idle');
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const [withPw, setWithPw] = useState(homeApp);   // the home-screen app: the password straight away
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const logIn = async () => {
    setBusy(true); setErr('');
    try { p.onSent(); const m = await loadSupa(); await m.logInWithPassword(mail.trim(), pw); }   // logged in: the page takes it from here
    catch (e) { setErr(String((e as Error).message || e)); }
    setBusy(false);
  };
  const send = async () => {
    setState('sending'); setErr('');
    try { const m = await loadSupa(); await m.sendLoginLink(mail.trim()); setState('sent'); p.onSent(); }
    catch (e) { setErr(String((e as Error).message || e)); setState('idle'); }
  };
  // the code from the email works too (an email app that checks links can use the link up before you tap it)
  const check = async () => {
    setState('checking'); setErr('');
    try { const m = await loadSupa(); await m.verifyCode(mail.trim(), code.replace(/\D/g, '')); }   // logged in: the page takes it from here
    catch (e) { setErr(String((e as Error).message || e)); setState('sent'); }
  };
  return (
    <div className="scrim" onClick={e => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="login-title">
        <div className="head"><h2 id="login-title">Log in</h2><button className="x" aria-label="Close" onClick={p.onClose}>×</button></div>
        {state === 'sent' || state === 'checking' ? (
          <form onSubmit={e => { e.preventDefault(); if (code.replace(/\D/g, '').length >= 6) check(); }}>
            <p>If <b>{mail}</b> is invited, a login link is on its way. Open it on this device; this page logs in by itself. (Asked a few times? A new one can take a minute.)</p>
            {CODE_IN_EMAIL && <>
              <p className="hint">Or type the code from the email:</p>
              <input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" aria-label="Code from the email" maxLength={12} />
              {err && <p className="err" role="alert">{err}</p>}
              <button className="pill" disabled={state === 'checking' || code.replace(/\D/g, '').length < 6}>{state === 'checking' ? 'Checking…' : 'Log in'}</button>
            </>}
          </form>
        ) : (
          <form onSubmit={e => { e.preventDefault(); if (!mail.includes('@')) return; if (withPw) { if (pw) logIn(); } else send(); }}>
            <p className="hint">{withPw ? 'For people who live here.' : 'For people who live here. We email you a link, no password.'}</p>
            <input type="email" required autoFocus value={mail} onChange={e => setMail(e.target.value)} placeholder="you@example.com" aria-label="Email" autoComplete={withPw ? 'username' : 'email'} />
            {withPw && <input type="password" required value={pw} onChange={e => setPw(e.target.value)} placeholder="Password" aria-label="Password" autoComplete="current-password" />}
            {err && <p className="err" role="alert">{err}</p>}
            {withPw
              ? <button className="pill" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
              : <button className="pill" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send me a link'}</button>}
            <button type="button" className="link" onClick={() => { setWithPw(w => !w); setErr(''); }}>{withPw ? 'Email me a link instead' : 'Use my password'}</button>
          </form>
        )}
      </div>
    </div>
  );
}

// In the ? card when you're logged in: a password for the app on the home screen (see logInWithPassword)
function SetPassword() {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);   // no second box to type it again: see it instead
  const [state, setState] = useState<'idle' | 'saving' | 'done'>('idle');
  const [err, setErr] = useState('');
  const save = async () => {
    setState('saving'); setErr('');
    try { const m = await loadSupa(); await m.setPassword(pw); setState('done'); setPw(''); }
    catch (e) { setErr(String((e as Error).message || e)); setState('idle'); }
  };
  if (state === 'done') return <p className="how">Password saved. Log in with it in the app on your home screen.</p>;
  if (!open) return <p className="how">On the home screen of an iPhone? That app needs a password: <button className="link" onClick={() => setOpen(true)}>Set a password</button></p>;
  return (
    <form className="setpw" onSubmit={e => { e.preventDefault(); if (pw.length >= 8) save(); }}>
      <label><span>New password</span>
        <span className="pwrow">
          <input type={show ? 'text' : 'password'} autoFocus value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" minLength={8} placeholder="8 letters or more" />
          <button type="button" className="link" onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</button>
        </span>
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="pill" disabled={state === 'saving' || pw.length < 8}>{state === 'saving' ? 'Saving…' : 'Save password'}</button>
    </form>
  );
}

// The phone's keyboard covers the bottom of the screen without making the page any shorter, so a card at the
// bottom (or a long one) would sit under it, as Mimi found with "Add a thing" from the round menu (Dec 5).
// While it's up, the page gets a "kb" class and the keyboard's height, and the card moves up above it.
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport, root = document.documentElement;
    if (!vv) return;
    const on = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const open = kb > 80;
      root.style.setProperty('--kb', `${kb}px`);
      root.style.setProperty('--vtop', `${Math.round(vv.offsetTop)}px`);
      root.style.setProperty('--vh', `${Math.round(vv.height)}px`);
      if (root.classList.contains('kb') !== open) root.classList.toggle('kb', open);
      requestAnimationFrame(() => {
        // the box you're typing in stays in sight inside the card, and the dotted line follows the card
        const a = document.activeElement as HTMLElement | null;
        if (open && a?.closest('.card')) a.scrollIntoView({ block: 'nearest' });
        redrawTether?.();
      });
    };
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    on();
    return () => { vv.removeEventListener('resize', on); vv.removeEventListener('scroll', on); root.classList.remove('kb'); };
  }, []);
}

// ---------- find my stuff ----------
// The castle estate round the house (Mimi, Dec 4): loads the first time you tap it, then glides up and out over
// the whole walled lot. Tapping again ("Back home") glides back to the start view. A round castle button top right on
// a laptop, a row in the bottom bar's ⋯ on a phone.
function useEstate(view: ViewState | null, v: HouseView | null, onError: () => void) {
  const [pct, setPct] = useState(0);
  const st = view?.estate ?? 'off', loading = st === 'loading', on = st === 'on';
  const go = () => {
    if (!v || loading) return;
    if (on) { v.setEstate(false); return; }
    setPct(0);
    v.setEstate(true, f => setPct(f)).catch(() => onError());
  };
  return { go, loading, on, label: on ? 'Back home' : loading ? `Loading the estate… ${Math.round(pct * 100)}%` : 'See the estate' };
}

// Dots on the storage spots, in the style of Mimi's cell model: a white dot with an ink outline in a soft halo.
// They follow the house every frame it's drawn; React only re-renders when the list changes.
// The open one is ink, your own pins have a dashed halo, search matches stay strong while the rest fade.
// The open dot is tied to its card by a dotted line (Mimi's pick, Dec 4), so you can see which spot the card is
// about even after you drag the card away. It runs from the dot to the nearest edge of the card.
let redrawTether: (() => void) | null = null;   // the card calls this while you drag it (no frame is drawn then)
function Markers(p: { v: HouseView; list: { id: string; label: string; mine: boolean; hidden: boolean; out: number; floor: FloorKey }[]; sel: string | null; hits: Set<string> | null; dots: boolean; onPick: (id: string, el: HTMLElement) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const tether = useRef<SVGSVGElement>(null);
  const { v } = p;
  useEffect(() => {
    const pts = new Map<string, ScreenSpot>();
    const draw = () => {
      v.screenSpots(pts);
      for (const el of box.current?.children ?? []) {
        const b = el as HTMLElement, q = pts.get(b.dataset.id!);
        const show = !!q?.on && b.dataset.want === '1';
        if (b.hidden !== !show) b.hidden = !show;
        if (show) b.style.transform = `translate3d(${q!.x.toFixed(1)}px, ${q!.y.toFixed(1)}px, 0)`;
      }
      const t = tether.current;
      if (!t) return;
      const q = p.sel ? pts.get(p.sel) : undefined;
      const card = q?.on ? document.querySelector<HTMLElement>('.find .card:not(.dictate)') : null;
      let ok = false;
      if (card) {
        // the nearest point on the card, a little in from its round corners (the line tucks under the card)
        const r = card.getBoundingClientRect();
        const cx = Math.min(Math.max(q!.x, r.left + 16), r.right - 16), cy = Math.min(Math.max(q!.y, r.top + 16), r.bottom - 16);
        const dx = cx - q!.x, dy = cy - q!.y, d = Math.hypot(dx, dy);
        if (d > 56) {   // (a dot right beside or under the card needs no line)
          const k = 14 / d, a = `${(q!.x + dx * k).toFixed(1)}`, b = `${(q!.y + dy * k).toFixed(1)}`;
          for (const l of t.children) { l.setAttribute('x1', a); l.setAttribute('y1', b); l.setAttribute('x2', cx.toFixed(1)); l.setAttribute('y2', cy.toFixed(1)); }
          ok = true;
        }
      }
      if (t.style.display !== (ok ? '' : 'none')) t.style.display = ok ? '' : 'none';
    };
    draw();
    redrawTether = draw;
    const settle = (e: AnimationEvent) => { if ((e.target as HTMLElement).classList?.contains('card')) draw(); };   // a card done popping in
    document.addEventListener('animationend', settle);
    // nothing to show (dots off, nothing open or found): no work per frame, and no wall check either
    const off = () => { document.removeEventListener('animationend', settle); if (redrawTether === draw) redrawTether = null; };
    if (!p.dots && !p.sel && !p.hits?.size) return off;
    v.onFrame = draw;
    v.recheckDots();   // (while nothing was showing, the view may have changed: walls cut, house turned)
    return () => { if (v.onFrame === draw) v.onFrame = undefined; off(); };
  }, [v, p.list, p.sel, p.hits, p.dots]);
  const selFloor = p.list.find(m => m.id === p.sel)?.floor ?? 'ground';
  return (
    <>
    <svg className="tether" data-f={selFloor} ref={tether} style={{ display: 'none' }} aria-hidden="true"><line className="halo" /><line className="ln" /></svg>
    <div className="markers" ref={box}>
      {p.list.map(m => {
        const sel = m.id === p.sel, hit = !!p.hits?.has(m.id);
        // switched off (or this one hidden): only the open one and search matches stay
        const want = sel || hit || (p.dots && !m.hidden);
        const dim = !!p.hits?.size && !hit && !sel;
        return (
          <button
            key={m.id} data-id={m.id} data-want={want ? '1' : '0'} hidden
            className={`mk ${m.floor}${sel ? ' sel' : ''}${hit ? ' hit' : ''}${dim ? ' dim' : ''}${m.mine ? ' mine' : ''}`}
            aria-label={m.out ? `${m.label}, ${m.out} lent out` : m.label} aria-haspopup="menu" onClick={e => p.onPick(m.id, e.currentTarget)}
          >
            <i />
            {m.out > 0 && <b className="out" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M3 7l4-4M4 3h3v3" /></svg></b>}
            <span className="tip" aria-hidden="true">{m.label}{m.out > 0 && <small> · {m.out} lent out</small>}</span>
          </button>
        );
      })}
    </div>
    </>
  );
}

// On a laptop you can drag the card anywhere by its top (the grab bar, the name), and the dotted line follows.
// It stays on screen, and opens in its usual place next time (remembering the spot you dragged it to is parked).
function useCardDrag() {
  const ref = useRef<HTMLElement>(null);
  const off = useRef({ x: 0, y: 0 });
  const grab = useRef<{ x0: number; y0: number; dx: number; dy: number; r: DOMRect } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // list to pictures, a thing added: keep a dragged card on screen, and the line follows the new edge
    const ro = new ResizeObserver(() => {
      const o = off.current;
      if (o.x || o.y) {
        const r = el.getBoundingClientRect(), m = 8;
        const y = o.y + Math.max(m - r.top, Math.min(0, window.innerHeight - m - r.bottom));   // (if it's taller than the window, its top stays on)
        const x = o.x + Math.max(m - r.left, Math.min(0, window.innerWidth - m - r.right));
        if (x !== o.x || y !== o.y) { off.current = { x, y }; el.style.translate = `${x}px ${y}px`; }
      }
      redrawTether?.();
    });
    ro.observe(el);
    const reset = () => { grab.current = null; el.classList.remove('dragging'); off.current = { x: 0, y: 0 }; el.style.translate = ''; redrawTether?.(); };
    window.addEventListener('resize', reset);
    return () => { ro.disconnect(); window.removeEventListener('resize', reset); };
  }, []);
  return {
    ref,
    'data-drag': '',
    onPointerDown: (e: RPointerEvent<HTMLElement>) => {
      const t = e.target as HTMLElement;
      if (!wide() || e.button !== 0 || !t.closest('.head, .grab') || t.closest('button, input, select, textarea, a, form')) return;
      grab.current = { x0: e.clientX, y0: e.clientY, dx: off.current.x, dy: off.current.y, r: e.currentTarget.getBoundingClientRect() };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('dragging');
      e.preventDefault();
    },
    onPointerMove: (e: RPointerEvent<HTMLElement>) => {
      const g = grab.current;
      if (!g) return;
      const m = 8, left = g.r.left - g.dx, top = g.r.top - g.dy;   // where it sits undragged
      const x = Math.min(Math.max(g.dx + e.clientX - g.x0, m - left), window.innerWidth - m - g.r.width - left);
      const y = Math.min(Math.max(g.dy + e.clientY - g.y0, m - top), window.innerHeight - m - g.r.height - top);
      off.current = { x, y };
      e.currentTarget.style.translate = `${x}px ${y}px`;
      redrawTether?.();
    },
    onPointerUp: (e: RPointerEvent<HTMLElement>) => { grab.current = null; e.currentTarget.classList.remove('dragging'); },
    onPointerCancel: (e: RPointerEvent<HTMLElement>) => { grab.current = null; e.currentTarget.classList.remove('dragging'); },
  };
}

type CardMode = 'list' | 'rename' | 'add';
// The spot's card (Mimi's pick, Dec 4: the "Reminders" card): the spot's name big and bold in its floor's colour,
// what's in it as a list or as pictures, and a row to add something. Tap a thing for its round menu.
function SpotCard(p: {
  spot: SpotDef; where: string; floor: FloorKey; items: Item[]; hi: string | null; categories: string[]; hidden: boolean; note: (it: Item) => string | null;
  view: CardView; onView: (v: CardView) => void;
  mode: CardMode; onMode: (m: CardMode) => void; editId: string | null; onEditId: (id: string | null) => void;
  editLend: boolean; borrowers: string[]; onLend: (it: Item, to: string) => void;
  onClose: () => void; onRename: (name: string) => void; onRemovePin: () => void; onShowDot: () => void; onAdd: (name: string) => void;
  onEdit: (id: string, patch: ItemEdit) => void; onThing: (id: string, el: HTMLElement) => void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState(p.spot.label);
  const naming = p.mode === 'rename';
  const addRef = useRef<HTMLInputElement>(null);
  const sub = p.spot.mine ? `Your pin, ${p.where}` : place(p.spot.room, p.where);
  const named = useRef(false);   // Enter or Escape already ended this rename (the input's blur comes after)
  // "Rename" or "Add a thing" from the round menu
  useEffect(() => { if (naming) { named.current = false; setName(p.spot.label); } }, [naming, p.spot.label]);
  useEffect(() => { if (p.mode === 'add') { addRef.current?.focus(); p.onMode('list'); } }, [p.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveName = () => { if (named.current) return; named.current = true; p.onMode('list'); const n = name.trim(); if (n !== p.spot.label) p.onRename(n); };
  const editor = (it: Item) => (p.editLend
    ? <LendEditor it={it} names={p.borrowers} onDone={to => { p.onEditId(null); if (to) p.onLend(it, to); }} />
    : <ThingEditor it={it} categories={p.categories} onDone={patch => { p.onEditId(null); if (patch) p.onEdit(it.id, patch); }} />);
  const editing = p.items.find(i => i.id === p.editId);
  const found = p.items.find(i => i.id === p.hi);
  const rowClass = (it: Item) => `${it.id === p.hi ? 'hi' : ''}${p.editId === it.id ? ' open' : ''}${it.lentTo ? ' lent' : ''}`;
  const what = (it: Item) => `${it.name}${it.id === p.hi ? ', found' : ''}${it.lentTo ? `, lent to ${it.lentTo}` : ''}: move, edit or throw out`;
  // "Found it. Section 3, drawer 2 from the top. Clothes. Mimi moved it here 3 h ago, from Stair cupboard"
  const meta = (it: Item) => {
    const bits = [it.detail, it.category, p.note(it)].filter(Boolean).join('. '), hi = it.id === p.hi;
    return (hi || bits) ? <small className="meta">{hi && <b className="found">Found it.</b>}{hi && bits ? ' ' : ''}{bits}</small> : null;
  };
  const tint = { '--tint': `var(--${p.floor})`, '--tint-t': `var(--${p.floor}-t)` } as CSSProperties;
  const drag = useCardDrag();
  return (
    <section className="card glass" aria-label={p.spot.label} style={tint} {...drag}>
      <div className="grab" aria-hidden="true" />
      <div className="head">
        {naming ? (
          <form className="namefield" onSubmit={e => { e.preventDefault(); saveName(); }}>
            <input autoFocus value={name} onChange={e => setName(e.target.value)} onBlur={saveName} onKeyDown={e => { if (e.key === 'Escape') { named.current = true; p.onMode('list'); } }}
              aria-label="New name" maxLength={80} placeholder={p.spot.mine ? 'Name this pin' : 'Leave empty for the old name'} />
          </form>
        ) : (
          <div>
            <h2>{p.spot.label}</h2>
            <p className="sub">{sub}</p>
          </div>
        )}
        <div className="tools">
          {!naming && p.items.length > 0 && (
            <div className="vt" role="group" aria-label="Show as">
              <button aria-pressed={p.view === 'list'} aria-label="List" title="List" onClick={() => p.onView('list')}><Ico n="list" /></button>
              <button aria-pressed={p.view === 'pics'} aria-label="Pictures" title="Pictures" onClick={() => p.onView('pics')}><Ico n="grid" /></button>
            </div>
          )}
          {!naming && <button className="iconbtn" aria-label={`Rename ${p.spot.label}`} title="Rename" onClick={() => p.onMode('rename')}><Ico n="pen" /></button>}
          <button className="iconbtn" aria-label="Close" title="Close" onClick={p.onClose}><Ico n="x" /></button>
        </div>
      </div>
      {!p.items.length ? <p className="empty">Nothing here yet.</p> : p.view === 'pics' ? (
        <>
          <ul className="tiles">
            {p.items.map(it => (
              <li key={it.id} className={rowClass(it)}>
                <button className="tile" onClick={e => p.onThing(it.id, e.currentTarget)} aria-haspopup="menu" aria-label={what(it)}>
                  <Pic it={it} big />
                  <span className="nm">{it.name}</span>
                  {it.id === p.hi ? <span className="bd">found</span> : it.lentTo ? <span className="bd lent">lent</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {editing ? <div className="tile-edit">{editor(editing)}</div>
            : found && (() => { const n = [found.detail, found.category, p.note(found)].filter(Boolean).join('. '); return n && <p className="note"><b>{found.name}:</b> {n}</p>; })()}
        </>
      ) : (
        <ul className="things">
          {p.items.map(it => (
            <li key={it.id} className={rowClass(it)}>
              {p.editId === it.id ? editor(it) : (
                <button className="thing" onClick={e => p.onThing(it.id, e.currentTarget)} aria-haspopup="menu" aria-label={what(it)}>
                  <Pic it={it} />
                  <span className="txt"><span className="name">{it.name}</span>{meta(it)}</span>
                  <Ico n="more" className="chev" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="addhere" onSubmit={e => { e.preventDefault(); if (text.trim()) { p.onAdd(text.trim()); setText(''); } }}>
        <span className="pl" aria-hidden="true"><Ico n="plus" /></span>
        <input ref={addRef} value={text} onChange={e => setText(e.target.value)} placeholder="Add something here" aria-label={`Add something to ${p.spot.label}`} enterKeyHint="done" maxLength={200} />
        {text.trim() && <button className="pill sm">Add</button>}
      </form>
      {p.spot.mine ? (
        <div className="foot">
          {p.items.length
            ? <p className="hint">To delete this pin, tap its dot: you can move what’s in it, or delete it too.</p>
            : <button className="link danger" onClick={p.onRemovePin}>Delete this pin</button>}
        </div>
      ) : p.hidden ? (
        <div className="foot"><p className="hint">Its dot is hidden. <button className="link" onClick={p.onShowDot}>Show it again</button></p></div>
      ) : null}
    </section>
  );
}

// a thing's picture: an emoji from its name or category, else its first letter
function Pic({ it, big }: { it: Item; big?: boolean }) {
  const e = pictureFor(it.name, it.category);
  return <span className={`pic${big ? ' big' : ''}${e ? '' : ' letter'}`} aria-hidden="true">{e ?? ([...it.name.trim()][0] ?? '?').toUpperCase()}</span>;
}

// "Edit" in a thing's menu: its name, where exactly it is in the spot, and its category
function ThingEditor(p: { it: Item; categories: string[]; onDone: (patch: ItemEdit | null) => void }) {
  const [name, setName] = useState(p.it.name);
  const [exact, setExact] = useState(p.it.detail ?? '');
  const [cat, setCat] = useState(p.it.category ?? '');
  const listId = 'cats-' + p.it.id;
  const done = () => {
    const patch: ItemEdit = {};
    const n = name.trim(), c = cat.trim(), x = exact.trim() || null;
    if (n && n !== p.it.name) patch.name = n;
    if (x !== (p.it.detail ?? null)) patch.detail = x;
    const cc = c ? capital(c) : null;
    if (cc !== p.it.category) patch.category = cc;
    p.onDone(Object.keys(patch).length ? patch : null);
  };
  return (
    <form className="editor" onSubmit={e => { e.preventDefault(); done(); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); p.onDone(null); } }}>
      <label><span>Name</span><input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={200} /></label>
      <label><span>Inside</span><input value={exact} onChange={e => setExact(e.target.value)} placeholder="Like: top shelf, left" maxLength={120} /></label>
      <label><span>Category</span><input value={cat} onChange={e => setCat(e.target.value)} list={listId} placeholder="None" maxLength={40} /></label>
      <datalist id={listId}>{p.categories.map(c => <option key={c} value={c} />)}</datalist>
      <div className="row-btns">
        <button type="button" className="link" onClick={() => p.onDone(null)}>Cancel</button>
        <button className="pill">Done</button>
      </div>
    </form>
  );
}

// "Lend" in a thing's menu: who's borrowing it (the names you've lent things to before come up as you type)
function LendEditor(p: { it: Item; names: string[]; onDone: (to: string | null) => void }) {
  const [to, setTo] = useState('');
  const listId = 'lend-' + p.it.id;
  return (
    <form className="editor" onSubmit={e => { e.preventDefault(); p.onDone(to.trim() || null); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); p.onDone(null); } }}>
      <p className="hint">Lend <b>{p.it.name}</b>. It stays on this spot’s list, so you know where it goes back.</p>
      <label><span>Lent to</span><input autoFocus value={to} onChange={e => setTo(e.target.value)} list={listId} placeholder="Anna" maxLength={60} /></label>
      <datalist id={listId}>{p.names.map(n => <option key={n} value={n} />)}</datalist>
      <div className="row-btns">
        <button type="button" className="link" onClick={() => p.onDone(null)}>Cancel</button>
        <button className="pill" disabled={!to.trim()}>Lend</button>
      </div>
    </form>
  );
}

// after tapping the house in "Drop a pin": name the place, and optionally the first thing in it
// (or, from a thing's "Move to › A new pin", the thing that's moving there)
function NewPin(p: { where: string; floor: FloorKey; carry: Item | null; onSave: (name: string, first: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [first, setFirst] = useState('');
  return (
    <section className="card glass" aria-label="New pin" style={{ '--tint': `var(--${p.floor})`, '--tint-t': `var(--${p.floor}-t)` } as CSSProperties}>
      <div className="grab" aria-hidden="true" />
      <div className="head">
        <div><h2>New pin</h2><p className="sub">{capital(p.where)}. Tap the house again to move it.</p></div>
        <div className="tools"><button className="iconbtn" aria-label="Cancel" title="Cancel" onClick={p.onCancel}><Ico n="x" /></button></div>
      </div>
      <form className="editor newpin" onSubmit={e => { e.preventDefault(); if (name.trim()) p.onSave(capital(name.trim()), first); }}>
        <label><span>What’s this place?</span><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Behind the sofa" maxLength={80} /></label>
        {p.carry
          ? <p className="hint">Moving here: <b>{p.carry.name}</b></p>
          : <label><span>What’s there? (optional)</span><input value={first} onChange={e => setFirst(e.target.value)} placeholder="Yoga mat" maxLength={200} /></label>}
        <div className="row-btns">
          <button type="button" className="link" onClick={p.onCancel}>Cancel</button>
          <button className="pill" disabled={!name.trim()}>Save pin</button>
        </div>
      </form>
    </section>
  );
}

// "Hall, ground floor", "Attic", "Garden"
const FLOOR_NAME = ['ground floor', 'upstairs', 'attic'];
const place = (room: string, floor: string) => (!room ? capital(floor) : !floor || room.toLowerCase() === floor ? room : `${room}, ${floor}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// "No signal, so this is your list from 10:20. ..." (at 0: it never loaded on this device yet)
const offlineNote = (at: number) => {
  if (!at) return 'Your list didn’t load yet (no signal?). Trying again; adding waits until it’s in.';
  const w = when(at), time = new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const from = w.endsWith('ago') || w === 'just now' || w === 'today' ? time : w.replace(/^on /, '');
  return `No signal, so this is your list from ${from}. Finding works; adding and moving wait for signal.`;
};
// "since today", "since yesterday", "since Monday", "since Nov 28"
const since = (t: number | null | undefined) => {
  if (!t) return '';
  const w = when(t);
  return w === 'yesterday' ? 'since yesterday' : w.startsWith('on ') ? 'since ' + w.slice(3) : 'since today';
};
// "just now", "20 min ago", "3 h ago", "today", "yesterday", "on Monday", "on Nov 28"
const DAY = 864e5;
function when(t: number) {
  const now = Date.now(), s = (now - t) / 1000, midnight = new Date(now).setHours(0, 0, 0, 0);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (t >= midnight) return s < 6 * 3600 ? `${Math.round(s / 3600)} h ago` : 'today';
  if (t >= midnight - DAY) return 'yesterday';
  const d = new Date(t);
  if (t >= midnight - 6 * DAY) return 'on ' + d.toLocaleDateString('en-GB', { weekday: 'long' });
  return 'on ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
}
const count = (items: Item[], sid: string) => { const n = items.filter(i => i.spotId === sid).length; return n === 1 ? '1 thing' : `${n} things`; };
