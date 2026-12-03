-- Run once, after 01_items.sql and 02_members.sql (Supabase: SQL Editor, paste, Run).
-- Adds: your own pins and new names for spots (the "spots" table), and a category for each thing.
-- Safe to run twice.

-- 1. Your own spots: a pin you dropped (has x, y, z and a floor), or a new name for a built-in spot (no x, y, z).
create table if not exists public.spots (
  id text primary key check (char_length(id) between 1 and 80),
  name text not null check (char_length(name) between 1 and 80),
  x real, y real, z real,
  level smallint check (level between 0 and 2),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  -- a pin has x, y, z and a floor; a new name has none of them. Sane numbers only (no NaN or infinity).
  check ((x is null) = (y is null) and (x is null) = (z is null) and (x is null) = (level is null)),
  check (x is null or (abs(x) < 1000 and abs(y) < 1000 and abs(z) < 1000))
);
alter table public.spots enable row level security;
revoke all on table public.spots from anon;
grant select, insert, update, delete on table public.spots to authenticated;
drop policy if exists "members can read" on public.spots;
drop policy if exists "members can add" on public.spots;
drop policy if exists "members can change" on public.spots;
drop policy if exists "members can remove" on public.spots;
create policy "members can read" on public.spots for select to authenticated using (public.is_member());
create policy "members can add" on public.spots for insert to authenticated with check (public.is_member());
create policy "members can change" on public.spots for update to authenticated using (public.is_member()) with check (public.is_member());
create policy "members can remove" on public.spots for delete to authenticated using (public.is_member());
drop trigger if exists spots_touch on public.spots;
create trigger spots_touch before update on public.spots for each row execute function public.touch_updated_at();
do $$ begin alter publication supabase_realtime add table public.spots; exception when duplicate_object then null; end $$;

-- 2. A category for each thing (optional), like Clothes or Tools.
alter table public.items add column if not exists category text check (category is null or char_length(category) between 1 and 40);
