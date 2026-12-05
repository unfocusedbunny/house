-- Run once, after 05_moved_and_lent.sql (Supabase: SQL Editor, paste, Run). Safe to run twice.
-- Adds: where exactly a thing is inside its spot ("Section 3, drawer 2 from the top"), said into the mic or typed.
alter table public.items add column if not exists detail text check (detail is null or char_length(detail) between 1 and 200);
