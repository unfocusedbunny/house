// The real house list, behind the login. Only loaded for people who log in, so demo visitors
// never download it. The publishable key is public by design: the database rules
// (only logged-in, invited people) decide who sees what.
import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { Item, Store } from './store';

const URL = 'https://jjnozkalnmfxsycazcsl.supabase.co';
const KEY = 'sb_publishable_ZymGv8XvfuM9aHBGvkFhsA_4SVsv5l-';

let client: SupabaseClient | null = null;
export const supa = () => (client ??= createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }));

type Row = { id: string; name: string; spot_id: string; updated_at: string };
const toItem = (r: Row): Item => ({ id: r.id, name: r.name, spotId: r.spot_id, updatedAt: Date.parse(r.updated_at) });
const sortItems = (a: Item[]) => a.sort((x, y) => y.updatedAt - x.updatedAt);

export async function currentEmail() {
  const { data } = await supa().auth.getSession();
  return data.session?.user.email ?? null;
}

export async function sendLoginLink(email: string) {
  const { error } = await supa().auth.signInWithOtp({
    email, options: { shouldCreateUser: false, emailRedirectTo: location.origin },
  });
  if (!error) return;
  // signups are off, so an email nobody invited can't get in
  if (/signups? not allowed|not found|user/i.test(error.message)) throw new Error('That email isn’t invited yet.');
  if (/rate limit/i.test(error.message)) throw new Error('Too many tries: wait a minute, then try again.');
  throw new Error(error.message);
}

export async function logOut() { await supa().auth.signOut(); }

export class SupaStore implements Store {
  readonly kind = 'real' as const;
  private items: Item[] = [];
  private subs = new Set<(items: Item[]) => void>();
  private channel: RealtimeChannel | null = null;
  private sb = supa();

  async start() {
    await this.refresh();
    // phone and laptop keep each other up to date
    this.channel = this.sb.channel('items')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, p => {
        if (p.eventType === 'DELETE') this.items = this.items.filter(i => i.id !== (p.old as Row).id);
        else {
          const it = toItem(p.new as Row);
          this.items = sortItems([it, ...this.items.filter(i => i.id !== it.id)]);
        }
        this.emit();
      })
      .subscribe();
    document.addEventListener('visibilitychange', this.onVisible);
    return this;
  }
  stop() { this.channel?.unsubscribe(); document.removeEventListener('visibilitychange', this.onVisible); }
  private onVisible = () => { if (!document.hidden) this.refresh().catch(() => {}); };   // catch up after the phone slept

  private async refresh() {
    const { data, error } = await this.sb.from('items').select('id,name,spot_id,updated_at').order('updated_at', { ascending: false });
    if (error) throw new Error(error.message);
    this.items = (data as Row[]).map(toItem);
    this.emit();
  }
  private emit() { const copy = [...this.items]; for (const s of this.subs) s(copy); }
  subscribe(cb: (items: Item[]) => void) { this.subs.add(cb); cb([...this.items]); return () => { this.subs.delete(cb); }; }

  async add(name: string, spotId: string) {
    const it: Item = { id: crypto.randomUUID(), name, spotId, updatedAt: Date.now() };
    this.items = [it, ...this.items]; this.emit();   // show it at once, save behind the scenes
    const { error } = await this.sb.from('items').insert({ id: it.id, name, spot_id: spotId });
    if (error) { this.items = this.items.filter(i => i.id !== it.id); this.emit(); throw new Error('Could not save: ' + error.message); }
    return it;
  }
  async move(id: string, spotId: string) {
    const before = this.items;
    this.items = sortItems(this.items.map(i => (i.id === id ? { ...i, spotId, updatedAt: Date.now() } : i))); this.emit();
    const { error } = await this.sb.from('items').update({ spot_id: spotId, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) { this.items = before; this.emit(); throw new Error('Could not move it: ' + error.message); }
  }
  async remove(id: string) {
    const before = this.items;
    this.items = this.items.filter(i => i.id !== id); this.emit();
    const { error } = await this.sb.from('items').delete().eq('id', id);
    if (error) { this.items = before; this.emit(); throw new Error('Could not remove it: ' + error.message); }
  }
}
