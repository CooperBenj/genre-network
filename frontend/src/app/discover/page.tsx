'use client';

// /discover: natural-language music search. Primary discovery mechanism
// (docs/DECISIONS.md) — a single prominent query input against the real
// query planner at POST /discover, plus a low-ceremony genre browse list
// for users who'd rather not type. Same dark archive visual language as
// /graph (colors/fonts from globals.css, .foil/.archive-grain treatments)
// — no new visual language introduced.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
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
  logDiscoverInteraction,
  fetchCoverUrl,
  fetchRomanizedName,
  type DiscoverResponse,
  type DiscoverResult,
  type LyricSearchResponse,
} from '@/lib/discover';
import { BandDossierPanel, LINK_SERVICES, type Dossier } from '@/components/band-dossier';

const BROWSE_LIMIT = 40;

function formatEra(era: DiscoverResult['era']): string | null {
  if (!era || (era.start === null && era.end === null)) return null;
  return `${era.start ?? '?'}–${era.end ?? 'present'}`;
}

function CoverThumb({ musicbrainzId, name }: { musicbrainzId: string; name: string }) {
  const [url, setUrl] = useState<string | null | 'loading'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchCoverUrl(musicbrainzId).then((result) => {
      if (!cancelled) setUrl(result);
    });
    return () => {
      cancelled = true;
    };
  }, [musicbrainzId]);

  if (url && url !== 'loading') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={`${name} cover art`} className="h-full w-full object-cover" />;
  }
  return (
    <div className="flex h-full w-full items-center justify-center bg-slab">
      <span className="font-display text-2xl text-bone/15">
        {name.slice(0, 1).toUpperCase()}
      </span>
    </div>
  );
}

/** Official MusicBrainz romanization, lazily fetched only for non-Latin-
 * script results — shown alongside the native name, never replacing it. */
function RomanizedName({ musicbrainzId, script }: { musicbrainzId: string; script: DiscoverResult['name_script'] }) {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    if (script === 'latin' || script == null) return;
    let cancelled = false;
    fetchRomanizedName(musicbrainzId).then((result) => {
      if (!cancelled) setName(result);
    });
    return () => {
      cancelled = true;
    };
  }, [musicbrainzId, script]);

  if (!name) return null;
  return <span className="ml-1.5 font-mono text-xs font-normal normal-case text-bone/45">({name})</span>;
}

function ResultCard({
  result,
  queryText,
  userId,
  onOpenDossier,
}: {
  result: DiscoverResult;
  queryText: string;
  userId: string | null;
  onOpenDossier: (name: string, musicbrainzId: string) => void;
}) {
  const era = formatEra(result.era);
  const query = encodeURIComponent(result.name);
  const loggedRef = useRef(false);

  const handleListenClick = useCallback(() => {
    if (userId && !loggedRef.current) {
      loggedRef.current = true;
      logDiscoverInteraction(userId, queryText, result);
    }
  }, [userId, queryText, result]);

  return (
    <div className="foil group flex gap-4 border border-steel bg-gradient-to-b from-slab to-void p-3 transition-transform duration-300 hover:-translate-y-0.5 hover:border-brass-dim">
      <div className="h-20 w-20 shrink-0 overflow-hidden border border-steel/60">
        <CoverThumb musicbrainzId={result.musicbrainz_id} name={result.name} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenDossier(result.name, result.musicbrainz_id)}
            className="truncate text-left font-display text-lg uppercase tracking-wide text-bone/90 hover:text-brass"
          >
            {result.name}
            <RomanizedName musicbrainzId={result.musicbrainz_id} script={result.name_script} />
          </button>
          {result.score > 0 && (
            <span className="shrink-0 font-mono text-[10px] text-bone/30">{result.score}</span>
          )}
        </div>
        {result.genre_path.length > 0 && (
          <p className="truncate font-mono text-[10px] text-bone/40">
            {result.genre_path.join(' / ').toUpperCase()}
          </p>
        )}
        <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[9px] tracking-widest text-bone/50">
          {era && <span className="border border-steel px-1.5 py-0.5">{era}</span>}
          {result.region && <span className="border border-steel px-1.5 py-0.5">{result.region}</span>}
          {result.descriptor_tags.slice(0, 3).map((tag) => (
            <span key={tag} className="border border-brass-dim/50 px-1.5 py-0.5 text-brass/80">
              {tag}
            </span>
          ))}
        </div>
        <p className="mt-1.5 font-mono text-[11px] leading-snug text-bone/55">
          {result.match_explanation}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {LINK_SERVICES.slice(0, 3).map((service) => (
            <a
              key={service.key}
              href={service.search(query)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleListenClick}
              className="border border-steel px-2 py-1 font-mono text-[9px] tracking-widest text-bone/50 transition-colors hover:border-brass/60 hover:text-brass"
            >
              {service.label}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function DiscoverPage() {
  const router = useRouter();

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
  const [browseGenre, setBrowseGenre] = useState<Genre | null>(null);
  const [dossier, setDossier] = useState<{
    name: string;
    musicbrainzId: string;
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
        if (!genresRes.ok || !bandsRes.ok) throw new Error('failed to reach the archive backend');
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
        return {
          band_id: band.id,
          name: band.name,
          musicbrainz_id: band.musicbrainz_id,
          country: band.country,
          genre_id: band.genre_id,
          genre_path: genre ? pathTo(genre).map((g) => g.name) : [],
          era: null,
          region: null,
          name_script: band.name_script ?? null,
          descriptor_tags: [],
          popularity: band.popularity,
          score: 0,
          match_explanation: genre
            ? `Filed under ${pathTo(genre).map((g) => g.name).join(' / ')}.`
            : 'Filed under an unplaced genre.',
        };
      });
  }, [browseGenre, bands, descendantGenreIds, genreById, pathTo]);

  const runSearch = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      setBrowseGenre(null);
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
    [userId]
  );

  const runLyricSearchHandler = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      setBrowseGenre(null);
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
    [userId]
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

  const handleBrowse = useCallback((genre: Genre) => {
    setResponse(null);
    setLyricResponse(null);
    setSearchError(null);
    setQuery('');
    setBrowseGenre((current) => (current?.id === genre.id ? null : genre));
  }, []);

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }, [router]);

  const openDossier = useCallback((name: string, musicbrainzId: string) => {
    setDossier({ name, musicbrainzId, data: 'loading' });
    fetch(`${API_BASE_URL}/bands/${musicbrainzId}/dossier`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
      .then((data: Dossier) => {
        setDossier((current) =>
          current && current.musicbrainzId === musicbrainzId ? { name, musicbrainzId, data } : current
        );
      })
      .catch(() => {
        setDossier((current) =>
          current && current.musicbrainzId === musicbrainzId
            ? { name, musicbrainzId, data: 'error' }
            : current
        );
      });
  }, []);

  const openDossierByMbid = useCallback(
    (mbid: string) => {
      const band = bands.find((b) => b.musicbrainz_id === mbid);
      openDossier(band?.name ?? 'Unknown', mbid);
    },
    [bands, openDossier]
  );

  const dossierTrivia = useMemo(
    () => bands.find((b) => b.musicbrainz_id === dossier?.musicbrainzId)?.trivia,
    [bands, dossier]
  );

  const allResults = useMemo(
    () =>
      browseGenre
        ? browseResults
        : searchMode === 'lyric'
          ? lyricResponse
            ? lyricResponse.catalog_match
              ? [lyricResponse.catalog_match]
              : []
            : null
          : (response?.results ?? null),
    [browseGenre, browseResults, searchMode, lyricResponse, response]
  );
  const displayResults = useMemo(
    () => allResults?.filter((r) => passesScriptFilter(r.name_script, scriptFilter)) ?? null,
    [allResults, scriptFilter]
  );
  const plan = searchMode === 'description' ? (response?.plan ?? null) : null;

  if (catalogError) {
    return (
      <div className="relative flex h-screen w-screen items-center justify-center bg-void px-6 text-center">
        <p className="font-mono text-sm text-ember">
          ARCHIVE UNREACHABLE :: {catalogError} — is the backend running at {API_BASE_URL}?
        </p>
        <div className="archive-grain" />
        <div className="archive-vignette" />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen w-screen bg-void text-bone">
      <header className="sticky top-0 z-30 flex items-baseline justify-between border-b border-steel bg-void/85 px-6 py-3 backdrop-blur-sm">
        <div className="flex items-baseline gap-4">
          <span className="font-display text-xl tracking-[0.2em] text-bone">GENRE//NET</span>
          <span className="font-mono text-[10px] tracking-[0.3em] text-brass/70">DISCOVER</span>
        </div>
        <div className="flex items-baseline gap-5 font-mono text-xs text-bone/60">
          <Link href="/graph" className="text-bone/40 hover:text-brass">
            [ ARCHIVE ]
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
          {ready
            ? `THE ARCHIVE // ${genres.length} SECTORS · ${bands.length} ARTIFACTS`
            : 'OPENING THE ARCHIVE'}
        </p>
        <h1 className="mb-8 font-display text-3xl uppercase tracking-wide text-bone/90">
          Describe what you want to hear.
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

        {searching && (
          <p className="cursor-blink font-mono text-xs text-bone/50">SCANNING THE ARCHIVE</p>
        )}
        {searchError && <p className="font-mono text-xs text-ember">SEARCH FAILED :: {searchError}</p>}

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

        {searchMode === 'lyric' && lyricResponse && !searching && (
          <div className="mb-6 font-mono text-xs">
            {lyricResponse.matched_song && (
              <p className="text-bone/50">
                identified: &ldquo;{lyricResponse.matched_song.title}&rdquo; by{' '}
                {lyricResponse.matched_song.artist_name}
              </p>
            )}
            {lyricResponse.message && <p className="mt-1 text-cold/80">{lyricResponse.message}</p>}
          </div>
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
          <div className="mb-4 flex items-center justify-between">
            <p className="font-mono text-[10px] tracking-[0.3em] text-bone/40">
              BROWSING :: {browseGenre.name.toUpperCase()}
            </p>
            <button
              type="button"
              onClick={() => setBrowseGenre(null)}
              className="font-mono text-[10px] text-bone/40 hover:text-brass"
            >
              [ clear ]
            </button>
          </div>
        )}

        {displayResults && displayResults.length === 0 && allResults && allResults.length > 0 && (
          <p className="font-mono text-xs text-bone/40">
            {allResults.length} result{allResults.length === 1 ? '' : 's'} hidden by the LATIN
            SCRIPT ONLY display filter — switch to ALL SCRIPTS above to see them.
          </p>
        )}
        {displayResults && displayResults.length === 0 && (!allResults || allResults.length === 0) && (
          <p className="font-mono text-xs text-bone/40">
            Nothing matched. Try naming a genre, era, place, or mood the archive actually has data
            for.
          </p>
        )}

        {displayResults && displayResults.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {displayResults.map((result) => (
              <ResultCard
                key={result.band_id}
                result={result}
                queryText={
                  response?.query ??
                  (lyricResponse ? `[lyric] ${lyricResponse.query}` : `browse:${browseGenre?.name ?? ''}`)
                }
                userId={userId}
                onOpenDossier={openDossier}
              />
            ))}
          </div>
        )}
      </main>

      {dossier && (
        <BandDossierPanel
          bandName={dossier.name}
          meta={null}
          data={dossier.data}
          trivia={dossierTrivia}
          musicbrainzId={dossier.musicbrainzId}
          onClose={() => setDossier(null)}
          onSelectSimilar={openDossierByMbid}
        />
      )}

      <div className="archive-grain z-40" />
      <div className="archive-vignette z-40" />
    </div>
  );
}
