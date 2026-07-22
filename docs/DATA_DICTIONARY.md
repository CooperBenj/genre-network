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

**Row Level Security is enabled** (`data/migrations/0004_public_table_rls.sql`,
July 2026 — a Supabase security-linter finding, previously RLS was disabled
here entirely). Public catalog data: anyone, including anonymous requests,
can `SELECT`. No `INSERT`/`UPDATE`/`DELETE` policy exists for any role — the
only way to write is the backend's service-role key, which bypasses RLS
(same key every `data/ingestion/`/`data/cleaning/` script already uses).

## bands
| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key | Generated | Generated |
| name | text | Band name | Cross-source resolution |
| country | text | Country of origin, ISO-3166-1 alpha-2. Audited in `data/cleaning/normalize_region.py`: every non-null value already was a clean 2-letter code (no full-name/inconsistent values ever existed here) — the gap was coverage, not format, so the script backfills nulls from the cached MusicBrainz response rather than reformatting anything | MusicBrainz |
| musicbrainz_id | text, unique | External ID | MusicBrainz |
| genre_id | uuid, references genres(id), nullable | Assigned genre (may be any level of the hierarchy — deep-strata bands attach to sub/micro-genres via `data/ingestion/seed_deep_strata.py`). NULL when a placement was removed because the artist's MusicBrainz tag votes contradicted it (`data/cleaning/reclean_genres.py`) | Inference step |
| popularity | int, nullable | Prominence proxy (MusicBrainz search score, 0-100); drives surface-to-deep artifact placement and rarity tiers in the frontend. NULL renders as the deepest tier. Upgrade path: Last.fm/Wikidata enrichment (PRD § Next Phase) | MusicBrainz, `backfill_popularity.py` |
| genre_confidence | real, nullable | How well the artist's MusicBrainz per-tag vote counts support `genre_id` (0-1, scale in `data/cleaning/genre_confidence.py`: ≥0.9 top-2 voted tag, 0.5 display threshold, ≤0.2 contradicted). NULL = no community tag data (kept visible). The frontend hides bands below 0.5. Column added via `ALTER TABLE bands ADD COLUMN IF NOT EXISTS genre_confidence real;` | `reclean_genres.py` / seed scripts |
| active_start_year | int, nullable | First year of activity, parsed from MusicBrainz `life-span.begin` (year component only). NULL means no cached life-span data — never 0 | `data/cleaning/derive_era.py`, from `data/cleaning/.mb_cache/` |
| active_end_year | int, nullable | Last year of activity, from `life-span.end`. NULL means either unknown or still active — the frontend/`/discover` treat a NULL end as "ongoing" (compared against the current year), not as "ended in year 0" | `data/cleaning/derive_era.py` |
| region | text, nullable | Coarse geography derived from `country` via a two-tier, threshold-based mapping in `data/cleaning/geography.py`: a country with ≥15 bands in our data gets its own named region (e.g. `GB` → "UK", specific enough for "UK punk"-style queries); everyone else groups into a UN M49-style sub-region bucket (e.g. "West Africa"). The threshold is mechanical (recomputed from live counts), not a per-country editorial call — see docs/DECISIONS.md. NULL when `country` is null or unrecognized (MusicBrainz placeholders `SU`/`XW` always resolve to NULL) | `data/cleaning/normalize_region.py` |
| descriptor_tags | text[], nullable | 1-4 mood/intensity descriptors from the fixed, closed vocabulary in `data/cleaning/descriptor_vocabulary.py` (28 words spanning intensity/mood/production texture — never open-ended LLM text). Claude assigns tags per band from cached MusicBrainz folksonomy tags + genre lineage + era only, never told the band's name (so it cannot draw on outside knowledge of that specific artist); evidence + rationale for every assignment is logged to `data/cleaning/.descriptor_cache/` for audit. NULL/empty when the band has neither tags nor a genre placement to draw evidence from | `data/cleaning/enrich_descriptor_tags.py` |
| name_script | text, nullable | Script/writing-system of `name`, one of `latin` \| `cjk` \| `cyrillic` \| `other`, detected via Unicode character-name analysis (`data/cleaning/name_script.py`: buckets each letter by its `unicodedata.name` prefix — e.g. `LATIN`, `CJK UNIFIED IDEOGRAPH`/`HIRAGANA`/`KATAKANA`, `CYRILLIC` — and returns whichever bucket has the most letters in the name; diacritics like José or Antonín Dvořák stay `latin`, punctuation/quote variants like Lee "Scratch" Perry are ignored entirely since only letters are counted). NULL until `data/cleaning/detect_name_script.py apply` has run. **This is UX/accessibility metadata only, not a data-quality or exclusion mechanism** — no artist is treated as lower quality, hidden, or removed from the catalog based on this field; the underlying `name` value was never incorrect. It exists solely to drive an optional client-side display toggle ("Show: All scripts / Latin script only") in `/discover` and `/graph`, defaulting to showing every script. See docs/DECISIONS.md | `data/cleaning/detect_name_script.py` |
| trivia | jsonb, nullable | Sourced facts — a subset of `{wikidata_qid, founded_year, founded_place, awards[]}`, each key present only when Wikidata had a clean structured value for it. Matched to the band via MusicBrainz artist ID (Wikidata property `P434`, exact — no name-matching ambiguity). **Never LLM-generated** — every value traces to a specific Wikidata claim; a fact Wikidata doesn't have is omitted, never invented. NULL until `data/cleaning/enrich_band_trivia.py apply` has run | `data/cleaning/enrich_band_trivia.py` |

**Row Level Security is enabled** (`data/migrations/0004_public_table_rls.sql`,
July 2026 — a Supabase security-linter finding; RLS was disabled here
entirely before this, and the anon key could `INSERT` directly into this
table via PostgREST — confirmed live and immediately cleaned up, see
docs/DECISIONS.md). Same shape as `genres`: public `SELECT` for anyone, no
`INSERT`/`UPDATE`/`DELETE` policy for any role — only the backend's
service-role key can write.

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

## search_log
Every `/discover` query's full decomposition — input text, the structured plan
the planner produced, and how many results it returned — logged as a
first-class data asset (the seed of a real recommendation-quality feedback
loop), not a debug log.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| query_text | text | The user's raw free-text query | Client, via `POST /discover` |
| structured_plan | jsonb | The validated `QueryPlan` (genre_candidates, era_range, region, mood_descriptors, ambiguity_note) — post-validation, i.e. what was actually executed, not the model's raw output | Backend `/discover` |
| result_count | int | Number of results returned | Backend `/discover` |
| user_id | uuid, references auth.users(id), nullable | Signed-in querent, if any | Client session |
| created_at | timestamptz, default now() | When the query ran | Generated |

**Row Level Security is enabled with no grants.** Written only by the backend
using the service-role key (which bypasses RLS entirely); the anon/public key
used by the frontend cannot read or write this table at all.

## discover_interactions
Per-user click-through signal: one row per (user, result) a user actually
followed a listen link on, tied to the query's matched dimensions — the seed
of real personalization. The band-level counterpart of `user_recovered_bands`,
same RLS shape.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| user_id | uuid, references auth.users(id) | Clicking user | Supabase Auth session |
| band_id | uuid, references bands(id) | Band clicked through to | Client, on listen-link click |
| query_text | text, nullable | The query that produced this result | Client |
| matched_genre_id | uuid, references genres(id), nullable | The band's own genre placement at click time | Client, from the `/discover` result payload |
| matched_era_start | int, nullable | The result's era range, if any | Client |
| matched_era_end | int, nullable | The result's era range, if any | Client |
| matched_region | text, nullable | The result's region, if any | Client |
| matched_descriptors | text[], nullable | The result's descriptor tags at click time | Client |
| clicked_at | timestamptz, default now() | When the click happened | Generated |

**Row Level Security is enabled**, with the same own-rows-only select/insert
policies as `user_explored_genres` / `user_recovered_bands`.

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
