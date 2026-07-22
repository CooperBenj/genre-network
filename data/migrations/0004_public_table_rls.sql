-- Security hardening: enable RLS on genres and bands (Supabase security
-- linter finding, July 2026).
--
-- Both are public catalog data — anyone, including anonymous/unauthenticated
-- requests, should be able to SELECT them (that's the whole point of a
-- public catalog) — but only the backend's service-role key (which bypasses
-- RLS entirely) should ever be able to write to them, matching how every
-- ingestion/cleaning script in data/ingestion/ and data/cleaning/ already
-- writes via SUPABASE_KEY (the service-role key), never the anon/public key.
--
-- Confirmed live before this fix, then immediately cleaned up: the anon key
-- could INSERT directly into both tables via PostgREST — RLS was disabled,
-- so PostgREST's default table grants for the anon/authenticated roles
-- applied unrestricted. See docs/DECISIONS.md for the verification and
-- cleanup record.
--
-- Every other public table in this project (user_explored_genres,
-- user_recovered_bands, search_log, discover_interactions) was audited in
-- the same pass and already has RLS enabled with an appropriate policy —
-- see docs/DECISIONS.md for the full audit. band_genre and
-- popularity_signals are documented as planned but don't exist as real
-- tables yet, so there's nothing to secure there.
--
-- Run once in the Supabase SQL editor (supabase-py/PostgREST has no DDL
-- support — same constraint as every other migration in this directory).
-- Fully idempotent: ENABLE ROW LEVEL SECURITY is a no-op if already
-- enabled, and DROP POLICY IF EXISTS + CREATE POLICY means the policy
-- statements are always safe to re-run too.

ALTER TABLE genres ENABLE ROW LEVEL SECURITY;
ALTER TABLE bands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read access" ON genres;
CREATE POLICY "public read access" ON genres
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "public read access" ON bands;
CREATE POLICY "public read access" ON bands
  FOR SELECT USING (true);

-- Deliberately no INSERT/UPDATE/DELETE policy on either table. With RLS
-- enabled and no policy for a given command, that command is denied to
-- every role subject to RLS (anon, authenticated) — there is no way to
-- write to genres or bands through PostgREST at all now, from any client
-- key. The service-role key bypasses RLS entirely regardless, so this
-- changes nothing about how the backend and every data/ingestion,
-- data/cleaning script already write to these tables.
