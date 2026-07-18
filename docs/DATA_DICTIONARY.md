# Data Dictionary

Reflects the schema actually created in Supabase as of Phase 1/2. `band_genre`
and `popularity_signals` are the planned Phase 3/4 shape and are not yet
implemented — bands currently reference a single genre directly via
`genre_id` rather than through a join table.

## genres
3-level hierarchy: Genre (level 1, top-level) → Subgenre (level 2) → Micro-genre (level 3),
via the self-referencing `parent_genre_id`. Level 1 genres have `parent_genre_id` null;
level 2/3 rows point at their parent's `id`. Populated by
`data/ingestion/seed_genre_tree.py`, which generates subgenres/micro-genres per
top-level genre via the Claude API — see that script for the US-focus/global-flagging
behavior (the global flag is reporting-only, not persisted here).

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key | Generated | Generated |
| name | text, unique | Genre/subgenre/micro-genre name | Seed taxonomy + Claude-generated tree |
| parent_genre_id | uuid, references genres(id), nullable | Parent in the hierarchy; null for top-level genres | Generated |

## bands
| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key | Generated | Generated |
| name | text | Band name | Cross-source resolution |
| country | text | Country of origin | MusicBrainz |
| musicbrainz_id | text, unique | External ID | MusicBrainz |
| genre_id | uuid, references genres(id), nullable | Assigned genre (may be any level of the hierarchy — deep-strata bands attach to sub/micro-genres via `data/ingestion/seed_deep_strata.py`). NULL when a placement was removed because the artist's MusicBrainz tag votes contradicted it (`data/cleaning/reclean_genres.py`) | Inference step |
| popularity | int, nullable | Prominence proxy (MusicBrainz search score, 0-100); drives surface-to-deep artifact placement and rarity tiers in the frontend. NULL renders as the deepest tier. Upgrade path: Last.fm/Wikidata enrichment (PRD § Next Phase) | MusicBrainz, `backfill_popularity.py` |
| genre_confidence | real, nullable | How well the artist's MusicBrainz per-tag vote counts support `genre_id` (0-1, scale in `data/cleaning/genre_confidence.py`: ≥0.9 top-2 voted tag, 0.5 display threshold, ≤0.2 contradicted). NULL = no community tag data (kept visible). The frontend hides bands below 0.5. Column added via `ALTER TABLE bands ADD COLUMN IF NOT EXISTS genre_confidence real;` | `reclean_genres.py` / seed scripts |

## user_explored_genres
Per-user fog-of-war state: one row per (user, genre) the user has uncovered on the
graph. Backs the "veteran vs new user" exploration-depth mechanic from
docs/PRD.md § Core UX Principles.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| user_id | uuid, references auth.users(id) | Exploring user | Supabase Auth session |
| genre_id | uuid, references genres(id) | Genre uncovered by the user | Client, on node click |
| explored_at | timestamptz, default now() | When the genre was first explored | Generated |

Unique constraint on (user_id, genre_id) — a user can only explore a given genre once.

**Row Level Security is enabled.** The frontend queries this table with the public
anon key, so RLS is the only thing stopping one user from reading or writing
another user's exploration rows.

```sql
ALTER TABLE user_explored_genres ENABLE ROW LEVEL SECURITY;

CREATE POLICY "select own explored genres" ON user_explored_genres
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "insert own explored genres" ON user_explored_genres
  FOR INSERT WITH CHECK (auth.uid() = user_id);
```

## user_recovered_bands
Per-user collection state: one row per (user, band) the user has excavated in the
descent view. The band-level counterpart of `user_explored_genres`.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| user_id | uuid, references auth.users(id) | Recovering user | Supabase Auth session |
| band_id | uuid, references bands(id) | Band excavated by the user | Client, on artifact click |
| recovered_at | timestamptz, default now() | When the band was first recovered | Generated |

Unique constraint on (user_id, band_id). **Row Level Security is enabled** with the
same own-rows-only select/insert policies as `user_explored_genres`.

## band_genre (planned, not yet implemented)
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| genre_id | FK to genres | |
| confidence | Genre-placement certainty | Inference step |

## popularity_signals (planned, not yet implemented)
| Field | Meaning | Source |
|---|---|---|
| band_id | FK to bands | |
| source | Signal origin | Last.fm / Reddit / MusicBrainz |
| value | Raw metric at capture | Source API |
| captured_at | Timestamp | Generated |
