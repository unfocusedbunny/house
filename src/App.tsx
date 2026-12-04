import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { HouseView, LEVELS, SUNS, type Level, type PinDef, type ScreenSpot, type ViewState } from './three/HouseView';
import { SPOTS, type SpotDef } from './data/spots';
import { CATEGORIES, DemoStore, newPinId, type CustomSpot, type Item, type ItemEdit, type Store } from './data/store';
import { clearSaved, OFFLINE, readSaved, SavedStore } from './data/saved';
import { confidentSpot, findItems, rankSpots, sameName, searchSpots, splitAdd, takeCategory, thingName } from './data/parse';
import Lab from './Lab';
import { Pie, type PieItem } from './Pie';
import { canDictate, DictateCard, Listener, MicIcon, type Saved } from './Dictate';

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
// (and the title + search bar along the top: on a phone they take the top ~110 px)
const cardInsets = () => (wide() ? { right: 412, bottom: 0, top: 60 } : { right: 0, bottom: Math.min(window.innerHeight * 0.5, 440), top: 112 });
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
  const [tour, setTour] = useState(() => !seenTour());
  useEffect(() => {   // the help card closes on Escape or a tap anywhere else
    if (!help) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.helpcard, .helpbtn')) setHelp(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setHelp(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [help]);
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
      // with the saved copy showing, a barely-there signal shouldn't keep it waiting: after 10 s it counts as no signal
      const slow = showingSaved(session.user.id) ? new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), 10000)) : null;
      try { await (slow ? Promise.race([st.start(), slow]) : st.start()); } catch (e) {
        if (real.current?.store === st) real.current = null;   // so the next try starts fresh
        st.stop();
        const sv = showingSaved(session.user.id);
        if (sv) { keepSaved(sv); return; }   // no signal (or the database didn't answer): the saved copy stays
        throw e;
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
  const saveHeard = async (lines: Saved[], sid: string) => {
    if (!spotOf.has(sid)) { say('That spot is gone (maybe deleted on the other phone)'); return; }
    setDictating(null);
    const added: Item[] = [], moved: { it: Item; from: string }[] = [];
    let err = '';
    for (const l of lines) {
      try {
        if (l.move) {
          if (l.move.spotId === sid) continue;   // it's there already
          await store.move(l.move.id, sid);
          moved.push({ it: l.move, from: l.move.spotId });
        } else {
          const { text, category } = takeCategory(l.name);
          if (text) added.push(await store.add(capital(text), sid, category));
        }
      } catch (e) { err = String((e as Error).message || e); break; }
    }
    const names = [...added.map(i => i.name), ...moved.map(m => m.it.name)];
    const what = names.length === 1 ? `“${names[0]}”` : names.length === 2 ? `“${names[0]}” and “${names[1]}”` : `${names.length} things`;
    const verb = !moved.length ? 'Added' : !added.length ? 'Moved' : 'Put';
    const undo = () => {
      setToast(null);
      safely(Promise.all([...added.map(i => store.remove(i.id)), ...moved.filter(m => spotOfRef.current.has(m.from)).map(m => store.move(m.it.id, m.from))]));
    };
    const left = lines.length - lines.filter(l => l.move?.spotId === sid).length - names.length;   // not saved
    if (err) say(names.length ? `${verb} ${what}; ${left === 1 ? 'one more' : `${left} more`} didn’t save: ${err}` : err, names.length ? undo : undefined);
    else if (names.length) say(`${verb} ${what} to ${label(sid)}`, undo);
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
    // the offline copy (scripts/sw.js), set up a few seconds after the house is in, so it never competes with it
    if (import.meta.env.PROD && 'serviceWorker' in navigator) setTimeout(() => navigator.serviceWorker.register('/sw.js').catch(() => {}), 3000);
    const t = setTimeout(() => setCurtain(false), 400);
    return () => clearTimeout(t);
  }, [settled]);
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
      say(`Moved “${it.name}” to ${label(to)}`, () => { setToast(null); if (spotOfRef.current.has(from)) safely(store.move(it.id, from)); else say('Its old spot is gone'); });
      go(to, it.id);
    }, e => say(String(e.message || e)));
  };
  // "boots → hall cupboard" when you already have boots: they move (or, if they're there already, it shows them)
  const moveHere = (it: Item, to: string) => { if (it.spotId === to) go(to, it.id); else moveThing(it, to); };
  const throwOut = (it: Item, done: string) => {
    if (editId === it.id) setEditId(null);
    safely(store.remove(it.id).then(() => say(`${done} “${it.name}”`, () => { safely(store.add(it.name, it.spotId, it.category)); setToast(null); })));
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
      safely(store.saveSpot(keep).then(() => Promise.all(things.map(t => (to ? store.move(t.id, pid) : store.add(t.name, pid, t.category))))));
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
    const list = spots.map(s => ({ id: s.id, label: s.label, mine: !!s.mine, hidden: hiddenIds.has(s.id), out: out.get(s.id) ?? 0 }));
    if (placedAt) list.push({ id: NEW_PIN, label: 'New pin', mine: true, hidden: false, out: 0 });
    return list;
  }, [spots, placedAt, hiddenIds, lentOut]);
  const sel = placing?.at ? NEW_PIN : spotId;
  const typing = !!query.trim();

  return (
    <div className={`app find${typing || searching ? ' typing' : ''}${spot || placing?.at || dictating ? ' has-spot' : ''}${placing ? ' placing' : ''}`}>
      <div className="stage" ref={stageRef} aria-label="3D view of the house" />
      {ready && v && (
        <Markers
          v={v} list={markers} sel={sel} hits={typing ? hits : null} dots={dots}
          onPick={(id, el) => { if (id === NEW_PIN) return; const r = el.getBoundingClientRect(); openSpot.current(id, r.left + r.width / 2, r.top + r.height / 2); }}
        />
      )}

      <header className="mini">
        <h1>Wachthaus:<span className="sub"> Finding my stuff</span></h1>
        <div className="who">
          {email ? (
            <>
              {offline
                ? <button className="badge offline" onClick={() => { say(stale !== null ? offlineNote(stale) : OFFLINE); if (stale !== null && navigator.onLine) retry.current(); }}>Offline</button>
                : <span className="badge home" title={`Logged in as ${email}`}>Home</span>}
              <button className="link" onClick={logout}>Log out</button>
            </>
          ) : <button className="link" onClick={() => setLoginOpen(true)}>Log in</button>}
        </div>
        <button className="helpbtn" aria-label="Help" aria-expanded={help} aria-controls="helpcard" onClick={() => setHelp(h => !h)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 9.2a2.9 2.9 0 1 1 4.1 2.6c-.8.4-1.3 1-1.3 1.9v.6" /><circle cx="12" cy="17.6" r=".6" /></svg>
        </button>
      </header>
      {help && (
        <section className="helpcard" id="helpcard" aria-label="Help">
          <p className="about">A 3D map of our house, so I can find my stuff. Built so far: the house, furniture, finding my stuff and doors that open. Made in Blender (Python scripts) + React and three.js, on Vercel and Supabase. Designed by me, coded by Claude.</p>
          <p className="keys">Drag to spin and tilt, Shift + drag to slide, scroll to zoom. Keys: arrows/WASD move, &lt; &gt; turn, + − zoom, Page Up/Down floors, Home/End walls (Mac: fn + arrows), M drag slides, / search.</p>
          <p className="touch">One finger turns the house, two fingers slide it or pinch to zoom.</p>
          <p className="how">Add things in one line: <b>winter boots → shoe rack</b>. Add <b>#clothes</b> to file it under a category.</p>
          {micOk && <p className="how">Or tap the mic and say it: <b>gloves, scarf and hat in the wardrobe</b>.</p>}
          {email && !offline && <SetPassword />}
          <button className="pill" onClick={() => { setHelp(false); setTour(true); }}>Show the quick tour</button>
        </section>
      )}
      <p className="signed">Made by Mimi with Claude</p>
      {view?.ready && <EstateButton view={view} v={v} onError={() => say('Couldn’t load the estate. Try again?')} />}

      {tour && !curtain && (
        <section className="tour" aria-label="Quick tour">
          <h2>Quick tour</h2>
          <ul>
            <li><WallIcon m="cut" />Walls: up, cutaway or down</li>
            <li><HouseIcon level={0} />Floors: up and down</li>
            <li><Sun size={22} />The dial turns and zooms</li>
            <li><MoreIcon />Move, garden and the sun</li>
            <li><PinIcon />Dots: where things are stored</li>
            <li><PinPlusIcon />Drop a pin anywhere else</li>
          </ul>
          <button className="pill" onClick={endTour}>Got it</button>
        </section>
      )}

      {placing ? (
        <div className="findbar placing-bar" role="status">
          <span className="banner">{placing.at ? 'Name your pin' : placing.carry ? 'Tap where it goes' : 'Tap where it is'}</span>
          <button className="pill" onClick={cancelPin}>Cancel</button>
        </div>
      ) : (
        <div className="findbar">
          {/* walls up hides the dots inside, so the button only looks on when they can show; a tap then cuts the walls away */}
          <button className="pill tog" aria-pressed={dots && view?.walls !== 'up'} aria-label="Dots"
            onClick={() => { if (view?.walls === 'up') { setDots(true); viewRef.current?.setWalls('cut'); } else setDots(d => !d); }}
            title={view?.walls === 'up' ? 'Cut the walls away to show the dots' : 'Show the dots on the storage spots'}>
            <PinIcon /><span className="lbl">Dots</span>
          </button>
          <button className="pill" aria-label="Drop a pin" onClick={() => startPin()} title="Drop a pin for a place that isn't a cupboard or a shelf">
            <PinPlusIcon /><span className="lbl">Drop a pin</span>
          </button>
          <form className="search" onSubmit={e => { e.preventDefault(); onEnter(); }} role="search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
            <input
              ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
              onFocus={() => { clearTimeout(blurT.current); setSearching(true); }} onBlur={leaveSearch}
              onKeyDown={e => { if (e.key === 'Escape') { if (query) setQuery(''); else inputRef.current?.blur(); } }}
              placeholder={wide() ? 'Find, or add: boots → shoe rack' : 'Find, or add something'} aria-label="Find something, or add it with thing → place"
              autoComplete="off" enterKeyHint="go" spellCheck={false}
            />
            {query
              ? <button type="button" className="clear" aria-label="Clear" onClick={() => setQuery('')}>×</button>
              : micBtn && <button type="button" className="clear mic" aria-label="Say where you put something" title="Say where you put something" onClick={startDictate}><MicIcon /></button>}
          </form>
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
                          : s ? `${s.label}, ${place(s.room, where(it.spotId)).toLowerCase()}` : 'Lost: its spot is gone. Tap to move it'}</small>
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

      {placing?.at ? (
        <NewPin key="new" where={where(NEW_PIN)} carry={items.find(i => i.id === placing.carry) ?? null} onSave={savePin} onCancel={cancelPin} />
      ) : dictating ? (
        <DictateCard
          key={String(dictating.id)} listener={dictating} again={() => new Listener()}
          spots={spots} items={items} levelOf={levelOf} placeOf={placeOf}
          onSave={saveHeard} onCancel={() => setDictating(null)}
        />
      ) : spot && !typing ? (
        <SpotCard
          key={spot.id}
          spot={spot} where={where(spot.id)} items={items.filter(i => i.spotId === spot.id)} hi={itemId} categories={categories} note={movedNote}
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
            setPie(wide() ? { kind: 'thing', id, x: c.left - 230, y: r.top + r.height / 2 } : { kind: 'thing', id, x: window.innerWidth / 2, y: c.top - 160 });
          }}
        />
      ) : null}

      {pie && (pieSpot || pieThing) && (
        <Pie
          key={`${pie.kind}:${pie.id}:${pie.x}:${pie.y}`} x={pie.x} y={pie.y} hub={<Sun size={30} />}
          title={pieSpot ? pieSpot.label : pieThing!.name}
          items={pieSpot ? spotMenu(pieSpot) : thingMenu(pieThing!)}
          onClose={() => setPie(null)}
        />
      )}

      {view && <Wheel view={view} v={v} onUse={tour ? endTour : undefined} />}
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

// Sims-style control wheel in the bottom-left corner (Mimi's sketch, Dec 3), Storybook look (round 2 kit):
// no casing (Mimi, Dec 3), labels inside the buttons (button pass A): the walls button, the floor stepper, one white dial for turn + zoom with the
// shutter sun as its hub, and ⋯ for the extras. Pop-outs are paper pills above it.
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
  <svg className="wall-ico" viewBox="0 0 24 20" aria-hidden="true">{WALL_ICON[m].map(([d, o]) => <path key={d} d={d} opacity={o} />)}</svg>
);
// which floor you're on: the lit floor is ink, floors above it hidden (dashed)
const HouseIcon = ({ level }: { level: number }) => (
  <svg className="house" viewBox="0 0 40 38" aria-hidden="true">
    <path d="M3 16L20 3l17 13z" className={level === 2 ? 'on' : 'shown'} />
    <rect x="7" y="16" width="26" height="10" className={level === 1 ? 'on' : level > 1 ? 'shown' : 'off'} />
    <rect x="7" y="26" width="26" height="10" className={level === 0 ? 'on' : 'shown'} />
  </svg>
);
const MoreIcon = () => (
  <svg className="more-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" /></svg>
);
// The shutter sun (the one signature of the look): wavy ink rays on ochre, a small sun in the middle.
// Built once as a path; used as the dial hub, the loading spinner and the sun-slider knob.
function sunPath(rays: number, swirl = .32, hub = .2) {
  const R = 50, r0 = R * hub, rm = R * .58, P = (a: number, r: number) => `${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`;
  let d = '';
  for (let i = 0; i < rays; i += 2) {
    const a0 = (i / rays) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / rays) * 2 * Math.PI - Math.PI / 2;
    d += `M${P(a0, r0)}Q${P(a0 + swirl, rm)} ${P(a0, R)}A${R} ${R} 0 0 1 ${P(a1, R)}Q${P(a1 + swirl, rm)} ${P(a1, r0)}A${r0} ${r0} 0 0 0 ${P(a0, r0)}Z`;
  }
  return { d, r0 };
}
const SUN_BIG = sunPath(16), SUN_SMALL = sunPath(12), SUN_KNOB = sunPath(8, .2, .3);
const sunSvg = (size: number, { d, r0 } = size > 40 ? SUN_BIG : SUN_SMALL) => {
  const w = (2.2 * 100) / size;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 106 106"><circle cx="50" cy="50" r="50" fill="#d8a03a"/><path d="${d}" fill="#2e2622"/><circle cx="50" cy="50" r="${r0 + 1}" fill="#d8a03a" stroke="#2e2622" stroke-width="${w}"/><circle cx="50" cy="50" r="50" fill="none" stroke="#2e2622" stroke-width="${w * 1.2}"/></svg>`;
};
function Sun({ size, className = '' }: { size: number; className?: string }) {
  const html = useMemo(() => sunSvg(size), [size]);
  return <span className={`sun-mark ${className}`} style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}
const SUN_KNOB_URL = `url("data:image/svg+xml,${encodeURIComponent(sunSvg(26, SUN_KNOB))}")`;

const WALL_NAME = { up: 'up', cut: 'cutaway', down: 'down' } as const;
const sunTime = (x: number) => {
  const i = Math.min(Math.floor(x), SUNS.length - 2), h = Math.round(SUNS[i].hr + (SUNS[i + 1].hr - SUNS[i].hr) * (x - i));
  return h === 12 ? '12 pm' : h > 12 ? `${h - 12} pm` : `${h} am`;
};

function Wheel({ view, v, onUse }: { view: ViewState; v: HouseView | null; onUse?: () => void }) {
  const [open, setOpen] = useState<'walls' | 'more' | null>(null);
  useEffect(() => {   // a pop-out closes when you tap anywhere else
    if (!open) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.fly, .walls, .wmore')) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const what = view.level === 2 ? 'Roof' : 'Walls';
  const flip = (w: 'walls' | 'more') => setOpen(o => (o === w ? null : w));
  return (
    <nav className="wheel" aria-label="View" onClickCapture={onUse}>
      <button className="kr walls" aria-expanded={open === 'walls'} aria-label={`${what}: ${WALL_NAME[view.walls]}`} title={`${what} (Home / End)`} onClick={() => flip('walls')}>
        <WallIcon m={view.walls} />{what}
        <svg className="caret" viewBox="0 0 20 12" aria-hidden="true"><path d="M3 10l7-7 7 7" /></svg>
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
        <HouseIcon level={view.level} />
        <span className="name" aria-hidden="true">{LEVELS[view.level]}</span>
        <span className="sr" aria-live="polite">{LEVELS[view.level]}</span>
        <button aria-label="Floor down" disabled={view.level === 0} onClick={() => v?.setLevel(view.level - 1)}>
          <svg viewBox="0 0 20 12" aria-hidden="true"><path d="M3 2l7 7 7-7" /></svg>
        </button>
      </div>

      <div className="dial" role="group" aria-label="Camera">
        <Sun size={30} className="hub" />
        <button className="zin" aria-label="Zoom in" onClick={() => v?.zoom(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button className="zout" aria-label="Zoom out" onClick={() => v?.zoom(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg></button>
        <button className="tl" aria-label="Turn left" onClick={() => v?.turn(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6.5A8 8 0 1 1 4.5 14" /><path d="M3.5 4v5h5" /></svg></button>
        <button className="tr" aria-label="Turn right" onClick={() => v?.turn(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6.5A8 8 0 1 0 19.5 14" /><path d="M20.5 4v5h-5" /></svg></button>
      </div>

      <button className="kr sm wmore" aria-expanded={open === 'more'} aria-label="More view options" onClick={() => flip('more')}><MoreIcon /></button>
      {open === 'more' && (
        <div className="fly more-fly">
          <button className="pill" aria-pressed={view.move} onClick={() => v?.toggleMove()} title="Drag slides the view instead of spinning it (M)">
            Move <small>{view.move ? 'drag slides' : 'drag spins'}</small>
          </button>
          <button className="pill" aria-pressed={view.look === 'blueprint'} onClick={() => v?.cycleLook()} title="Flip between the everyday ink look and the blueprint">
            Look <small>{view.look}</small>
          </button>
          <button className="pill" aria-pressed={view.garden !== 'off'} onClick={() => v?.cycleGarden()}>
            Garden <small>{{ all: 'all', ground: 'ground only', off: 'off' }[view.garden]}</small>
          </button>
          <label className="pill sun" style={{ '--knob': SUN_KNOB_URL } as CSSProperties}>
            Sun
            <input type="range" min={0} max={SUNS.length - 1} step={0.02} value={view.sun} onChange={e => v?.setSun(Number(e.target.value))} aria-valuetext={sunTime(view.sun)} />
            <small>{sunTime(view.sun)}</small>
          </label>
        </div>
      )}
    </nav>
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

// ---------- find my stuff ----------
// The castle estate round the house (Mimi, Dec 4): loads the first time you tap it, then glides up and out over
// the whole walled lot. "Back home" glides back to the start view. No pill (Mimi): a castle sticker with its name
// under it; the castle fills ochre from the ground up while it loads.
const CASTLE = 'M6 42V22h4v-5h4v-5h4V7h12v5h4v5h4v5h4v20Z';
const HOME = 'M7 42V23L24 9l17 14v19Z';
function EstateButton({ view, v, onError }: { view: ViewState; v: HouseView | null; onError: () => void }) {
  const [pct, setPct] = useState(0);
  const st = view.estate, loading = st === 'loading', on = st === 'on';
  const go = () => {
    if (!v || loading) return;
    if (on) { v.setEstate(false); return; }
    setPct(0);
    v.setEstate(true, f => setPct(f)).catch(() => onError());
  };
  const shape = on ? HOME : CASTLE;
  return (
    <button className="estate-btn" onClick={go} aria-disabled={loading} aria-busy={loading}
      title={on ? 'Back to our house' : 'See the castle estate round the house'}>
      <svg viewBox="0 0 48 44" aria-hidden="true">
        <clipPath id="estate-fill"><rect x="0" y={44 - 44 * pct} width="48" height={44 * pct} /></clipPath>
        <path className="body" d={shape} />
        {loading && <path className="load" d={shape} clipPath="url(#estate-fill)" />}
        {on ? (
          <path className="line" d="M20.5 42v-8h7v8M30 26h5v5h-5z" />
        ) : (
          <path className="line" d="M20.5 42v-6a3.5 3.5 0 0 1 7 0v6M12 25h4v5h-4zM32 25h4v5h-4zM22 13h4v5h-4z" />
        )}
      </svg>
      <span className="lbl">{on ? 'Back home' : loading ? `Loading… ${Math.round(pct * 100)}%` : 'See the estate'}</span>
    </button>
  );
}

const PinIcon = () => (
  <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" opacity=".35" /><circle cx="12" cy="12" r="3.6" /></svg>
);
const PinPlusIcon = () => (
  <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 21.5S3.5 14.9 3.5 10.2a6.5 6.5 0 0 1 11.6-4" /><circle cx="10" cy="10.2" r="2.2" /><path d="M18.5 9v8M14.5 13h8" /></svg>
);

// Dots on the storage spots, in the style of Mimi's cell model: a white dot with an ink outline in a soft halo.
// They follow the house every frame it's drawn; React only re-renders when the list changes.
// The open one is ink, your own pins have a dashed halo, search matches stay strong while the rest fade.
function Markers(p: { v: HouseView; list: { id: string; label: string; mine: boolean; hidden: boolean; out: number }[]; sel: string | null; hits: Set<string> | null; dots: boolean; onPick: (id: string, el: HTMLElement) => void }) {
  const box = useRef<HTMLDivElement>(null);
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
    };
    draw();
    // nothing to show (dots off, nothing open or found): no work per frame, and no wall check either
    if (!p.dots && !p.sel && !p.hits?.size) return;
    v.onFrame = draw;
    return () => { if (v.onFrame === draw) v.onFrame = undefined; };
  }, [v, p.list, p.sel, p.hits, p.dots]);
  return (
    <div className="markers" ref={box}>
      {p.list.map(m => {
        const sel = m.id === p.sel, hit = !!p.hits?.has(m.id);
        // switched off (or this one hidden): only the open one and search matches stay
        const want = sel || hit || (p.dots && !m.hidden);
        const dim = !!p.hits?.size && !hit && !sel;
        return (
          <button
            key={m.id} data-id={m.id} data-want={want ? '1' : '0'} hidden
            className={`mk${sel ? ' sel' : ''}${hit ? ' hit' : ''}${dim ? ' dim' : ''}${m.mine ? ' mine' : ''}`}
            aria-label={m.out ? `${m.label}, ${m.out} lent out` : m.label} aria-haspopup="menu" onClick={e => p.onPick(m.id, e.currentTarget)}
          >
            <i />
            {m.out > 0 && <b className="out" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M3 7l4-4M4 3h3v3" /></svg></b>}
            <span className="tip" aria-hidden="true">{m.label}{m.out > 0 && <small> · {m.out} lent out</small>}</span>
          </button>
        );
      })}
    </div>
  );
}

type CardMode = 'list' | 'rename' | 'add';
function SpotCard(p: {
  spot: SpotDef; where: string; items: Item[]; hi: string | null; categories: string[]; hidden: boolean; note: (it: Item) => string | null;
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
  return (
    <section className="card" aria-label={p.spot.label}>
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
          {!naming && <button className="iconbtn" aria-label={`Rename ${p.spot.label}`} title="Rename" onClick={() => p.onMode('rename')}><PenIcon /></button>}
          <button className="iconbtn" aria-label="Close" onClick={p.onClose}>×</button>
        </div>
      </div>
      {p.items.length ? (
        <ul className="things">
          {p.items.map(it => (
            <li key={it.id} className={`${it.id === p.hi ? 'hi' : ''}${p.editId === it.id ? ' open' : ''}${it.lentTo ? ' lent' : ''}`}>
              {p.editId === it.id && p.editLend ? (
                <LendEditor it={it} names={p.borrowers} onDone={to => { p.onEditId(null); if (to) p.onLend(it, to); }} />
              ) : p.editId === it.id ? (
                <ThingEditor it={it} categories={p.categories} onDone={patch => { p.onEditId(null); if (patch) p.onEdit(it.id, patch); }} />
              ) : (
                <button className="thing" onClick={e => p.onThing(it.id, e.currentTarget)} aria-haspopup="menu" aria-label={`${it.name}: move, edit or throw out`}>
                  <span className="name">{it.name}</span>
                  {it.category && <em className="tag">{it.category}</em>}
                  {it.id === p.hi && <span className="found">found</span>}
                  <span className="chev" aria-hidden="true">⋯</span>
                  {(() => { const n = p.note(it); return n && <small className="meta">{n}</small>; })()}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="empty">Nothing here yet.</p>}
      <form className="addhere" onSubmit={e => { e.preventDefault(); if (text.trim()) { p.onAdd(text.trim()); setText(''); } }}>
        <input ref={addRef} value={text} onChange={e => setText(e.target.value)} placeholder="Add something here" aria-label={`Add something to ${p.spot.label}`} enterKeyHint="done" maxLength={200} />
        <button className="pill" disabled={!text.trim()}>Add</button>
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

// "Edit" in a thing's menu: its name and its category
function ThingEditor(p: { it: Item; categories: string[]; onDone: (patch: ItemEdit | null) => void }) {
  const [name, setName] = useState(p.it.name);
  const [cat, setCat] = useState(p.it.category ?? '');
  const listId = 'cats-' + p.it.id;
  const done = () => {
    const patch: ItemEdit = {};
    const n = name.trim(), c = cat.trim();
    if (n && n !== p.it.name) patch.name = n;
    const cc = c ? capital(c) : null;
    if (cc !== p.it.category) patch.category = cc;
    p.onDone(Object.keys(patch).length ? patch : null);
  };
  return (
    <form className="editor" onSubmit={e => { e.preventDefault(); done(); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); p.onDone(null); } }}>
      <label><span>Name</span><input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={200} /></label>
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
function NewPin(p: { where: string; carry: Item | null; onSave: (name: string, first: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [first, setFirst] = useState('');
  return (
    <section className="card" aria-label="New pin">
      <div className="grab" aria-hidden="true" />
      <div className="head">
        <div><h2>New pin</h2><p className="sub">{capital(p.where)}. Tap the house again to move it.</p></div>
        <div className="tools"><button className="iconbtn" aria-label="Cancel" onClick={p.onCancel}>×</button></div>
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

const PenIcon = () => (
  <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L15.5 5a2 2 0 0 1 3 3L8 18.5z" /><path d="M13.5 7l3 3" /></svg>
);

// "Hall, ground floor", "Attic", "Garden"
const FLOOR_NAME = ['ground floor', 'upstairs', 'attic'];
const place = (room: string, floor: string) => (!room ? capital(floor) : !floor || room.toLowerCase() === floor ? room : `${room}, ${floor}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// "No signal, so this is your list from 10:20. ..."
const offlineNote = (at: number) => {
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
