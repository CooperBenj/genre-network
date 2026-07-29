'use client';

// /graph — browse the catalog by genre, as plain cards.
//
// Click a top-level genre to see its subgenres; click down until you reach a
// genre that has bands, which render through the same BandCard component
// /discover uses. Nothing is hidden or gated: every genre that exists is
// always clickable (docs/DECISIONS.md — the earlier progression-gating
// mechanic was removed). What a signed-in user has opened is still recorded
// in user_explored_genres for future personalization, but it never affects
// what is shown.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import { fetchExploredGenres, persistExploredGenre } from '@/lib/explored';
import {
  API_BASE_URL,
  hasConfidentGenre,
  passesScriptFilter,
  type Band,
  type Genre,
  type ScriptFilter,
} from '@/lib/catalog';
import { bandToResult } from '@/lib/discover';
import { BandCard } from '@/components/band-card';
import { BandDetailPanel, type Dossier } from '@/components/band-detail';

type DetailState = {
  name: string;
  musicbrainzId: string;
  genrePath: string[];
  data: Dossier | 'loading' | 'error';
} | null;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function GraphBrowser() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const genreId = searchParams.get('genre');
  const focusBandId = searchParams.get('band');

  const [genres, setGenres] = useState<Genre[]>([]);
  const [bands, setBands] = useState<Band[]>([]);
  // Genres this user has already been recorded as opening. A ref, not state:
  // nothing renders from it, it exists purely to avoid re-inserting the same
  // row on every navigation.
  const exploredRef = useRef<Set<string>>(new Set());
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailState>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState('');
  // Display-only toggle (docs/DECISIONS.md) — never a database filter, and
  // always defaults to showing every script.
  const [scriptFilter, setScriptFilter] = useState<ScriptFilter>('all');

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
        const genresData: Genre[] = await genresRes.json();
        const bandsData: Band[] = await bandsRes.json();
        const user = userRes.data.user;
        const exploredIds = user ? await fetchExploredGenres(user.id) : new Set<string>();
        if (cancelled) return;
        setGenres(genresData);
        setBands(bandsData);
        setUserId(user?.id ?? null);
        setUserEmail(user?.email ?? null);
        exploredRef.current = exploredIds;
        setReady(true);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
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
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return map;
  }, [genres]);

  /** Bands placed directly on each genre, most prominent first. */
  const bandsByGenre = useMemo(() => {
    const map = new Map<string, Band[]>();
    for (const band of bands) {
      if (!band.genre_id || !hasConfidentGenre(band)) continue;
      if (!passesScriptFilter(band.name_script, scriptFilter)) continue;
      const list = map.get(band.genre_id) ?? [];
      list.push(band);
      map.set(band.genre_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1));
    }
    return map;
  }, [bands, scriptFilter]);

  /** Band count for a genre including everything below it in the tree. */
  const totalBandsByGenre = useMemo(() => {
    const totals = new Map<string, number>();
    function walk(id: string): number {
      const cached = totals.get(id);
      if (cached !== undefined) return cached;
      let total = (bandsByGenre.get(id) ?? []).length;
      for (const child of childrenByParent.get(id) ?? []) total += walk(child.id);
      totals.set(id, total);
      return total;
    }
    for (const genre of genres) walk(genre.id);
    return totals;
  }, [genres, bandsByGenre, childrenByParent]);

  /** Ancestor chain from a top-level genre down to (and including) this one. */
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

  const current = genreId ? (genreById.get(genreId) ?? null) : null;
  const path = useMemo(() => (current ? pathTo(current) : []), [current, pathTo]);

  const goToGenre = useCallback(
    (id: string | null) => {
      router.push(id ? `/graph?genre=${id}` : '/graph');
    },
    [router]
  );

  // Record what the signed-in user has opened. Personalization signal only —
  // nothing in this file reads it back to decide what to render.
  useEffect(() => {
    if (!genreId || !userId || exploredRef.current.has(genreId)) return;
    exploredRef.current.add(genreId);
    persistExploredGenre(userId, genreId);
  }, [genreId, userId]);

  const openDetail = useCallback(
    (name: string, musicbrainzId: string, genrePath: string[] = []) => {
      setDetail({ name, musicbrainzId, genrePath, data: 'loading' });
      fetch(`${API_BASE_URL}/bands/${musicbrainzId}/dossier`)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
        .then((data: Dossier) => {
          setDetail((cur) =>
            cur && cur.musicbrainzId === musicbrainzId ? { ...cur, data } : cur
          );
        })
        .catch(() => {
          setDetail((cur) =>
            cur && cur.musicbrainzId === musicbrainzId ? { ...cur, data: 'error' } : cur
          );
        });
    },
    []
  );

  const openDetailByMbid = useCallback(
    (mbid: string) => {
      const band = bands.find((b) => b.musicbrainz_id === mbid);
      const genre = band?.genre_id ? genreById.get(band.genre_id) : null;
      openDetail(band?.name ?? 'Unknown', mbid, genre ? pathTo(genre).map((g) => g.name) : []);
    },
    [bands, genreById, openDetail, pathTo]
  );

  const detailTrivia = useMemo(
    () => bands.find((b) => b.musicbrainz_id === detail?.musicbrainzId)?.trivia,
    [bands, detail]
  );

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }, [router]);

  // Scroll a deep-linked band (arriving from /discover) into view.
  useEffect(() => {
    if (!focusBandId || !ready) return;
    const timer = setTimeout(() => {
      document
        .getElementById(`band-${focusBandId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 250);
    return () => clearTimeout(timer);
  }, [focusBandId, ready, genreId]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return null;
    return {
      genres: genres.filter((g) => g.name.toLowerCase().includes(q)).slice(0, 8),
      bands: bands
        .filter((b) => hasConfidentGenre(b) && b.name.toLowerCase().includes(q))
        .slice(0, 8),
    };
  }, [query, genres, bands]);

  if (error) {
    return (
      <div className="relative flex h-screen w-screen items-center justify-center bg-void px-6 text-center">
        <p className="font-mono text-sm text-ember">
          BACKEND UNREACHABLE :: {error} — is the backend running at {API_BASE_URL}?
        </p>
        <div className="film-grain" />
        <div className="page-vignette" />
      </div>
    );
  }

  const childGenres = current ? (childrenByParent.get(current.id) ?? []) : [];
  const currentBands = current ? (bandsByGenre.get(current.id) ?? []) : [];

  function renderGenreCard(genre: Genre) {
    const subs = childrenByParent.get(genre.id) ?? [];
    const total = totalBandsByGenre.get(genre.id) ?? 0;
    return (
      <button
        key={genre.id}
        type="button"
        onClick={() => goToGenre(genre.id)}
        className="foil flex flex-col justify-between gap-6 border border-steel bg-gradient-to-b from-slab to-void p-4 text-left transition-transform duration-300 hover:-translate-y-1 hover:border-brass-dim"
      >
        <span className="engraved font-display text-xl uppercase leading-tight">{genre.name}</span>
        <span className="font-mono text-[10px] text-bone/40">
          {subs.length > 0 && <>{plural(subs.length, 'subgenre', 'subgenres')} · </>}
          {plural(total, 'band', 'bands')}
        </span>
      </button>
    );
  }

  return (
    <div className="relative min-h-screen w-screen bg-void text-bone">
      <header className="sticky top-0 z-30 flex flex-wrap items-baseline justify-between gap-2 border-b border-steel bg-void/85 px-6 py-3 backdrop-blur-sm">
        <div className="flex items-baseline gap-4">
          <Link href="/graph" className="font-display text-xl tracking-[0.2em] text-bone hover:text-brass">
            GENRE//NET
          </Link>
          <span className="font-mono text-[10px] tracking-[0.3em] text-brass/70">CATALOG</span>
        </div>
        <div className="flex items-baseline gap-5 font-mono text-xs text-bone/60">
          <Link href="/discover" className="text-bone/40 hover:text-brass">
            [ DISCOVER ]
          </Link>
          <button
            type="button"
            onClick={() => setScriptFilter((f) => (f === 'all' ? 'latin_only' : 'all'))}
            className="text-bone/40 hover:text-brass"
            title="Display toggle only — never removes bands from the catalog"
          >
            [ script: {scriptFilter === 'all' ? 'all' : 'latin only'} ]
          </button>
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

      <main className="mx-auto max-w-5xl px-6 pb-24 pt-10">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="filter genres and bands by name…"
          className="mb-8 w-full border border-steel bg-slab px-4 py-2.5 font-mono text-sm text-bone placeholder-bone/25 outline-none focus:border-brass-dim"
        />

        {matches && (
          <div className="mb-10 border border-steel bg-slab/60 p-4">
            {matches.genres.length === 0 && matches.bands.length === 0 && (
              <p className="font-mono text-xs text-bone/40">Nothing matches that name.</p>
            )}
            {matches.genres.length > 0 && (
              <>
                <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">GENRES</p>
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {matches.genres.map((genre) => (
                    <button
                      key={genre.id}
                      type="button"
                      onClick={() => {
                        setQuery('');
                        goToGenre(genre.id);
                      }}
                      className="border border-steel px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-bone/60 hover:border-brass-dim hover:text-brass"
                    >
                      {genre.name}
                    </button>
                  ))}
                </div>
              </>
            )}
            {matches.bands.length > 0 && (
              <>
                <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">BANDS</p>
                <div className="flex flex-wrap gap-1.5">
                  {matches.bands.map((band) => (
                    <button
                      key={band.id}
                      type="button"
                      onClick={() => {
                        setQuery('');
                        router.push(`/graph?genre=${band.genre_id}&band=${band.id}`);
                      }}
                      className="border border-steel px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-bone/60 hover:border-brass-dim hover:text-brass"
                    >
                      {band.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {!current && (
          <>
            <p className="mb-2 font-mono text-xs tracking-[0.35em] text-bone/40">
              {ready ? `${genres.length} GENRES · ${bands.length} BANDS` : 'LOADING CATALOG'}
            </p>
            <h1 className="mb-8 font-display text-3xl uppercase tracking-wide text-bone/90">
              Browse the catalog.
            </h1>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {topLevel.map(renderGenreCard)}
            </div>
          </>
        )}

        {current && (
          <>
            <nav className="mb-3 flex flex-wrap items-center gap-1 font-mono text-xs text-bone/50">
              <button type="button" onClick={() => goToGenre(null)} className="hover:text-brass">
                ALL GENRES
              </button>
              {path.map((genre, i) => (
                <span key={genre.id} className="flex items-center gap-1">
                  <span className="text-bone/25">/</span>
                  <button
                    type="button"
                    onClick={() => goToGenre(genre.id)}
                    className={i === path.length - 1 ? 'text-brass' : 'hover:text-brass'}
                  >
                    {genre.name.toUpperCase()}
                  </button>
                </span>
              ))}
            </nav>

            <h1 className="engraved mb-2 font-display text-4xl uppercase">{current.name}</h1>
            <div className="mb-8 flex flex-wrap items-center gap-3">
              <p className="font-mono text-xs text-bone/40">
                {plural(totalBandsByGenre.get(current.id) ?? 0, 'band', 'bands')}
                {childGenres.length > 0 && ` · ${plural(childGenres.length, 'subgenre', 'subgenres')}`}
              </p>
              <Link
                href={`/discover?genre=${current.id}`}
                className="border border-brass-dim/60 px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-brass/80 transition-colors hover:border-brass hover:text-brass"
              >
                Search within {current.name}
              </Link>
            </div>

            {childGenres.length > 0 && (
              <div className="mb-12">
                <p className="mb-3 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                  SUBGENRES
                </p>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {childGenres.map(renderGenreCard)}
                </div>
              </div>
            )}

            <div>
              <p className="mb-3 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                {currentBands.length > 0
                  ? `BANDS IN ${current.name.toUpperCase()} · ${currentBands.length}`
                  : 'BANDS'}
              </p>
              {currentBands.length === 0 ? (
                <p className="font-mono text-xs text-bone/40">
                  {childGenres.length > 0
                    ? 'No bands are filed directly under this genre — try one of the subgenres above.'
                    : 'No bands are filed under this genre yet.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {currentBands.map((band) => (
                    <BandCard
                      key={band.id}
                      result={bandToResult(
                        band,
                        path.map((g) => g.name)
                      )}
                      queryText={`catalog:${current.name}`}
                      userId={userId}
                      onOpenDossier={(name, mbid) =>
                        openDetail(
                          name,
                          mbid,
                          path.map((g) => g.name)
                        )
                      }
                      highlighted={focusBandId === band.id}
                    />
                  ))}
                </div>
              )}
            </div>
          </>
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

export default function GraphPage() {
  return (
    <Suspense fallback={null}>
      <GraphBrowser />
    </Suspense>
  );
}
