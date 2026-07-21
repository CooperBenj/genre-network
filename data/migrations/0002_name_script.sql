-- bands.name_script: script/writing-system detection metadata (accessibility/
-- UX display work — see docs/DECISIONS.md and docs/DATA_DICTIONARY.md).
--
-- This is descriptive metadata only. It is never used to exclude, hide, or
-- downrank an artist, and no artist's underlying name data was ever
-- incorrect — it drives an optional client-side display toggle in /discover
-- and /graph that defaults to showing every script.
--
-- Backfilled by data/cleaning/detect_name_script.py from bands.name via
-- Unicode script-range analysis — no MusicBrainz call needed for this field.
--
-- Run once by hand in the Supabase SQL editor (supabase-py/PostgREST has no
-- DDL support — same constraint as 0001_discover_schema.sql). Idempotent.

ALTER TABLE bands ADD COLUMN IF NOT EXISTS name_script text;
-- One of 'latin' | 'cjk' | 'cyrillic' | 'other', or NULL until
-- data/cleaning/detect_name_script.py apply has run. See
-- data/cleaning/name_script.py for the exact detection rule.
