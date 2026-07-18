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
  const revealAll = useSearchParams().get('reveal') === 'all';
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

        let exploredIds = new Set<string>();
        if (user) {
          const { data } = await supabase
            .from('user_explored_genres')
            .select('genre_id')
            .eq('user_id', user.id);
          if (data) exploredIds = new Set(data.map((r) => r.genre_id as string));
        }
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
    if (!userId) return;
    const supabase = createClient();
    supabase
      .from('user_explored_genres')
      .insert({ user_id: userId, genre_id: genreId })
      .then(({ error: insertError }) => {
        if (insertError) console.error('explore insert failed:', insertError.message);
      });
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

  /** Ancestor chain (top-level -> genre), exploring every step. */
  const exploreChain = useCallback(
    (genre: Genre) => {
      const chain: Genre[] = [genre];
      let current = genre;
      while (current.parent_genre_id) {
        const parent = genreById.get(current.parent_genre_id);
        if (!parent) break;
        chain.unshift(parent);
        current = parent;
      }
      chain.forEach((g) => explore(g));
    },
    [genreById, explore],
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
      setSearchOpen(false);
      setSearchQuery('');
      exploreChain(genre);
      const position = positions.get(genre.id);
      if (position) setTeleportTarget(position);
    },
    [exploreChain, positions],
  );

  const teleportToBand = useCallback(
    (band: Band) => {
      const genre = band.genre_id ? genreById.get(band.genre_id) : null;
      if (!genre) return;
      setSearchOpen(false);
      setSearchQuery('');
      exploreChain(genre);
      const genrePos = positions.get(genre.id);
      if (genrePos) {
        setTeleportTarget(bandPosition(band, genrePos));
        pendingDossierRef.current = band;
      }
    },
    [genreById, exploreChain, positions],
  );

  const onTeleportArrive = useCallback(() => {
    setTeleportTarget(null);
    const band = pendingDossierRef.current;
    if (band) {
      pendingDossierRef.current = null;
      openDossier(band);
    }
  }, [openDossier]);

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

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return { genres: [], bands: [] };
    return {
      genres: genres.filter((g) => g.name.toLowerCase().includes(q)).slice(0, 6),
      bands: bands
        .filter((b) => hasConfidentGenre(b) && b.name.toLowerCase().includes(q))
        .slice(0, 8),
    };
  }, [searchQuery, genres, bands]);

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
            {searchResults.genres.map((genre) => (
              <button
                key={genre.id}
                type="button"
                onClick={() => teleportToGenre(genre)}
                className="block w-full px-2 py-1.5 text-left font-mono text-xs text-bone/80 hover:bg-steel/40 hover:text-brass"
              >
                {genre.name}
              </button>
            ))}
            {searchResults.bands.length > 0 && (
              <p className="mb-1 mt-2 px-1 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                BANDS
              </p>
            )}
            {searchResults.bands.map((band) => (
              <button
                key={band.id}
                type="button"
                onClick={() => teleportToBand(band)}
                className="block w-full px-2 py-1.5 text-left font-mono text-xs text-bone/80 hover:bg-steel/40 hover:text-brass"
              >
                {band.name}
                <span className="ml-2 text-bone/35">
                  {band.genre_id ? genreById.get(band.genre_id)?.name : ''}
                </span>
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
