# Data Dictionary

Every table and column below exists in the live Supabase database. Nothing
here is planned or forthcoming — this is a paused, MVP-complete project
(docs/ROADMAP.md), so a schema element that does not exist is simply not
documented.

Where a column exists but is empty in practice, that is stated on the
column, because "the feature is built" and "the data is there" are not the
same claim.

**Live row counts (July 2026):** 661 genres (20 top-level), 4,058 bands, of
which 3,951 have a genre placement, 3,924 a region, 3,508 activity dates,
and 4,058 a detected name script.

Bands reference a single genre directly via `bands.genre_id`. There is no
band↔genre join table.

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
| genre_id | uuid, references genres(id), nullable | Assigned genre (may be any level of the hierarchy — bands attach to sub/micro-genres via `data/ingestion/seed_subgenre_bands.py`). NULL when a placement was removed because the artist's MusicBrainz tag votes contradicted it (`data/cleaning/reclean_genres.py`) | Inference step |
| popularity | int, nullable | Prominence proxy (MusicBrainz search score, 0-100). Sorts bands within a genre so the better-known ones appear first, in both `/graph` and `/discover`'s genre browse, and breaks ties among equally-close related artists. NULL sorts last. It no longer drives any rarity/tier label — that display concept was removed in July 2026 (docs/DECISIONS.md) partly because it presented NULL, i.e. "we have no data", as a positive claim of rarity. | MusicBrainz, `backfill_popularity.py` |
| genre_confidence | real, nullable | How well the artist's MusicBrainz per-tag vote counts support `genre_id` (0-1, scale in `data/cleaning/genre_confidence.py`: ≥0.9 top-2 voted tag, 0.5 display threshold, ≤0.2 contradicted). NULL = no community tag data (kept visible). The frontend hides bands below 0.5. Column added via `ALTER TABLE bands ADD COLUMN IF NOT EXISTS genre_confidence real;` | `reclean_genres.py` / seed scripts |
| active_start_year | int, nullable | First year of activity, parsed from MusicBrainz `life-span.begin` (year component only). NULL means no cached life-span data — never 0 | `data/cleaning/derive_era.py`, from `data/cleaning/.mb_cache/` |
| active_end_year | int, nullable | Last year of activity, from `life-span.end`. NULL means either unknown or still active — the frontend/`/discover` treat a NULL end as "ongoing" (compared against the current year), not as "ended in year 0" | `data/cleaning/derive_era.py` |
| region | text, nullable | Coarse geography derived from `country` via a two-tier, threshold-based mapping in `data/cleaning/geography.py`: a country with ≥15 bands in our data gets its own named region (e.g. `GB` → "UK", specific enough for "UK punk"-style queries); everyone else groups into a UN M49-style sub-region bucket (e.g. "West Africa"). The threshold is mechanical (recomputed from live counts), not a per-country editorial call — see docs/DECISIONS.md. NULL when `country` is null or unrecognized (MusicBrainz placeholders `SU`/`XW` always resolve to NULL) | `data/cleaning/normalize_region.py` |
| descriptor_tags | text[], nullable | **Currently empty for all 4,058 bands — the enrichment pass has never been run against the live database.** The column and the script both work; the data is simply not there, so mood terms in a `/discover` query contribute nothing to scoring today. When populated: 1-4 mood/intensity descriptors from the fixed, closed vocabulary in `data/cleaning/descriptor_vocabulary.py` (28 words spanning intensity/mood/production texture — never open-ended LLM text). Claude assigns tags per band from cached MusicBrainz folksonomy tags + genre lineage + era only, never told the band's name (so it cannot draw on outside knowledge of that specific artist); evidence + rationale for every assignment is logged to `data/cleaning/.descriptor_cache/` for audit. NULL/empty when the band has neither tags nor a genre placement to draw evidence from | `data/cleaning/enrich_descriptor_tags.py` |
| name_script | text, nullable | Script/writing-system of `name`, one of `latin` \| `cjk` \| `cyrillic` \| `other`, detected via Unicode character-name analysis (`data/cleaning/name_script.py`: buckets each letter by its `unicodedata.name` prefix — e.g. `LATIN`, `CJK UNIFIED IDEOGRAPH`/`HIRAGANA`/`KATAKANA`, `CYRILLIC` — and returns whichever bucket has the most letters in the name; diacritics like José or Antonín Dvořák stay `latin`, punctuation/quote variants like Lee "Scratch" Perry are ignored entirely since only letters are counted). NULL until `data/cleaning/detect_name_script.py apply` has run. **This is display metadata only, never a filter or a quality signal** — no artist is hidden or ranked differently because of it, and the underlying `name` was never incorrect. The "Latin script only / All scripts" toggle that once read this column was removed in July 2026 (docs/DECISIONS.md); every artist is always shown. The column is retained because it is what tells the UI which names are worth fetching a romanization for, to display *alongside* the native name. See docs/DECISIONS.md | `data/cleaning/detect_name_script.py` |
| trivia | jsonb, nullable | **Currently empty for all 4,058 bands — `data/cleaning/enrich_band_trivia.py apply` has never been run against the live database**, so the SOURCED FACTS section never renders in the band detail panel. When populated: sourced facts — a subset of `{wikidata_qid, founded_year, founded_place, awards[]}`, each key present only when Wikidata had a clean structured value for it. Matched to the band via MusicBrainz artist ID (Wikidata property `P434`, exact — no name-matching ambiguity). **Never LLM-generated** — every value traces to a specific Wikidata claim; a fact Wikidata doesn't have is omitted, never invented. NULL until `data/cleaning/enrich_band_trivia.py apply` has run | `data/cleaning/enrich_band_trivia.py` |

**Row Level Security is enabled** (`data/migrations/0004_public_table_rls.sql`,
July 2026 — a Supabase security-linter finding; RLS was disabled here
entirely before this, and the anon key could `INSERT` directly into this
table via PostgREST — confirmed live and immediately cleaned up, see
docs/DECISIONS.md). Same shape as `genres`: public `SELECT` for anyone, no
`INSERT`/`UPDATE`/`DELETE` policy for any role — only the backend's
service-role key can write.

## user_explored_genres
Per-user record of which genres they have opened in `/graph`: one row per
(user, genre).

**This is a personalization signal only — it does not gate anything.** It
originally backed a fog-of-war mechanic (a genre's children stayed hidden
until you opened it); that mechanic was removed in July 2026 (see
docs/DECISIONS.md). Rows are still written on every genre open because
"which corners of the catalog does this user actually visit" is worth
keeping for future personalization, but nothing reads them back to decide
what to render.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| user_id | uuid, references auth.users(id) | Exploring user | Supabase Auth session |
| genre_id | uuid, references genres(id) | Genre the user opened | Client, on genre card click |
| explored_at | timestamptz, default now() | When the genre was first opened | Generated |

Unique constraint on (user_id, genre_id) — one row per genre per user.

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

## user_recovered_bands (orphaned — no longer written)
**Nothing reads or writes this table any more.** It backed a per-band
"recover this artifact" interaction in the old `/graph` descent UI, where a
band's name was redacted until you clicked to uncover it. That interaction
was removed in July 2026 along with the rest of the excavation metaphor
(docs/DECISIONS.md).

Deliberately **not dropped**: it holds real rows for real users, dropping it
is irreversible, and an unused table costs nothing. Kept and documented as
orphaned rather than silently left for the next reader to puzzle over. The
schema below is retained for reference.

| Field | Type | Meaning | Source |
|---|---|---|---|
| id | uuid, primary key, default gen_random_uuid() | Generated | Generated |
| user_id | uuid, references auth.users(id) | User | Supabase Auth session (historical) |
| band_id | uuid, references bands(id) | Band | Client (historical) |
| recovered_at | timestamptz, default now() | When the row was written | Generated |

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
of real personalization. Same own-rows-only RLS shape as
`user_explored_genres`. Unlike `user_recovered_bands` this table is live and
actively written on every listen-link click.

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
