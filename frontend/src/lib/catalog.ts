// Shared catalog types + rules used by both /graph (card browsing) and
// /discover (search).

export const API_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

export type Genre = {
  id: string;
  name: string;
  parent_genre_id: string | null;
};

// Sourced (never LLM-generated) facts from Wikidata — see
// data/cleaning/enrich_band_trivia.py. Structurally the same shape as
// band-dossier.tsx's `Trivia`, defined separately here to avoid a circular
// import (band-dossier.tsx already imports API_BASE_URL from this file).
export type BandTrivia = {
  wikidata_qid?: string;
  founded_year?: number;
  founded_place?: string;
  awards?: string[];
} | null;

// Mirrors a row of GET /bands (i.e. the `bands` table — see
// docs/DATA_DICTIONARY.md). Enrichment columns are optional because a given
// deployment may not have run the corresponding backfill yet.
export type Band = {
  id: string;
  name: string;
  country: string | null;
  musicbrainz_id: string;
  genre_id: string | null;
  popularity: number | null;
  genre_confidence?: number | null;
  active_start_year?: number | null;
  active_end_year?: number | null;
  region?: string | null;
  descriptor_tags?: string[] | null;
  trivia?: BandTrivia;
  name_script?: NameScript;
};

// Script/writing-system of `name` — UX/accessibility display metadata only
// (docs/DATA_DICTIONARY.md, docs/DECISIONS.md). Never a filter on what's in
// the database or a quality signal; drives an optional client-side display
// toggle that defaults to showing every script. `undefined`/`null` means
// unclassified (backfill hasn't reached this band yet) and always displays.
export type NameScript = 'latin' | 'cjk' | 'cyrillic' | 'other' | null;

export type ScriptFilter = 'all' | 'latin_only';

export function passesScriptFilter(script: NameScript | undefined, filter: ScriptFilter): boolean {
  if (filter === 'all') return true;
  return script == null || script === 'latin';
}

// Bands whose genre placement scored below this against MusicBrainz tag
// votes are hidden until reviewed. Null/undefined means "no tag data" (or
// the column doesn't exist yet) — those stay visible.
export const MIN_GENRE_CONFIDENCE = 0.5;

export function hasConfidentGenre(band: Band): boolean {
  return band.genre_confidence == null || band.genre_confidence >= MIN_GENRE_CONFIDENCE;
}
