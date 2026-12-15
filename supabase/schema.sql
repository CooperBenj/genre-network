-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again.

create table if not exists public.saved_artists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- MusicBrainz id for catalog artists; null for artists the user typed in.
  artist_id text,
  name text not null check (char_length(name) between 1 and 200),
  listened boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, artist_id)
);

create table if not exists public.visited_genres (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  genre_slug text not null check (char_length(genre_slug) between 1 and 100),
  visited_at timestamptz not null default now(),
  primary key (user_id, genre_slug)
);

-- Each AI search: the question, the plan the AI produced, and how many artists
-- matched. Also how the server counts the daily limit.
create table if not exists public.ai_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  query text not null check (char_length(query) between 1 and 300),
  plan jsonb not null,
  result_count int not null,
  created_at timestamptz not null default now()
);
create index if not exists ai_searches_user_time on public.ai_searches (user_id, created_at desc);

alter table public.saved_artists enable row level security;
alter table public.visited_genres enable row level security;
alter table public.ai_searches enable row level security;

drop policy if exists "own saved artists" on public.saved_artists;
create policy "own saved artists" on public.saved_artists
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own visited genres" on public.visited_genres;
create policy "own visited genres" on public.visited_genres
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own ai searches" on public.ai_searches;
create policy "own ai searches" on public.ai_searches
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- No delete: the history also enforces the daily limit.
grant select, insert on public.ai_searches to authenticated;
grant select, insert, update, delete on public.saved_artists, public.visited_genres to authenticated;

-- Called once a day by the site (frontend/vercel.json) so a free-tier project
-- is not paused for inactivity.
create or replace function public.ping() returns int language sql stable as 'select 1';
grant execute on function public.ping() to anon, authenticated;
