-- Things in the house: one row per thing, in one spot.
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  spot_id text not null check (char_length(spot_id) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

-- Locked: only logged-in people can see or change anything (02_members.sql narrows it to the two of you).
-- Safe to run again: once 02_members.sql has run, the members-only rules stay and nothing here loosens them.
alter table public.items enable row level security;
revoke all on table public.items from anon;
grant select, insert, update, delete on table public.items to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'items' and policyname like 'members can %') then
    drop policy if exists "logged in can read" on public.items;
    drop policy if exists "logged in can add" on public.items;
    drop policy if exists "logged in can change" on public.items;
    drop policy if exists "logged in can remove" on public.items;
    create policy "logged in can read" on public.items for select to authenticated using (true);
    create policy "logged in can add" on public.items for insert to authenticated with check (true);
    create policy "logged in can change" on public.items for update to authenticated using (true) with check (true);
    create policy "logged in can remove" on public.items for delete to authenticated using (true);
  end if;
end $$;

-- Phone and laptop update each other live.
do $$ begin alter publication supabase_realtime add table public.items; exception when duplicate_object then null; end $$;
