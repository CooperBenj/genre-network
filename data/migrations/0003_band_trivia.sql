-- Sourced trivia (Part 1 of the dossier-enrichment build): founding
-- year/place and notable awards, pulled from Wikidata by MusicBrainz ID
-- (data/cleaning/enrich_band_trivia.py) — never LLM-generated, so nothing
-- here can be a hallucinated "fact." Run once in the Supabase SQL editor,
-- same constraint as 0001_discover_schema.sql (PostgREST has no DDL).

ALTER TABLE bands ADD COLUMN IF NOT EXISTS trivia jsonb;
