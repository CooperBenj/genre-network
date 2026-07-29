'use client';

// /discover: natural-language and lyric-based music search. The primary
// discovery surface (docs/DECISIONS.md) — a single prominent query input
// against the real query planner at POST /discover, plus a low-ceremony
// genre browse list for users who'd rather not type. Results render through
// the shared BandCard, the same component /graph uses.
//
// Arriving with ?genre=<id> (from /graph's "search within this genre")
// pre-scopes the browse list to that genre.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import {
  API_BASE_URL,
  hasConfidentGenre,
  passesScriptFilter,
  type Band,
  type Genre,
  type ScriptFilter,
} from '@/lib/catalog';
import {
  runDiscoverQuery,
  runLyricSearch,
  bandToResult,
  type DiscoverResponse,
  type DiscoverResult,
  type LyricSearchResponse,
} from '@/lib/discover';
import { BandCard } from '@/components/band-card';
import { BandDetailPanel, type Dossier } from '@/components/band-detail';

const BROWSE_LIMIT = 40;

function DiscoverSearch() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scopedGenreId = searchParams.get('genre');

  const [genres, setGenres] = useState<Genre[]>([]);
  const [bands, setBands] = useState<Band[]>([]);
  const [ready, setReady] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [response, setResponse] = useState<DiscoverResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    name: string;
    musicbrainzId: string;
    genrePath: string[];
    data: Dossier | 'loading' | 'error';
  } | null>(null);
  // Display-only toggle (docs/DECISIONS.md) — never a database filter, and
  // always defaults to showing every script.
  const [scriptFilter, setScriptFilter] = useState<ScriptFilter>('all');
  const [searchMode, setSearchMode] = useState<'description' | 'lyric'>('description');
  const [lyricResponse, setLyricResponse] = useState<LyricSearchResponse | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const supabase = createClient();
        const [genresRes, bandsRes, userRes] = await Promise.all([
          fetch(`${API_BASE_URL}/genres`),
          fetch(`${API_BASE_URL}/bands`),
          supabase.auth.getUser(),
        ]);
        if (!genresRes.ok || !bandsRes.ok) throw new Error('failed to reach the backend');
        if (cancelled) return;
        setGenres(await genresRes.json());
        setBands(await bandsRes.json());
        setUserId(userRes.data.user?.id ?? null);
        setUserEmail(userRes.data.user?.email ?? null);
        setReady(true);
      } catch (err) {
        if (!cancelled) setCatalogError((err as Error).message);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const genreById = useMemo(() => new Map(genres.map((g) => [g.id, g])), [genres]);
  const topLevel = useMemo(() => genres.filter((g) => g.parent_genre_id === null), [genres]);
  const childrenByParent = useMemo(() => {
    const map = new Map<string, Genre[]>();
    for (const genre of genres) {
      if (!genre.parent_genre_id) continue;
      const list = map.get(genre.parent_genre_id) ?? [];
      list.push(genre);
      map.set(genre.parent_genre_id, list);
    }
    return map;
  }, [genres]);

  // The browse scope lives entirely in the URL (?genre=<id>), so arriving
  // from /graph's "search within this genre" and clicking a genre chip here
  // are the same code path — and any browse view is a shareable link.
  const browseGenre = scopedGenreId ? (genreById.get(scopedGenreId) ?? null) : null;

  const pathTo = useCallback(
    (genre: Genre): Genre[] => {
      const path: Genre[] = [genre];
      let current = genre;
      while (current.parent_genre_id) {
        const parent = genreById.get(current.parent_genre_id);
        if (!parent) break;
        path.unshift(parent);
        current = parent;
      }
      return path;
    },
    [genreById]
  );

  const descendantGenreIds = useCallback(
    (rootId: string): Set<string> => {
      const found = new Set<string>();
      const stack = [rootId];
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (found.has(id)) continue;
        found.add(id);
        for (const child of childrenByParent.get(id) ?? []) stack.push(child.id);
      }
      return found;
    },
    [childrenByParent]
  );

  const browseResults: DiscoverResult[] = useMemo(() => {
    if (!browseGenre) return [];
    const ids = descendantGenreIds(browseGenre.id);
    return bands
      .filter((b) => b.genre_id && ids.has(b.genre_id) && hasConfidentGenre(b))
      .sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1))
      .slice(0, BROWSE_LIMIT)
      .map((band) => {
        const genre = band.genre_id ? genreById.get(band.genre_id) : null;
        return bandToResult(band, genre ? pathTo(genre).map((g) => g.name) : []);
      });
  }, [browseGenre, bands, descendantGenreIds, genreById, pathTo]);

  const runSearch = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      if (scopedGenreId) router.replace('/discover');
      setSearching(true);
      setSearchError(null);
      setLyricResponse(null);
      try {
        const result = await runDiscoverQuery(q, userId);
        setResponse(result);
      } catch (err) {
        setSearchError((err as Error).message);
        setResponse(null);
      } finally {
        setSearching(false);
      }
    },
    [userId, scopedGenreId, router]
  );

  const runLyricSearchHandler = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      if (scopedGenreId) router.replace('/discover');
      setSearching(true);
      setSearchError(null);
      setResponse(null);
      try {
        const result = await runLyricSearch(q, userId);
        setLyricResponse(result);
      } catch (err) {
        setSearchError((err as Error).message);
        setLyricResponse(null);
      } finally {
        setSearching(false);
      }
    },
    [userId, scopedGenreId, router]
  );

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (searchMode === 'lyric') {
        runLyricSearchHandler(query);
      } else {
        runSearch(query);
      }
    },
    [query, searchMode, runSearch, runLyricSearchHandler]
  );

  /** Hand a lyric hit we couldn't place off to the description planner —
   * the artist may be in the catalog under a slightly different name. */
  const searchArtistByName = useCallback(
    (artist: string) => {
      setSearchMode('description');
      setQuery(artist);
      setLyricResponse(null);
      runSearch(artist);
    },
    [runSearch]
  );

  const handleBrowse = useCallback(
    (genre: Genre) => {
      setResponse(null);
      setLyricResponse(null);
      setSearchError(null);
      setQuery('');
      router.replace(scopedGenreId === genre.id ? '/discover' : `/discover?genre=${genre.id}`);
    },
    [router, scopedGenreId]
  );

  const clearBrowse = useCallback(() => {
    router.replace('/discover');
  }, [router]);

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }, [router]);

  const openDetail = useCallback(
    (name: string, musicbrainzId: string) => {
      const band = bands.find((b) => b.musicbrainz_id === musicbrainzId);
      const genre = band?.genre_id ? genreById.get(band.genre_id) : null;
      const genrePath = genre ? pathTo(genre).map((g) => g.name) : [];
      setDetail({ name, musicbrainzId, genrePath, data: 'loading' });
      fetch(`${API_BASE_URL}/bands/${musicbrainzId}/dossier`)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
        .then((data: Dossier) => {
          setDetail((cur) => (cur && cur.musicbrainzId === musicbrainzId ? { ...cur, data } : cur));
        })
        .catch(() => {
          setDetail((cur) =>
            cur && cur.musicbrainzId === musicbrainzId ? { ...cur, data: 'error' } : cur
          );
        });
    },
    [bands, genreById, pathTo]
  );

  const openDetailByMbid = useCallback(
    (mbid: string) => {
      const band = bands.find((b) => b.musicbrainz_id === mbid);
      openDetail(band?.name ?? 'Unknown', mbid);
    },
    [bands, openDetail]
  );

  const detailTrivia = useMemo(
    () => bands.find((b) => b.musicbrainz_id === detail?.musicbrainzId)?.trivia,
    [bands, detail]
  );

  const lyricMatch = searchMode === 'lyric' ? (lyricResponse?.catalog_match ?? null) : null;

  const allResults = useMemo(() => {
    if (browseGenre) return browseResults;
    if (searchMode === 'lyric') {
      if (!lyricResponse) return null;
      return lyricResponse.catalog_match ? [lyricResponse.catalog_match] : [];
    }
    return response?.results ?? null;
  }, [browseGenre, browseResults, searchMode, lyricResponse, response]);

  const displayResults = useMemo(
    () => allResults?.filter((r) => passesScriptFilter(r.name_script, scriptFilter)) ?? null,
    [allResults, scriptFilter]
  );
  const plan = searchMode === 'description' ? (response?.plan ?? null) : null;

  if (catalogError) {
    return (
      <div className="relative flex h-screen w-screen items-center justify-center bg-void px-6 text-center">
        <p className="font-mono text-sm text-ember">
          BACKEND UNREACHABLE :: {catalogError} — is the backend running at {API_BASE_URL}?
        </p>
        <div className="film-grain" />
        <div className="page-vignette" />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen w-screen bg-void text-bone">
      <header className="sticky top-0 z-30 flex flex-wrap items-baseline justify-between gap-2 border-b border-steel bg-void/85 px-6 py-3 backdrop-blur-sm">
        <div className="flex items-baseline gap-4">
          <Link href="/discover" className="font-display text-xl tracking-[0.2em] text-bone hover:text-brass">
            GENRE//NET
          </Link>
          <span className="font-mono text-[10px] tracking-[0.3em] text-brass/70">DISCOVER</span>
        </div>
        <div className="flex items-baseline gap-5 font-mono text-xs text-bone/60">
          <Link href="/graph" className="text-bone/40 hover:text-brass">
            [ CATALOG ]
          </Link>
          {userEmail && (
            <>
              <span className="hidden text-bone/35 md:inline">{userEmail}</span>
              <button type="button" onClick={handleSignOut} className="text-bone/40 hover:text-brass">
                [ sign out ]
              </button>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 pb-24 pt-16">
        <p className="mb-2 font-mono text-xs tracking-[0.35em] text-bone/40">
          {ready ? `${genres.length} GENRES · ${bands.length} BANDS` : 'LOADING CATALOG'}
        </p>
        <h1 className="mb-8 font-display text-3xl uppercase tracking-wide text-bone/90">
          {searchMode === 'lyric' ? 'Name that song.' : 'Describe what you want to hear.'}
        </h1>

        <div className="mb-3 flex gap-1 font-mono text-[10px] tracking-widest">
          <button
            type="button"
            onClick={() => setSearchMode('description')}
            className={`border px-2.5 py-1 uppercase ${
              searchMode === 'description'
                ? 'border-brass-dim text-brass'
                : 'border-steel text-bone/40 hover:text-bone'
            }`}
          >
            Search by description
          </button>
          <button
            type="button"
            onClick={() => setSearchMode('lyric')}
            className={`border px-2.5 py-1 uppercase ${
              searchMode === 'lyric'
                ? 'border-brass-dim text-brass'
                : 'border-steel text-bone/40 hover:text-bone'
            }`}
          >
            Search by lyric
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mb-3">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              searchMode === 'lyric'
                ? 'paste a line of lyrics, e.g. "is this the real life"…'
                : 'e.g. gritty early 80s UK punk, or mellow jazz from the 1950s…'
            }
            className="w-full border border-steel bg-slab px-4 py-3 font-mono text-sm text-bone placeholder-bone/25 outline-none focus:border-brass-dim"
          />
        </form>

        <div className="mb-4 flex items-center gap-2 font-mono text-[10px] tracking-widest text-bone/40">
          <span>SHOW:</span>
          <button
            type="button"
            onClick={() => setScriptFilter('all')}
            className={scriptFilter === 'all' ? 'text-brass' : 'text-bone/40 hover:text-brass'}
          >
            [ ALL SCRIPTS ]
          </button>
          <button
            type="button"
            onClick={() => setScriptFilter('latin_only')}
            className={scriptFilter === 'latin_only' ? 'text-brass' : 'text-bone/40 hover:text-brass'}
          >
            [ LATIN SCRIPT ONLY ]
          </button>
        </div>

        {searching && <p className="cursor-blink font-mono text-xs text-bone/50">SEARCHING</p>}
        {searchError && (
          <p className="font-mono text-xs text-ember">SEARCH FAILED :: {searchError}</p>
        )}

        {plan && !searching && (
          <div className="mb-6 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tracking-widest text-bone/40">
            {plan.genre_candidates.map((g) => (
              <span key={g} className="border border-steel px-1.5 py-0.5 text-bone/70">
                {g.toUpperCase()}
              </span>
            ))}
            {plan.era_range && (plan.era_range.start_year || plan.era_range.end_year) && (
              <span className="border border-steel px-1.5 py-0.5 text-bone/70">
                {plan.era_range.start_year ?? '?'}–{plan.era_range.end_year ?? '?'}
              </span>
            )}
            {plan.region && (
              <span className="border border-steel px-1.5 py-0.5 text-bone/70">{plan.region}</span>
            )}
            {plan.mood_descriptors.map((d) => (
              <span key={d} className="border border-brass-dim/50 px-1.5 py-0.5 text-brass/80">
                {d}
              </span>
            ))}
            {plan.ambiguity_note && (
              <span className="w-full text-cold/80">note: {plan.ambiguity_note}</span>
            )}
          </div>
        )}

        {/* Identified song — the headline answer of a lyric search, whether or
            not the artist turns out to be in this catalog. */}
        {searchMode === 'lyric' && lyricResponse?.matched_song && !searching && (
          <div className="mb-6 border-l-2 border-brass-dim bg-slab/50 py-3 pl-4">
            <p className="mb-1 font-mono text-[10px] tracking-[0.3em] text-bone/35">IDENTIFIED</p>
            <p className="font-display text-2xl uppercase tracking-wide text-bone/90">
              {lyricResponse.matched_song.title ?? 'Unknown title'}
            </p>
            <p className="font-mono text-xs text-brass/80">
              {lyricResponse.matched_song.artist_name ?? 'unknown artist'}
            </p>
            {!lyricResponse.catalog_match && (
              <div className="mt-3">
                <p className="font-mono text-[11px] leading-snug text-bone/50">
                  We know the song, but {lyricResponse.matched_song.artist_name ?? 'this artist'} is
                  not in the catalog yet — so there is no band page to show.
                </p>
                {lyricResponse.matched_song.artist_name && (
                  <button
                    type="button"
                    onClick={() => searchArtistByName(lyricResponse.matched_song!.artist_name!)}
                    className="mt-2 border border-brass-dim/60 px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-brass/80 transition-colors hover:border-brass hover:text-brass"
                  >
                    Search the catalog for {lyricResponse.matched_song.artist_name}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {searchMode === 'lyric' && lyricResponse && !lyricResponse.matched_song && !searching && (
          <p className="mb-6 font-mono text-xs text-bone/40">
            {lyricResponse.message ?? 'No song matched that lyric.'}
          </p>
        )}

        {!browseGenre && (
          <div className="mb-10">
            <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
              OR BROWSE BY GENRE
            </p>
            <div className="flex flex-wrap gap-1.5">
              {topLevel.map((genre) => (
                <button
                  key={genre.id}
                  type="button"
                  onClick={() => handleBrowse(genre)}
                  className="border border-steel px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-bone/60 transition-colors hover:border-brass-dim hover:text-brass"
                >
                  {genre.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {browseGenre && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-[10px] tracking-[0.3em] text-bone/40">
              BROWSING :: {pathTo(browseGenre).map((g) => g.name.toUpperCase()).join(' / ')}
            </p>
            <div className="flex items-center gap-3">
              <Link
                href={`/graph?genre=${browseGenre.id}`}
                className="font-mono text-[10px] uppercase tracking-widest text-brass/70 hover:text-brass"
              >
                [ open in catalog ]
              </Link>
              <button
                type="button"
                onClick={clearBrowse}
                className="font-mono text-[10px] text-bone/40 hover:text-brass"
              >
                [ clear ]
              </button>
            </div>
          </div>
        )}

        {displayResults && displayResults.length === 0 && allResults && allResults.length > 0 && (
          <p className="font-mono text-xs text-bone/40">
            {allResults.length} result{allResults.length === 1 ? '' : 's'} hidden by the LATIN
            SCRIPT ONLY display filter — switch to ALL SCRIPTS above to see them.
          </p>
        )}
        {displayResults &&
          displayResults.length === 0 &&
          (!allResults || allResults.length === 0) &&
          searchMode === 'description' && (
            <p className="font-mono text-xs text-bone/40">
              Nothing matched. Try naming a genre, era, place, or mood the catalog actually has
              data for.
            </p>
          )}

        {displayResults && displayResults.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {displayResults.map((result) => (
              <BandCard
                key={result.band_id}
                result={result}
                queryText={
                  response?.query ??
                  (lyricResponse
                    ? `[lyric] ${lyricResponse.query}`
                    : `browse:${browseGenre?.name ?? ''}`)
                }
                userId={userId}
                onOpenDossier={openDetail}
                songTitle={
                  lyricMatch && lyricMatch.band_id === result.band_id
                    ? (lyricResponse?.matched_song?.title ?? null)
                    : null
                }
                showCatalogLink
              />
            ))}
          </div>
        )}
      </main>

      {detail && (
        <BandDetailPanel
          bandName={detail.name}
          genrePath={detail.genrePath}
          data={detail.data}
          trivia={detailTrivia}
          musicbrainzId={detail.musicbrainzId}
          onClose={() => setDetail(null)}
          onSelectSimilar={openDetailByMbid}
        />
      )}

      <div className="film-grain z-40" />
      <div className="page-vignette z-40" />
    </div>
  );
}

export default function DiscoverPage() {
  return (
    <Suspense fallback={null}>
      <DiscoverSearch />
    </Suspense>
  );
}
