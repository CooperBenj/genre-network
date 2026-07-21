// Shared catalog types + rules used by both the /graph archive view and
// /discover.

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

export type Band = {
  id: string;
  name: string;
  country: string | null;
  musicbrainz_id: string;
  genre_id: string | null;
  popularity: number | null;
  genre_confidence?: number | null;
  trivia?: BandTrivia;
};

// Bands whose genre placement scored below this against MusicBrainz tag
// votes are hidden until reviewed. Null/undefined means "no tag data" (or
// the column doesn't exist yet) — those stay visible.
export const MIN_GENRE_CONFIDENCE = 0.5;

export function hasConfidentGenre(band: Band): boolean {
  return band.genre_confidence == null || band.genre_confidence >= MIN_GENRE_CONFIDENCE;
}
