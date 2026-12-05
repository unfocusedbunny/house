// The real house list, behind the login. Only loaded for people who log in, so demo visitors
// never download it. The publishable key is public by design: the database rules
// (only logged-in, invited people) decide who sees what.
import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { CustomSpot, Item, ItemEdit, Store } from './store';
import { OFFLINE, writeSaved } from './saved';
import type { Level } from '../three/HouseView';

const URL = 'https://jjnozkalnmfxsycazcsl.supabase.co';
const KEY = 'sb_publishable_ZymGv8XvfuM9aHBGvkFhsA_4SVsv5l-';

let client: SupabaseClient | null = null;
export const supa = () => (client ??= createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }));

type Row = {
  id: string; name: string; spot_id: string; category?: string | null; updated_at: string;
  moved_at?: string | null; moved_by?: string | null; moved_from?: string | null; lent_to?: string | null; lent_at?: string | null;
  detail?: string | null;
};
const time = (t: string | null | undefined) => (t ? Date.parse(t) : null);
const toItem = (r: Row): Item => ({
  id: r.id, name: r.name, spotId: r.spot_id, category: r.category ?? null, updatedAt: Date.parse(r.updated_at),
  movedAt: time(r.moved_at), movedBy: r.moved_by ?? null, movedFrom: r.moved_from ?? null,
  lentTo: r.lent_to ?? null, lentAt: time(r.lent_at), detail: r.detail ?? null,
});
// what each version of the database has (newest first): the app works with any of them while a setup step is still to run
const COLS = [
  'id,name,spot_id,category,updated_at,moved_at,moved_by,moved_from,lent_to,lent_at,detail',   // 06_exact_place.sql
  'id,name,spot_id,category,updated_at,moved_at,moved_by,moved_from,lent_to,lent_at',   // 05_moved_and_lent.sql
  'id,name,spot_id,category,updated_at',   // 03_spots.sql
  'id,name,spot_id,updated_at',
];
const sortItems = (a: Item[]) => a.sort((x, y) => y.updatedAt - x.updatedAt);

// the login to show the server (the AI step in api/dictate.ts only answers the two of us)
export async function accessToken() {
  const { data } = await supa().auth.getSession();
  return data.session?.access_token ?? null;
}

export async function currentEmail() {
  const { data } = await supa().auth.getSession();
  return data.session?.user.email ?? null;
}

export async function sendLoginLink(email: string) {
  const { error } = await supa().auth.signInWithOtp({
    email, options: { shouldCreateUser: false, emailRedirectTo: location.origin },
  });
  if (!error) return;
  // Sign-ups are off: an email nobody invited gets the same answer as a real one, so nobody can test addresses.
  // "Too many tries" only ever comes for a real account, so it gets that same answer too (the login box
  // says a new link can take a minute).
  if (/signups? not allowed|not found|user|rate limit|security purposes/i.test(error.message)) return;
  throw new Error(error.message);
}

// The code in the login email (if the email template shows it, see supabase/README.md): for when an email
// app's link scanner has already used up the link, or the link opens in a different browser.
export async function verifyCode(email: string, code: string) {
  const { error } = await supa().auth.verifyOtp({ email, token: code, type: 'email' });
  if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code didn’t work. Check it, or ask for a new email.' : error.message);
}

// A password, for the app on an iPhone's home screen (Mimi, Dec 4): it keeps its own logins apart from Safari,
// and a login email always opens in Safari, so the link can't log it in. Only invited people have an account,
// and a password only works once you've set one (logged in with the link, in the ? card).
export async function logInWithPassword(email: string, password: string) {
  const { error } = await supa().auth.signInWithPassword({ email, password });
  if (!error) return;
  if (/invalid|credentials|not found/i.test(error.message)) throw new Error('That email and password don’t match. No password yet? Log in with the link on the website and set one in the ? card.');
  throw new Error(error.message);
}
export async function setPassword(password: string) {
  const { error } = await supa().auth.updateUser({ password });
  if (error) throw new Error(/same|different/i.test(error.message) ? 'That’s already your password.' : error.message);
}

// only this device logs out; the phone stays logged in when the laptop logs out
export async function logOut() { await supa().auth.signOut({ scope: 'local' }); }

// Pins, new names and categories need 03_spots.sql run once in Supabase. Until then the list still works,
// and saving any of those says what's missing.
const SETUP = 'This needs a one-time setup in Supabase first (03_spots.sql).';
const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === '42703' || e.code === 'PGRST205' || e.code === 'PGRST204' || /does not exist|schema cache/i.test(e.message ?? ''));

type SpotRow = { id: string; name: string; x: number | null; y: number | null; z: number | null; level: number | null; hidden?: boolean | null };
const toSpot = (r: SpotRow): CustomSpot => ({
  id: r.id, name: r.name,
  pos: r.x === null || r.y === null || r.z === null ? null : [r.x, r.y, r.z],
  level: r.level === null ? null : (Math.max(0, Math.min(2, r.level)) as Level),
  hidden: !!r.hidden,
});
const SETUP_05 = 'Lending needs a one-time setup in Supabase first (05_moved_and_lent.sql).';
const SETUP_06 = 'Saving exactly where needs a one-time setup in Supabase first (06_exact_place.sql).';
const SETUP_HIDE = 'Hiding dots needs a one-time setup in Supabase first (04_hidden_dots.sql).';

export class SupaStore implements Store {
  readonly kind = 'real' as const;
  private readonly userId: string;
  private readonly email: string;
  private loaded = false;   // the list came in at least once: from then on a copy is kept on this device
  private saveT = 0;
  private synced = 0;   // when the list last came from the database (the "your list from 10:20" on the saved copy)
  private people = new Map<string, string>();   // who's who: the names for "Sam moved it" (05_moved_and_lent.sql)
  private items: Item[] = [];
  private spots: CustomSpot[] = [];
  private subs = new Set<(items: Item[]) => void>();
  private spotSubs = new Set<(spots: CustomSpot[]) => void>();
  private channel: RealtimeChannel | null = null;
  private spotChannel: RealtimeChannel | null = null;
  private pending = new Map<string, Item>();   // added here, not saved yet
  private hideCol = false;   // the "hidden" column exists (04_hidden_dots.sql was run)
  private cols = 0;   // which COLS the database has (0: all of them)
  get details() { return this.cols === 0; }   // 06_exact_place.sql
  private get lending() { return this.cols <= 1; }   // 05_moved_and_lent.sql
  // can the database keep "exactly where"? (maybe 06 was run since the app opened: look again before saying no)
  private async canDetail() { if (!this.details) await this.refresh().catch(() => {}); return this.details; }
  private stopped = false;
  private sb = supa();
  constructor(userId: string, email: string) { this.userId = userId; this.email = email; }

  async start() {
    // a hiccup on the spots (pins, renames) or the names must not stop you from seeing your things
    await Promise.all([this.refresh(), this.refreshSpots().catch(() => {}), this.loadPeople().catch(() => {})]);
    if (this.stopped) return this;   // logged out while it was loading: don't open anything that nobody closes
    this.loaded = true; this.save();
    window.addEventListener('pagehide', this.flush);   // closing the app right after a change: still save it
    // phone and laptop keep each other up to date; every (re)connect catches up on what was missed
    this.channel = this.sb.channel('items-' + crypto.randomUUID())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, p => {
        this.synced = Date.now();
        if (p.eventType === 'DELETE') this.items = this.items.filter(i => i.id !== (p.old as Row).id);
        else {
          const it = toItem(p.new as Row);
          this.items = sortItems([it, ...this.items.filter(i => i.id !== it.id)]);
        }
        this.emit();
      })
      .subscribe(status => { if (status === 'SUBSCRIBED') this.refresh().catch(() => {}); });
    document.addEventListener('visibilitychange', this.onVisible);
    return this;
  }
  // Own channel, opened the first time the spots table answers (so also after the one-time setup is run
  // while the app is open): a missing table must not break the items updates.
  private listenSpots() {
    if (this.spotChannel || this.stopped) return;
    this.spotChannel = this.sb.channel('spots-' + crypto.randomUUID())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'spots' }, p => {
        if (p.eventType === 'DELETE') this.spots = this.spots.filter(x => x.id !== (p.old as SpotRow).id);
        else { const sp = toSpot(p.new as SpotRow); this.spots = [...this.spots.filter(x => x.id !== sp.id), sp]; }
        this.emitSpots();
      })
      .subscribe(status => { if (status === 'SUBSCRIBED') this.refreshSpots().catch(() => {}); });
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.saveT); this.saveT = 0;
    window.removeEventListener('pagehide', this.flush);
    for (const c of [this.channel, this.spotChannel]) if (c) this.sb.removeChannel(c);
    this.channel = this.spotChannel = null;
    document.removeEventListener('visibilitychange', this.onVisible);
  }
  private onVisible = () => { if (!document.hidden) { this.refresh().catch(() => {}); this.refreshSpots().catch(() => {}); } };   // catch up after the phone slept

  private async refresh() {
    const get = (cols: string) => this.sb.from('items').select(cols).order('updated_at', { ascending: false });
    let n = 0, res = await get(COLS[0]);
    while (missing(res.error) && n < COLS.length - 1) res = await get(COLS[++n]);   // a setup step not run yet
    if (res.error) throw new Error(res.error.message);
    this.cols = n;
    if (this.stopped) return;
    this.synced = Date.now();
    const rows = (res.data as unknown as Row[]).map(toItem);
    const ids = new Set(rows.map(r => r.id));
    this.items = sortItems([...rows, ...[...this.pending.values()].filter(p => !ids.has(p.id))]);
    this.emit();
  }
  private async refreshSpots() {
    const get = (cols: string) => this.sb.from('spots').select(cols);
    let { data, error } = await get('id,name,x,y,z,level,hidden');
    if (missing(error)) { this.hideCol = false; ({ data, error } = await get('id,name,x,y,z,level')); } else if (!error) this.hideCol = true;
    if (missing(error)) return;   // the one-time setup hasn't been run yet
    if (error) throw new Error(error.message);
    if (this.stopped) return;
    this.listenSpots();
    this.spots = (data as unknown as SpotRow[]).map(toSpot);
    this.emitSpots();
  }
  // the two names, once (they don't change)
  private async loadPeople() {
    const { data, error } = await this.sb.rpc('house_people');
    if (error || this.stopped) return;   // 05_moved_and_lent.sql not run yet: things just don't say who
    this.people = new Map((data as { id: string; name: string }[]).map(p => [p.id, p.name]));
    this.emit();
  }
  who(id: string | null | undefined) { return !id ? null : id === this.userId ? 'you' : this.people.get(id) ?? null; }
  private emit() { const copy = [...this.items]; for (const s of this.subs) s(copy); this.save(); }
  private emitSpots() { const copy = [...this.spots]; for (const s of this.spotSubs) s(copy); this.save(); }
  // the copy for no signal: written a moment after the list changes (once, for a burst of changes)
  // (only what the database has: a thing still being saved, or one whose save failed, stays out)
  private save() {
    if (!this.loaded || this.stopped) return;
    clearTimeout(this.saveT);
    this.saveT = window.setTimeout(this.flush, 500);
  }
  private flush = () => {
    if (!this.saveT || this.stopped) return;
    clearTimeout(this.saveT); this.saveT = 0;
    const items = this.items.filter(i => !this.pending.has(i.id));
    writeSaved({ userId: this.userId, email: this.email, at: this.synced || Date.now(), items, spots: this.spots, people: [...this.people] });
  };
  // with no signal, say so at once (instead of a long wait and a puzzling error)
  private online() { if (!navigator.onLine) throw new Error(OFFLINE); }
  subscribe(cb: (items: Item[]) => void) { this.subs.add(cb); cb([...this.items]); return () => { this.subs.delete(cb); }; }
  subscribeSpots(cb: (spots: CustomSpot[]) => void) { this.spotSubs.add(cb); cb([...this.spots]); return () => { this.spotSubs.delete(cb); }; }

  // (where exactly is left out until 06_exact_place.sql is run: the app says so)
  async add(name: string, spotId: string, category: string | null = null, detail: string | null = null) {
    this.online();
    if (detail && !(await this.canDetail())) detail = null;
    const it: Item = { id: crypto.randomUUID(), name, spotId, category, detail, updatedAt: Date.now(), movedAt: Date.now(), movedBy: this.userId, movedFrom: null };
    this.items = [it, ...this.items]; this.pending.set(it.id, it); this.emit();   // show it at once, save behind the scenes
    const row: Record<string, unknown> = { id: it.id, name, spot_id: spotId };
    if (category) row.category = category;
    if (detail) row.detail = detail;
    const { error } = await this.sb.from('items').insert(row);
    this.pending.delete(it.id);
    if (error) { this.items = this.items.filter(i => i.id !== it.id); this.emit(); throw new Error(missing(error) ? SETUP : 'Could not save: ' + error.message); }
    return it;
  }
  // (the database stamps who moved it and when; this is only the quick guess until its answer comes back)
  async move(id: string, spotId: string, detail?: string | null) {
    this.online();
    const from = this.items.find(i => i.id === id)?.spotId;
    const moving = !!from && from !== spotId;
    const local: Partial<Item> = moving ? { spotId, movedAt: Date.now(), movedBy: this.userId, movedFrom: from } : { spotId };
    const row: Record<string, unknown> = { spot_id: spotId };
    // a new spot: the old "exactly where" doesn't fit any more
    if ((detail !== undefined || moving) && (detail ? await this.canDetail() : this.details)) local.detail = row.detail = detail ?? null;
    await this.update(id, local, row, 'Could not move it: ');
  }
  async edit(id: string, patch: ItemEdit) {
    this.online();
    const row: Record<string, unknown> = {};
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.category !== undefined) row.category = patch.category;
    if (patch.detail !== undefined) {
      if (!(await this.canDetail())) throw new Error(SETUP_06);
      row.detail = patch.detail;
    }
    await this.update(id, patch, row, 'Could not change it: ');
  }
  async lend(id: string, to: string | null) {
    this.online();
    if (!this.lending) await this.refresh().catch(() => {});   // maybe 05 was run since the app opened
    if (!this.lending) throw new Error(SETUP_05);
    await this.update(id, { lentTo: to, lentAt: to ? Date.now() : null }, { lent_to: to }, 'Could not save it: ');
  }
  // If saving fails, only that one thing goes back, and only if nothing newer replaced it meanwhile.
  private async update(id: string, local: Partial<Item>, row: Record<string, unknown>, fail: string) {
    const prev = this.items.find(i => i.id === id);
    if (!prev) return;
    const next = { ...prev, ...local, updatedAt: Date.now() };
    this.items = sortItems(this.items.map(i => (i.id === id ? next : i))); this.emit();
    // the database stamps the time; asking for the row back tells us if it was still there
    const { data, error } = await this.sb.from('items').update(row).eq('id', id).select('id');
    if (error || !data?.length) {
      if (this.items.includes(next)) {
        this.items = error ? sortItems(this.items.map(i => (i === next ? prev : i))) : this.items.filter(i => i !== next);
        this.emit();
      }
      throw new Error(!error ? 'Nothing saved: it was deleted on the other phone.' : missing(error) ? SETUP : fail + error.message);
    }
  }
  // Undo of a delete: the same thing again, under its own id, still lent out if it was. (The database stamps it as
  // put there just now: when it was put there and since when it's lent start again.)
  async restore(it: Item) {
    this.online();
    const back: Item = { ...it, updatedAt: Date.now(), detail: this.details ? it.detail ?? null : null };
    this.items = sortItems([back, ...this.items.filter(i => i.id !== it.id)]); this.pending.set(it.id, back); this.emit();
    const row: Record<string, unknown> = { id: it.id, name: it.name, spot_id: it.spotId };
    if (it.category) row.category = it.category;
    if (it.lentTo && this.lending) row.lent_to = it.lentTo;   // (lending needs 05_moved_and_lent.sql)
    if (it.detail && this.details) row.detail = it.detail;   // (and the exact place 06_exact_place.sql)
    const { error } = await this.sb.from('items').insert(row);
    this.pending.delete(it.id);
    if (error) {
      if (this.items.includes(back)) { this.items = this.items.filter(i => i !== back); this.emit(); }
      throw new Error(missing(error) ? SETUP : 'Could not bring it back: ' + error.message);
    }
    this.save();   // (now it's in the database, it goes in the copy for no signal too)
  }
  async remove(id: string) {
    this.online();
    const prev = this.items.find(i => i.id === id);
    this.items = this.items.filter(i => i.id !== id); this.emit();
    const { error } = await this.sb.from('items').delete().eq('id', id);
    if (error) {
      if (prev && !this.items.some(i => i.id === id)) { this.items = sortItems([prev, ...this.items]); this.emit(); }
      throw new Error('Could not remove it: ' + error.message);
    }
  }

  async saveSpot(sp: CustomSpot) {
    this.online();
    if (sp.hidden && !this.hideCol) await this.refreshSpots().catch(() => {});   // maybe 04 was run since the app opened
    if (sp.hidden && !this.hideCol) throw new Error(SETUP_HIDE);
    const prev = this.spots.find(x => x.id === sp.id);
    this.spots = [...this.spots.filter(x => x.id !== sp.id), sp]; this.emitSpots();
    const [x, y, z] = sp.pos ?? [null, null, null];
    const row: Record<string, unknown> = { id: sp.id, name: sp.name, x, y, z, level: sp.level };
    if (this.hideCol) row.hidden = !!sp.hidden;
    const { error } = await this.sb.from('spots').upsert(row);
    if (error) {
      if (this.spots.includes(sp)) { this.spots = this.spots.filter(x => x !== sp).concat(prev ? [prev] : []); this.emitSpots(); }
      throw new Error(missing(error) ? SETUP : 'Could not save it: ' + error.message);
    }
  }
  async removeSpot(id: string) {
    this.online();
    const prev = this.spots.find(x => x.id === id);
    this.spots = this.spots.filter(x => x.id !== id); this.emitSpots();
    const { error } = await this.sb.from('spots').delete().eq('id', id);
    if (error) {
      if (prev && !this.spots.some(x => x.id === id)) { this.spots = [...this.spots, prev]; this.emitSpots(); }
      throw new Error(missing(error) ? SETUP : 'Could not remove it: ' + error.message);
    }
  }
}
