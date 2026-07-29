// /discover query planner client: calls the backend's POST /discover, plus
// the click-through interaction log (discover_interactions) — the personal-
// ization seed, written directly to Supabase the same way lib/explored.ts
// writes user_explored_genres (RLS-scoped, fire-and-forget).

import { createClient } from '@/utils/supabase/client';
import { API_BASE_URL, type Band, type BandTrivia, type NameScript } from '@/lib/catalog';

export type EraRange = { start_year: number | null; end_year: number | null } | null;

export type QueryPlan = {
  genre_candidates: string[];
  era_range: EraRange;
  region: string | null;
  mood_descriptors: string[];
  ambiguity_note: string | null;
};

export type DiscoverResult = {
  band_id: string;
  name: string;
  musicbrainz_id: string;
  country: string | null;
  genre_id: string | null;
  genre_path: string[];
  era: { start: number | null; end: number | null } | null;
  region: string | null;
  name_script: NameScript;
  descriptor_tags: string[];
  trivia?: BandTrivia;
  popularity: number | null;
  score: number;
  match_explanation: string;
};

export type SchemaStatus = {
  era_ready: boolean;
  region_ready: boolean;
  descriptor_ready: boolean;
  name_script_ready: boolean;
  trivia_ready: boolean;
};

export type DiscoverResponse = {
  query: string;
  plan: QueryPlan;
  results: DiscoverResult[];
  schema_status: SchemaStatus;
};

/** Adapt a plain catalog `Band` row into the `DiscoverResult` shape the
 * shared BandCard renders. Used by /graph and by /discover's genre browse —
 * both show catalog rows rather than scored search hits, so `score` is 0 and
 * the explanation is just the band's placement. */
export function bandToResult(band: Band, genrePath: string[]): DiscoverResult {
  const start = band.active_start_year ?? null;
  const end = band.active_end_year ?? null;
  return {
    band_id: band.id,
    name: band.name,
    musicbrainz_id: band.musicbrainz_id,
    country: band.country,
    genre_id: band.genre_id,
    genre_path: genrePath,
    era: start === null && end === null ? null : { start, end },
    region: band.region ?? null,
    name_script: band.name_script ?? null,
    descriptor_tags: band.descriptor_tags ?? [],
    trivia: band.trivia,
    popularity: band.popularity,
    score: 0,
    match_explanation:
      genrePath.length > 0
        ? `Filed under ${genrePath.join(' / ')}.`
        : 'Not yet placed in the genre tree.',
  };
}

export async function runDiscoverQuery(
  query: string,
  userId: string | null
): Promise<DiscoverResponse> {
  const res = await fetch(`${API_BASE_URL}/discover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, user_id: userId }),
  });
  if (!res.ok) {
    throw new Error(`discover request failed (${res.status})`);
  }
  return res.json();
}

/** Fire-and-forget: record that this user clicked through to a result,
 * tied to the query's matched dimensions — the seed of real personalization. */
export function logDiscoverInteraction(
  userId: string,
  queryText: string,
  result: DiscoverResult
): void {
  const supabase = createClient();
  supabase
    .from('discover_interactions')
    .insert({
      user_id: userId,
      band_id: result.band_id,
      query_text: queryText,
      matched_genre_id: result.genre_id,
      matched_era_start: result.era?.start ?? null,
      matched_era_end: result.era?.end ?? null,
      matched_region: result.region,
      matched_descriptors: result.descriptor_tags,
    })
    .then(({ error }) => {
      if (error) console.error('discover interaction insert failed:', error.message);
    });
}

export type LyricSearchResponse = {
  query: string;
  matched_song: { title: string | null; artist_name: string | null } | null;
  catalog_match: DiscoverResult | null;
  message: string | null;
};

/** POST /discover/lyrics — identify a song/artist from a lyric fragment via
 * the official Genius API (never scraped, never returns lyric text; see
 * docs/DECISIONS.md), then cross-reference into this catalog. Returns a 503
 * if GENIUS_ACCESS_TOKEN isn't configured server-side — surfaced to the
 * caller as a thrown Error, same contract as runDiscoverQuery. */
export async function runLyricSearch(
  fragment: string,
  userId: string | null
): Promise<LyricSearchResponse> {
  const res = await fetch(`${API_BASE_URL}/discover/lyrics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lyric_fragment: fragment, user_id: userId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: undefined }));
    throw new Error(body.detail || `lyric search failed (${res.status})`);
  }
  return res.json();
}

const ROMANIZATION_CACHE = new Map<string, Promise<string | null>>();

/** Official MusicBrainz romanized/transliterated alias for a non-Latin-
 * script artist, via the backend's cache — surfaced alongside the native
 * name, never replacing it (docs/DECISIONS.md). One in-flight request per
 * mbid across the session, same lazy/memoized pattern as fetchCoverUrl. */
export function fetchRomanizedName(musicbrainzId: string): Promise<string | null> {
  const cached = ROMANIZATION_CACHE.get(musicbrainzId);
  if (cached) return cached;
  const promise = fetch(`${API_BASE_URL}/bands/${musicbrainzId}/romanization`)
    .then((res) => (res.ok ? res.json() : { romanized_name: null }))
    .then((data) => data.romanized_name as string | null)
    .catch(() => null);
  ROMANIZATION_CACHE.set(musicbrainzId, promise);
  return promise;
}

const COVER_CACHE = new Map<string, Promise<string | null>>();

// A browse page or search result grid can mount 30-40 CoverThumb components
// at once, each wanting its own cover lookup. Firing all of them
// concurrently floods the backend's shared MusicBrainz rate-limit queue
// (1 req/sec, shared with the dossier endpoint) — observed in practice
// starving a concurrently-opened dossier request for 45+ seconds even
// though the same dossier resolved in under 2s in isolation. Capping
// client-side concurrency here fixes the cause, not just the symptom (the
// backend's own MB_LOCK_TIMEOUT_SECONDS bound is the belt-and-suspenders
// backstop for whatever this doesn't catch — see docs/DECISIONS.md).
const MAX_CONCURRENT_COVER_FETCHES = 4;
let activeCoverFetches = 0;
const coverFetchQueue: (() => void)[] = [];

function runNextCoverFetch(): void {
  if (activeCoverFetches >= MAX_CONCURRENT_COVER_FETCHES) return;
  const next = coverFetchQueue.shift();
  if (!next) return;
  activeCoverFetches += 1;
  next();
}

/** Cover Art Archive thumbnail for a band, via the backend's cache — one
 * in-flight request per mbid across the whole session (memoized here too so
 * re-rendering a card never refetches), concurrency-limited across mbids. */
export function fetchCoverUrl(musicbrainzId: string): Promise<string | null> {
  const cached = COVER_CACHE.get(musicbrainzId);
  if (cached) return cached;

  const promise = new Promise<string | null>((resolve) => {
    coverFetchQueue.push(() => {
      fetch(`${API_BASE_URL}/bands/${musicbrainzId}/cover`)
        .then((res) => (res.ok ? res.json() : { cover_url: null }))
        .then((data) => resolve(data.cover_url as string | null))
        .catch(() => resolve(null))
        .finally(() => {
          activeCoverFetches -= 1;
          runNextCoverFetch();
        });
    });
    runNextCoverFetch();
  });
  COVER_CACHE.set(musicbrainzId, promise);
  return promise;
}
