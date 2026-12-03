-- Run once, after 03_spots.sql (Supabase: SQL Editor, paste, Run). Safe to run twice.
-- Lets you hide the dot of a built-in storage spot ("Hide dot" in its menu). The spot still shows
-- when you open it or when a search finds something in it.
alter table public.spots add column if not exists hidden boolean not null default false;
