-- Run once, after 04_hidden_dots.sql (Supabase: SQL Editor, paste, Run). Safe to run twice.
-- Adds: who moved each thing, when and from where ("Sam moved it here yesterday, from Shoe rack"),
-- and lending ("Lent to Anna since Dec 4").

-- 1. Who moved it. The database fills these in itself, so the app can't get them wrong.
alter table public.items add column if not exists moved_at timestamptz;
alter table public.items add column if not exists moved_by uuid;
alter table public.items add column if not exists moved_from text check (moved_from is null or char_length(moved_from) between 1 and 80);
-- 2. Lent out: who has it. The database stamps since when.
alter table public.items add column if not exists lent_to text check (lent_to is null or char_length(lent_to) between 1 and 60);
alter table public.items add column if not exists lent_at timestamptz;

-- things already in the list: their last change counts as when they were put there
-- (with the "last changed" stamp paused, so this doesn't reshuffle the list)
alter table public.items disable trigger items_touch;
update public.items set moved_at = updated_at, moved_by = updated_by where moved_at is null;
alter table public.items enable trigger items_touch;

create or replace function public.stamp_move() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.moved_at = now(); new.moved_by = auth.uid(); new.moved_from = null;
    new.lent_at = case when new.lent_to is null then null else now() end;
    return new;
  end if;
  if new.spot_id is distinct from old.spot_id then
    new.moved_at = now(); new.moved_by = auth.uid(); new.moved_from = old.spot_id;
  else   -- renamed or re-filed, not moved: keep who put it there
    new.moved_at = old.moved_at; new.moved_by = old.moved_by; new.moved_from = old.moved_from;
  end if;
  if new.lent_to is distinct from old.lent_to then
    new.lent_at = case when new.lent_to is null then null else now() end;
  else
    new.lent_at = old.lent_at;
  end if;
  return new;
end $$;
drop trigger if exists items_moved on public.items;
create trigger items_moved before insert or update on public.items for each row execute function public.stamp_move();

-- 3. Your names, for "Sam moved it". Only the two of you can read them.
alter table public.members add column if not exists name text check (name is null or char_length(name) between 1 and 40);
create or replace function public.house_people() returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select u.id, coalesce(m.name, split_part(m.email, '@', 1))
  from auth.users u join public.members m on lower(m.email) = lower(u.email)
  where public.is_member();
$$;
revoke all on function public.house_people() from public, anon;
grant execute on function public.house_people() to authenticated;

-- Put your names and your own email (the one you log in with) in these two lines; they never go in this public
-- repo. The second line names the other person. Running it again with a fixed first line puts it right.
update public.members set name = 'Your name' where lower(email) = lower('you@example.com');
update public.members set name = 'Their name' where name is null;
