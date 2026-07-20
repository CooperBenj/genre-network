-- /discover schema migration (Part 1 of the natural-language discovery build).
--
-- supabase-py talks to PostgREST, which has no DDL support, so this file must
-- be run once by hand in the Supabase SQL editor (same constraint that
-- applied to the parent_genre_id and genre_confidence columns earlier in
-- this project — see seed_genre_tree.py / reclean_genres.py). Every
-- statement is idempotent (IF NOT EXISTS) so re-running this file is safe.
--
-- After running this, the scripts in data/cleaning/ (derive_era.py,
-- normalize_region.py, enrich_descriptor_tags.py) can `apply` their backfills,
-- and the backend /discover endpoint can read/write the new tables.

-- --- bands: era, region, mood/descriptor vocabulary -------------------------

ALTER TABLE bands ADD COLUMN IF NOT EXISTS active_start_year int;
ALTER TABLE bands ADD COLUMN IF NOT EXISTS active_end_year int;
-- Unknown era is NULL, not 0 — see docs/DATA_DICTIONARY.md.

ALTER TABLE bands ADD COLUMN IF NOT EXISTS region text;
-- Derived from the existing `country` field (normalized to ISO-3166 alpha-2
-- first) via the documented mapping in data/cleaning/normalize_region.py.
-- `country` itself is left as-is; `region` is the new coarser-grained,
-- query-friendly field era/geography queries actually filter on.

ALTER TABLE bands ADD COLUMN IF NOT EXISTS descriptor_tags text[];
-- Drawn only from the fixed vocabulary in
-- data/cleaning/enrich_descriptor_tags.py (DESCRIPTOR_VOCABULARY) — never
-- open-ended LLM output. See that script's module docstring and
-- docs/DECISIONS.md for why a closed vocabulary was chosen over a free one.

-- --- search_log: every /discover query + its structured decomposition ------
--
-- Written server-side only, with the backend's service-role key (which
-- bypasses RLS entirely) via POST /discover. RLS is enabled with no grants
-- so the anon/public key cannot read or write this table at all — it is not
-- meant to be queried directly from the frontend.

CREATE TABLE IF NOT EXISTS search_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_text text NOT NULL,
  structured_plan jsonb NOT NULL,
  result_count int NOT NULL,
  user_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE search_log ENABLE ROW LEVEL SECURITY;

-- --- discover_interactions: per-user click-through signal -------------------
--
-- One row per (user, result) click-through, associated with the query's
-- matched dimensions — the seed of real personalization (Part 3, item 16).
-- Same shape/policy convention as user_explored_genres / user_recovered_bands.

CREATE TABLE IF NOT EXISTS discover_interactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  band_id uuid NOT NULL REFERENCES bands(id),
  query_text text,
  matched_genre_id uuid REFERENCES genres(id),
  matched_era_start int,
  matched_era_end int,
  matched_region text,
  matched_descriptors text[],
  clicked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE discover_interactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "select own discover interactions" ON discover_interactions
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "insert own discover interactions" ON discover_interactions
  FOR INSERT WITH CHECK (auth.uid() = user_id);
