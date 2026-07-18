'use client';

// /explore — the 3D navigable field. Walk (WASD + mouse look) between
// glowing genre markers; approaching an unexplored genre unseals it and
// reveals its subgenres and bands (same fog-of-war state as /graph, stored
// in user_explored_genres). Clicking a band artifact opens the shared
// dossier panel. ⌘K search teleports the camera instead of filtering a list.
//
// ?reveal=all skips fog-of-war locally (no writes) — used for LOD/perf
// testing and previews. The /graph card view remains untouched.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Canvas } from '@react-three/fiber';
import { createClient } from '@/utils/supabase/client';
import {
  API_BASE_URL,
  hasConfidentGenre,
  type Band,
  type Genre,
} from '@/lib/catalog';
import { fetchExploredGenres, persistExploredGenre } from '@/lib/explored';
import { BandDossierPanel, type Dossier } from '@/components/band-dossier';
import { bandPosition, computeGenreLayout, levelOf, type Vec3 } from './layout3d';
import { EYE_HEIGHT, World, type ArtifactData, type MarkerData } from './world';

type DossierState = { band: Band; data: Dossier | 'loading' | 'error' } | null;

export default function ExplorePage() {
  return (
    <Suspense>
      <ExploreField />
    </Suspense>
  );
}

function ExploreField() {
  // ?reveal=all skips fog-of-war locally — LOD/perf testing and previews.
  // ?debug=1 logs [explore-perf] fps/draw-call/memory lines to the console.
  const searchParams = useSearchParams();
  const revealAll = searchParams.get('reveal') === 'all';
  const debugPerf = searchParams.get('debug') === '1';
  const [genres, setGenres] = useState<Genre[]>([]);
  const [bands, setBands] = useState<Band[]>([]);
  const [explored, setExplored] = useState<Set<string>>(new Set());
  const [locked, setLocked] = useState(false);
  const [dossier, setDossier] = useState<DossierState>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [teleportTarget, setTeleportTarget] = useState<Vec3 | null>(null);
  const [lastUnsealed, setLastUnsealed] = useState<string | null>(null);
  const [unlockSignal, setUnlockSignal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const userIdRef = useRef<string | null>(null);
  const pendingDossierRef = useRef<Band | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const unsealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        const genresData: Genre[] = await genresRes.json();
        const bandsData: Band[] = await bandsRes.json();
        const user = userRes.data.user;

        const exploredIds = user ? await fetchExploredGenres(user.id) : new Set<string>();
        if (cancelled) return;
        userIdRef.current = user?.id ?? null;
        setGenres(genresData);
        setBands(bandsData);
        setExplored(exploredIds);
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
  const positions = useMemo(() => computeGenreLayout(genres), [genres]);

  const isExplored = useCallback(
    (genreId: string) => revealAll || explored.has(genreId),
    [revealAll, explored],
  );

  // Fog of war: top-level genres always visible; deeper ones once their
  // parent is explored.
  const markers = useMemo<MarkerData[]>(() => {
    return genres
      .filter((g) => !g.parent_genre_id || isExplored(g.parent_genre_id))
      .flatMap((genre) => {
        const position = positions.get(genre.id);
        if (!position) return [];
        return [
          {
            genre,
            position,
            level: levelOf(genre, genreById),
            explored: isExplored(genre.id),
          },
        ];
      });
  }, [genres, positions, genreById, isExplored]);

  // Band artifacts appear once their genre is explored; low-confidence
  // placements stay hidden (same rule as /graph).
  const artifacts = useMemo<ArtifactData[]>(() => {
    return bands
      .filter((b) => b.genre_id && isExplored(b.genre_id) && hasConfidentGenre(b))
      .flatMap((band) => {
        const genrePos = positions.get(band.genre_id as string);
        return genrePos ? [{ band, position: bandPosition(band, genrePos) }] : [];
      });
  }, [bands, positions, isExplored]);

  const bandById = useMemo(() => new Map(bands.map((b) => [b.id, b])), [bands]);

  const persistExplored = useCallback((genreId: string) => {
    const userId = userIdRef.current;
    if (userId) persistExploredGenre(userId, genreId);
  }, []);

  const explore = useCallback(
    (genre: Genre) => {
      if (revealAll || explored.has(genre.id)) return;
      setExplored((prev) => new Set(prev).add(genre.id));
      persistExplored(genre.id);
      setLastUnsealed(genre.name.toUpperCase());
      if (unsealTimerRef.current) clearTimeout(unsealTimerRef.current);
      unsealTimerRef.current = setTimeout(() => setLastUnsealed(null), 4000);
    },
    [revealAll, explored, persistExplored],
  );

  // Fog-of-war reachability: a genre marker exists in the world only when
  // it's top-level or its parent is explored. Search must respect this —
  // teleporting may not unseal ancestors as a side effect.
  const isReachable = useCallback(
    (genre: Genre) => !genre.parent_genre_id || isExplored(genre.parent_genre_id),
    [isExplored],
  );

  const openDossier = useCallback((band: Band) => {
    setDossier({ band, data: 'loading' });
    fetch(`${API_BASE_URL}/bands/${band.musicbrainz_id}/dossier`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: Dossier) => {
        setDossier((current) => (current?.band.id === band.id ? { band, data } : current));
      })
      .catch(() => {
        setDossier((current) => (current?.band.id === band.id ? { band, data: 'error' } : current));
      });
  }, []);

  const onBandPick = useCallback(
    (bandId: string) => {
      const band = bandById.get(bandId);
      if (!band) return;
      setUnlockSignal((n) => n + 1); // release pointer so the panel is usable
      openDossier(band);
    },
    [bandById, openDossier],
  );

  const teleportToGenre = useCallback(
    (genre: Genre) => {
      if (!isReachable(genre)) return; // locked results are not selectable
      setSearchOpen(false);
      setSearchQuery('');
      const position = positions.get(genre.id);
      if (position) setTeleportTarget(position);
    },
    [isReachable, positions],
  );

  const teleportToBand = useCallback(
    (band: Band) => {
      const genre = band.genre_id ? genreById.get(band.genre_id) : null;
      // Band artifacts exist only once their genre is explored.
      if (!genre || !isExplored(genre.id)) return;
      setSearchOpen(false);
      setSearchQuery('');
      const genrePos = positions.get(genre.id);
      if (genrePos) {
        setTeleportTarget(bandPosition(band, genrePos));
        pendingDossierRef.current = band;
      }
    },
    [genreById, isExplored, positions],
  );

  const onTeleportArrive = useCallback(() => {
    setTeleportTarget(null);
    const band = pendingDossierRef.current;
    if (band) {
      pendingDossierRef.current = null;
      openDossier(band);
    }
  }, [openDossier]);

  // Test hook: start a real teleport flight by genre name without going
  // through the search UI — lets probes isolate flight behavior from
  // search-overlay behavior.
  useEffect(() => {
    const w = window as unknown as { __exploreTest?: { teleport: (name: string) => boolean } };
    w.__exploreTest = {
      teleport: (name: string) => {
        const genre = genres.find((g) => g.name.toLowerCase() === name.toLowerCase());
        if (!genre || !isReachable(genre)) return false;
        const position = positions.get(genre.id);
        if (!position) return false;
        setTeleportTarget(position);
        return true;
      },
    };
    return () => {
      delete w.__exploreTest;
    };
  }, [genres, positions, isReachable]);

  // Cmd+K or "/" opens search; Escape closes search, then dossier.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const inInput = (e.target as HTMLElement)?.tagName === 'INPUT';
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => {
          if (!open) setUnlockSignal((n) => n + 1);
          return !open;
        });
      } else if (e.key === '/' && !inInput) {
        e.preventDefault();
        setUnlockSignal((n) => n + 1);
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setDossier(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(
    () => () => {
      if (unsealTimerRef.current) clearTimeout(unsealTimerRef.current);
    },
    [],
  );

  // Locked results (fog-of-war says they don't exist yet) surface as sealed
  // and unselectable rather than silently missing — the archive admits it
  // holds the record without revealing where it lives.
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return { genres: [], bands: [] };
    return {
      genres: genres
        .filter((g) => g.name.toLowerCase().includes(q))
        .map((genre) => ({ genre, locked: !isReachable(genre) }))
        .sort((a, b) => Number(a.locked) - Number(b.locked))
        .slice(0, 6),
      bands: bands
        .filter((b) => hasConfidentGenre(b) && b.genre_id && b.name.toLowerCase().includes(q))
        .map((band) => ({ band, locked: !isExplored(band.genre_id as string) }))
        .sort((a, b) => Number(a.locked) - Number(b.locked))
        .slice(0, 8),
    };
  }, [searchQuery, genres, bands, isReachable, isExplored]);

  const onLockChange = useCallback((isLocked: boolean) => {
    setLocked(isLocked);
    if (isLocked) {
      setDossier(null);
      setSearchOpen(false);
    }
  }, []);

  const exploredCount = revealAll ? genres.length : explored.size;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-void">
      <Canvas
        dpr={1}
        gl={{ antialias: false, powerPreference: 'high-performance' }}
        camera={{ fov: 75, near: 0.1, far: 500, position: [0, EYE_HEIGHT, 30] }}
      >
        <World
          markers={markers}
          artifacts={artifacts}
          locked={locked}
          teleportTarget={teleportTarget}
          unlockSignal={unlockSignal}
          debugLog={debugPerf}
          onLockChange={onLockChange}
          onExplore={explore}
          onBandPick={onBandPick}
          onTeleportArrive={onTeleportArrive}
        />
      </Canvas>

      {/* 2D HUD on top of the scene */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-6 top-6 font-mono text-[10px] tracking-[0.3em] text-bone/50">
          THE FIELD · {markers.length} SIGNALS VISIBLE · {exploredCount}/{genres.length} UNSEALED
          {revealAll && ' · PREVIEW (REVEAL ALL)'}
        </div>
        <div className="absolute right-6 top-6 font-mono text-[10px] tracking-[0.3em] text-bone/35">
          ⌘K SEARCH
        </div>

        {lastUnsealed && (
          <div className="absolute left-1/2 top-16 -translate-x-1/2 border border-brass/50 bg-void/80 px-4 py-2 font-mono text-[11px] tracking-[0.25em] text-brass">
            UNSEALED :: {lastUnsealed}
          </div>
        )}

        {locked && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none text-bone/70">
            +
          </div>
        )}

        {!locked && !error && !dossier && !searchOpen && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
            <div className="border border-steel bg-void/90 px-8 py-6 text-center font-mono text-xs text-bone/80">
              <p className="mb-3 text-sm tracking-widest text-bone">CLICK TO ENTER THE FIELD</p>
              <p className="text-bone/50">
                WASD — MOVE · MOUSE — LOOK · SHIFT — RUN · WALK INTO A SIGNAL TO UNSEAL IT
              </p>
              <p className="mt-2 text-bone/35">CLICK A CRYSTAL — DOSSIER · ⌘K — SEARCH · ESC — RELEASE</p>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="font-mono text-xs text-ember">{error}</p>
          </div>
        )}
      </div>

      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[18vh]">
          <div className="w-full max-w-lg border border-steel bg-void/95 p-4">
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="teleport to a genre or band..."
              className="mb-3 w-full border border-steel bg-transparent px-3 py-2 font-mono text-sm text-bone outline-none placeholder:text-bone/30"
            />
            {searchResults.genres.length === 0 && searchResults.bands.length === 0 && (
              <p className="px-1 font-mono text-[11px] text-bone/40">
                {searchQuery.trim().length < 2 ? 'type at least 2 characters' : 'no signals match'}
              </p>
            )}
            {searchResults.genres.length > 0 && (
              <p className="mb-1 px-1 font-mono text-[10px] tracking-[0.3em] text-bone/35">GENRES</p>
            )}
            {searchResults.genres.map(({ genre, locked }) => (
              <button
                key={genre.id}
                type="button"
                disabled={locked}
                onClick={() => teleportToGenre(genre)}
                className={
                  locked
                    ? 'block w-full cursor-not-allowed px-2 py-1.5 text-left font-mono text-xs text-bone/25'
                    : 'block w-full px-2 py-1.5 text-left font-mono text-xs text-bone/80 hover:bg-steel/40 hover:text-brass'
                }
              >
                {genre.name}
                {locked && (
                  <span className="ml-2 text-[10px] tracking-[0.25em] text-ember/60">SEALED</span>
                )}
              </button>
            ))}
            {searchResults.bands.length > 0 && (
              <p className="mb-1 mt-2 px-1 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                BANDS
              </p>
            )}
            {searchResults.bands.map(({ band, locked }) => (
              <button
                key={band.id}
                type="button"
                disabled={locked}
                onClick={() => teleportToBand(band)}
                className={
                  locked
                    ? 'block w-full cursor-not-allowed px-2 py-1.5 text-left font-mono text-xs text-bone/25'
                    : 'block w-full px-2 py-1.5 text-left font-mono text-xs text-bone/80 hover:bg-steel/40 hover:text-brass'
                }
              >
                {band.name}
                {/* a sealed band's genre is the discovery — don't reveal it */}
                <span className="ml-2 text-bone/35">
                  {locked ? '' : band.genre_id ? genreById.get(band.genre_id)?.name : ''}
                </span>
                {locked && (
                  <span className="ml-2 text-[10px] tracking-[0.25em] text-ember/60">SEALED</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {dossier && (
        <BandDossierPanel
          bandName={dossier.band.name}
          meta={null}
          data={dossier.data}
          onClose={() => setDossier(null)}
        />
      )}
    </main>
  );
}
