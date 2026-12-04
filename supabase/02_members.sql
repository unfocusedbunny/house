-- Only the people on this list can see or change the house list,
-- even if sign-ups ever get switched on by accident.
-- Put your real emails in place of the two examples before running (they're NOT stored in the code).
create table if not exists public.members (email text primary key);
alter table public.members enable row level security;
revoke all on table public.members from anon, authenticated;
insert into public.members (email) values
  ('you@example.com'),
  ('partner@example.com')
on conflict do nothing;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where lower(m.email) = lower(auth.jwt() ->> 'email'));
$$;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

drop policy if exists "logged in can read" on public.items;
drop policy if exists "logged in can add" on public.items;
drop policy if exists "logged in can change" on public.items;
drop policy if exists "logged in can remove" on public.items;
drop policy if exists "members can read" on public.items;
drop policy if exists "members can add" on public.items;
drop policy if exists "members can change" on public.items;
drop policy if exists "members can remove" on public.items;
create policy "members can read" on public.items for select to authenticated using (public.is_member());
create policy "members can add" on public.items for insert to authenticated with check (public.is_member());
create policy "members can change" on public.items for update to authenticated using (public.is_member()) with check (public.is_member());
create policy "members can remove" on public.items for delete to authenticated using (public.is_member());

-- the database stamps "last changed" itself, so a wrong phone clock can't mess up the order
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); new.updated_by = auth.uid(); return new; end $$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before update on public.items for each row execute function public.touch_updated_at();
