'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

const API_BASE_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const METERS_PER_ARTIFACT = 12;
const SHAFT_BASE_DEPTH = 40;
const METERS_PER_LEVEL = 450;

type Genre = {
  id: string;
  name: string;
  parent_genre_id: string | null;
};

type Band = {
  id: string;
  name: string;
  country: string | null;
  musicbrainz_id: string;
  genre_id: string | null;
  popularity: number | null;
};

type Tier = 'SURFACE CUT' | 'DEEP CUT' | 'BURIED' | 'LOST';

type BandMeta = {
  rank: number;
  ofTotal: number;
  tier: Tier;
  depth: number;
  serial: string;
};

type Dossier = {
  name: string;
  type: string | null;
  begin: string | null;
  end: string | null;
  ended: boolean;
  area: string | null;
  begin_area: string | null;
  release_groups: { title: string; year: string | null; type: string | null }[];
  links: Record<string, string>;
};

type View = { kind: 'surface' } | { kind: 'shaft'; path: Genre[] };
type ShaftRow = { kind: 'band'; band: Band } | { kind: 'portal'; genre: Genre };
type LedgerEntry = { id: number; text: string };
type DossierState = { band: Band; data: Dossier | 'loading' | 'error' } | null;

const TIER_STYLE: Record<Tier, string> = {
  'SURFACE CUT': 'text-bone/80 border-bone/30',
  'DEEP CUT': 'text-brass border-brass/50',
  BURIED: 'text-ember border-ember/50',
  LOST: 'text-cold border-cold/50',
};

const LINK_SERVICES: { key: string; label: string; search: (q: string) => string }[] = [
  { key: 'spotify', label: 'SPOTIFY', search: (q) => `https://open.spotify.com/search/${q}` },
  { key: 'apple_music', label: 'APPLE', search: (q) => `https://music.apple.com/us/search?term=${q}` },
  { key: 'youtube', label: 'YOUTUBE', search: (q) => `https://www.youtube.com/results?search_query=${q}` },
  { key: 'bandcamp', label: 'BANDCAMP', search: (q) => `https://bandcamp.com/search?q=${q}` },
  { key: 'soundcloud', label: 'SOUNDCLOUD', search: (q) => `https://soundcloud.com/search?q=${q}` },
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function serialFor(mbid: string): string {
  const n = (Math.abs(hashString(mbid)) % 9000) + 1000;
  return `GN-${n}`;
}

function levelOf(genre: Genre, byId: Map<string, Genre>): number {
  let level = 1;
  let current = genre;
  while (current.parent_genre_id) {
    const parent = byId.get(current.parent_genre_id);
    if (!parent || level >= 3) break;
    current = parent;
    level += 1;
  }
  return level;
}

function tierFor(rank: number, ofTotal: number, popularity: number | null): Tier {
  if (popularity === null) return 'LOST';
  const r = rank / ofTotal;
  if (r < 0.25) return 'SURFACE CUT';
  if (r < 0.5) return 'DEEP CUT';
  if (r < 0.75) return 'BURIED';
  return 'LOST';
}

/** Interleave subgenre portals evenly between a genre's band rows. */
function buildShaftRows(bands: Band[], children: Genre[]): ShaftRow[] {
  const rows: ShaftRow[] = bands.map((band) => ({ kind: 'band', band }));
  children.forEach((child, i) => {
    const at = Math.min(rows.length, Math.floor(((i + 1) * bands.length) / (children.length + 1)) + i);
    rows.splice(at, 0, { kind: 'portal', genre: child });
  });
  return rows;
}

function redact(name: string): string {
  return '▮'.repeat(Math.max(3, Math.min(name.length, 14)));
}

export default function GraphPage() {
  const router = useRouter();

  const [genres, setGenres] = useState<Genre[]>([]);
  const [bands, setBands] = useState<Band[]>([]);
  const [explored, setExplored] = useState<Set<string>>(new Set());
  const [recovered, setRecovered] = useState<Set<string>>(new Set());
  const [justRecovered, setJustRecovered] = useState<Set<string>>(new Set());
  const [view, setView] = useState<View>({ kind: 'surface' });
  const [ascending, setAscending] = useState(false);
  const [dossier, setDossier] = useState<DossierState>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [booting, setBooting] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlighted, setHighlighted] = useState<string | null>(null);

  const userIdRef = useRef<string | null>(null);
  const ledgerIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gaugeNeedleRef = useRef<HTMLDivElement | null>(null);
  const gaugeLabelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const genreById = useMemo(() => new Map(genres.map((g) => [g.id, g])), [genres]);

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

  /** Bands of each genre, most prominent first — the strata order. */
  const bandsByGenre = useMemo(() => {
    const map = new Map<string, Band[]>();
    for (const band of bands) {
      if (!band.genre_id) continue;
      const list = map.get(band.genre_id) ?? [];
      list.push(band);
      map.set(band.genre_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1));
    }
    return map;
  }, [bands]);

  const bandMetaById = useMemo(() => {
    const map = new Map<string, BandMeta>();
    for (const [genreId, list] of bandsByGenre) {
      const genre = genreById.get(genreId);
      const level = genre ? levelOf(genre, genreById) : 1;
      const base = SHAFT_BASE_DEPTH + (level - 1) * METERS_PER_LEVEL;
      list.forEach((band, rank) => {
        map.set(band.id, {
          rank,
          ofTotal: list.length,
          tier: tierFor(rank, list.length, band.popularity),
          depth: base + (rank + 1) * METERS_PER_ARTIFACT,
          serial: serialFor(band.musicbrainz_id),
        });
      });
    }
    return map;
  }, [bandsByGenre, genreById]);

  /** Recovered-count per genre, including everything below it in the tree. */
  const genreStats = useMemo(() => {
    const stats = new Map<string, { total: number; recovered: number }>();
    function walk(genreId: string): { total: number; recovered: number } {
      const cached = stats.get(genreId);
      if (cached) return cached;
      const own = bandsByGenre.get(genreId) ?? [];
      let total = own.length;
      let rec = own.filter((b) => recovered.has(b.id)).length;
      for (const child of childrenByParent.get(genreId) ?? []) {
        const sub = walk(child.id);
        total += sub.total;
        rec += sub.recovered;
      }
      const result = { total, recovered: rec };
      stats.set(genreId, result);
      return result;
    }
    for (const genre of genres) walk(genre.id);
    return stats;
  }, [genres, bandsByGenre, childrenByParent, recovered]);

  const depthRecord = useMemo(() => {
    let record = 0;
    for (const id of recovered) {
      const meta = bandMetaById.get(id);
      if (meta && meta.depth > record) record = meta.depth;
    }
    return record;
  }, [recovered, bandMetaById]);

  const pushLedger = useCallback((text: string) => {
    const id = ++ledgerIdRef.current;
    setLedger((entries) => [...entries.slice(-3), { id, text }]);
    setTimeout(() => {
      setLedger((entries) => entries.filter((e) => e.id !== id));
    }, 5000);
  }, []);

  // Initial load.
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
        if (!genresRes.ok || !bandsRes.ok) {
          throw new Error('failed to reach the archive backend');
        }
        const genresData: Genre[] = await genresRes.json();
        const bandsData: Band[] = await bandsRes.json();
        const user = userRes.data.user;

        let exploredIds = new Set<string>();
        let recoveredIds = new Set<string>();
        if (user) {
          const [exploredRes, recoveredRes] = await Promise.all([
            supabase.from('user_explored_genres').select('genre_id').eq('user_id', user.id),
            supabase.from('user_recovered_bands').select('band_id').eq('user_id', user.id),
          ]);
          if (exploredRes.data) {
            exploredIds = new Set(exploredRes.data.map((r) => r.genre_id as string));
          }
          if (recoveredRes.error) {
            console.warn('user_recovered_bands unavailable:', recoveredRes.error.message);
          } else if (recoveredRes.data) {
            recoveredIds = new Set(recoveredRes.data.map((r) => r.band_id as string));
          }
        }

        if (cancelled) return;
        userIdRef.current = user?.id ?? null;
        setUserEmail(user?.email ?? null);
        setGenres(genresData);
        setBands(bandsData);
        setExplored(exploredIds);
        setRecovered(recoveredIds);
        setReady(true);
        setTimeout(() => setBooting(false), 1100);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const enterGenre = useCallback(
    (genre: Genre, fromPath: Genre[]) => {
      setDossier(null);
      setAscending(false);
      setView({ kind: 'shaft', path: [...fromPath, genre] });
      if (!explored.has(genre.id)) {
        setExplored((prev) => new Set(prev).add(genre.id));
        pushLedger(`UNSEALED :: ${genre.name.toUpperCase()}`);
        const userId = userIdRef.current;
        if (userId) {
          const supabase = createClient();
          supabase
            .from('user_explored_genres')
            .insert({ user_id: userId, genre_id: genre.id })
            .then(({ error: insertError }) => {
              if (insertError) console.error('explore insert failed:', insertError.message);
            });
        }
      }
    },
    [explored, pushLedger]
  );

  const ascendTo = useCallback((path: Genre[]) => {
    setDossier(null);
    setAscending(true);
    setView(path.length === 0 ? { kind: 'surface' } : { kind: 'shaft', path });
  }, []);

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

  const jumpToGenre = useCallback(
    (genre: Genre) => {
      setSearchOpen(false);
      setSearchQuery('');
      enterGenre(genre, pathTo(genre).slice(0, -1));
    },
    [enterGenre, pathTo]
  );

  const jumpToBand = useCallback(
    (band: Band) => {
      const genre = band.genre_id ? genreById.get(band.genre_id) : null;
      if (!genre) return;
      setSearchOpen(false);
      setSearchQuery('');
      enterGenre(genre, pathTo(genre).slice(0, -1));
      setHighlighted(band.id);
      setTimeout(() => {
        document
          .getElementById(`artifact-${band.id}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 650);
      setTimeout(() => setHighlighted(null), 3200);
    },
    [enterGenre, genreById, pathTo]
  );

  // Cmd+K or "/" opens search; Escape closes search, then dossier.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const inInput = (e.target as HTMLElement)?.tagName === 'INPUT';
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => !open);
      } else if (e.key === '/' && !inInput) {
        e.preventDefault();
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

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return { genres: [], bands: [] };
    return {
      genres: genres.filter((g) => g.name.toLowerCase().includes(q)).slice(0, 6),
      bands: bands.filter((b) => b.name.toLowerCase().includes(q)).slice(0, 8),
    };
  }, [searchQuery, genres, bands]);

  const recoverBand = useCallback(
    (band: Band) => {
      const meta = bandMetaById.get(band.id);
      setRecovered((prev) => new Set(prev).add(band.id));
      setJustRecovered((prev) => new Set(prev).add(band.id));
      setTimeout(() => {
        setJustRecovered((prev) => {
          const next = new Set(prev);
          next.delete(band.id);
          return next;
        });
      }, 1200);
      pushLedger(
        `RECOVERED :: ${band.name.toUpperCase()} — ${meta?.tier ?? 'UNKNOWN'}, -${meta?.depth ?? '?'}m`
      );
      const userId = userIdRef.current;
      if (userId) {
        const supabase = createClient();
        supabase
          .from('user_recovered_bands')
          .insert({ user_id: userId, band_id: band.id })
          .then(({ error: insertError }) => {
            if (insertError) console.error('recover insert failed:', insertError.message);
          });
      }
    },
    [bandMetaById, pushLedger]
  );

  const openDossier = useCallback((band: Band) => {
    setDossier({ band, data: 'loading' });
    fetch(`${API_BASE_URL}/bands/${band.musicbrainz_id}/dossier`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
      .then((data: Dossier) => {
        setDossier((current) =>
          current && current.band.id === band.id ? { band, data } : current
        );
      })
      .catch(() => {
        setDossier((current) =>
          current && current.band.id === band.id ? { band, data: 'error' } : current
        );
      });
  }, []);

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/login');
  }, [router]);

  // Depth gauge follows shaft scroll without re-rendering React.
  const handleShaftScroll = useCallback(() => {
    const el = scrollRef.current;
    const needle = gaugeNeedleRef.current;
    const label = gaugeLabelRef.current;
    if (!el || !needle || !label || view.kind !== 'shaft') return;
    const genre = view.path[view.path.length - 1];
    const list = bandsByGenre.get(genre.id) ?? [];
    const level = view.path.length;
    const base = SHAFT_BASE_DEPTH + (level - 1) * METERS_PER_LEVEL;
    const maxDepth = base + (list.length + 1) * METERS_PER_ARTIFACT;
    const progress = el.scrollHeight > el.clientHeight
      ? el.scrollTop / (el.scrollHeight - el.clientHeight)
      : 0;
    const depth = Math.round(base + progress * (maxDepth - base));
    needle.style.top = `${8 + progress * 84}%`;
    label.textContent = `-${depth}m`;
  }, [view, bandsByGenre]);

  useEffect(() => {
    handleShaftScroll();
  }, [handleShaftScroll]);

  // ---- render helpers ----

  const topLevel = useMemo(
    () => genres.filter((g) => g.parent_genre_id === null),
    [genres]
  );

  const totalRecoverable = bands.length;

  function renderHud() {
    return (
      <header className="pointer-events-none fixed left-0 right-0 top-0 z-30 flex items-baseline justify-between border-b border-steel bg-void/85 px-6 py-3 backdrop-blur-sm">
        <div className="flex items-baseline gap-4">
          <button
            type="button"
            onClick={() => ascendTo([])}
            className="pointer-events-auto font-display text-xl tracking-[0.2em] text-bone hover:text-brass"
          >
            GENRE//NET
          </button>
          {view.kind === 'shaft' && (
            <nav className="pointer-events-auto font-mono text-xs text-bone/50">
              <button type="button" onClick={() => ascendTo([])} className="hover:text-brass">
                SURFACE
              </button>
              {view.path.map((genre, i) => (
                <span key={genre.id}>
                  {' / '}
                  <button
                    type="button"
                    onClick={() => ascendTo(view.path.slice(0, i + 1))}
                    className={i === view.path.length - 1 ? 'text-brass' : 'hover:text-brass'}
                  >
                    {genre.name.toUpperCase()}
                  </button>
                </span>
              ))}
            </nav>
          )}
        </div>
        <div className="flex items-baseline gap-5 font-mono text-xs text-bone/60">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="pointer-events-auto text-bone/40 hover:text-brass"
          >
            [ search ⌘K ]
          </button>
          <span>
            RECOVERED <span className="text-brass">{recovered.size}</span>/{totalRecoverable}
          </span>
          <span>
            DEPTH RECORD <span className="text-brass">-{depthRecord}m</span>
          </span>
          {userEmail && (
            <>
              <span className="hidden text-bone/35 md:inline">{userEmail}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="pointer-events-auto text-bone/40 hover:text-brass"
              >
                [ sign out ]
              </button>
            </>
          )}
        </div>
      </header>
    );
  }

  function renderSurface() {
    return (
      <div key="surface" className={`${ascending ? 'view-ascend' : 'view-descend'} mx-auto max-w-6xl px-6 pb-24 pt-28`}>
        <p className="mb-2 font-mono text-xs tracking-[0.35em] text-bone/40">
          THE ARCHIVE // {genres.length} SECTORS · {totalRecoverable} ARTIFACTS
        </p>
        <h1 className="mb-10 font-display text-4xl tracking-wide text-bone/90">
          EVERYTHING YOU&apos;VE EVER FOUND, AND EVERYTHING YOU HAVEN&apos;T.
        </h1>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {topLevel.map((genre) => {
            const stats = genreStats.get(genre.id) ?? { total: 0, recovered: 0 };
            const unsealed = explored.has(genre.id);
            const pct = stats.total > 0 ? (stats.recovered / stats.total) * 100 : 0;
            return (
              <button
                key={genre.id}
                type="button"
                onClick={() => enterGenre(genre, [])}
                className="foil group relative flex aspect-[3/4] flex-col justify-between border border-steel bg-gradient-to-b from-slab to-void p-4 text-left transition-transform duration-300 hover:-translate-y-1 hover:border-brass-dim"
              >
                <span className="font-mono text-[10px] tracking-widest text-bone/30">
                  {unsealed ? 'UNSEALED' : 'SEALED'}
                </span>
                <span className="engraved font-display text-2xl uppercase leading-tight">
                  {genre.name}
                </span>
                <span className="block">
                  <span className="mb-1 block font-mono text-[10px] text-bone/40">
                    {stats.recovered}/{stats.total} RECOVERED
                  </span>
                  <span className="block h-px w-full bg-steel">
                    <span
                      className="block h-px bg-brass transition-all duration-700"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  function renderArtifact(band: Band) {
    const meta = bandMetaById.get(band.id);
    const isRecovered = recovered.has(band.id);
    const excavating = justRecovered.has(band.id);
    const tier = meta?.tier ?? 'LOST';

    return (
      <div id={`artifact-${band.id}`} className="flex items-center gap-4">
        <span className="w-16 shrink-0 text-right font-mono text-[10px] text-bone/30">
          -{meta?.depth}m
        </span>
        <button
          type="button"
          onClick={() => (isRecovered ? openDossier(band) : recoverBand(band))}
          className={`foil relative w-full max-w-md border p-4 text-left transition-colors ${
            excavating ? 'excavating' : ''
          } ${highlighted === band.id ? 'ring-1 ring-brass shadow-[0_0_24px_rgba(201,162,39,0.35)]' : ''} ${
            isRecovered
              ? 'border-steel bg-gradient-to-b from-slab to-void hover:border-brass-dim'
              : 'border-steel/60 bg-void hover:border-bone/25'
          }`}
        >
          {!isRecovered && !excavating && (
            <div className="rubble-cover pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,#0b0908_0px,#0b0908_6px,#100d0a_6px,#100d0a_12px)] opacity-60" />
          )}
          <div className="relative">
            <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
              <span className="text-bone/35">{meta?.serial}</span>
              <span className={`border px-1.5 py-0.5 tracking-widest ${TIER_STYLE[tier]}`}>
                {tier}
              </span>
            </div>
            {isRecovered ? (
              <>
                <div className="font-display text-lg uppercase tracking-wide text-bone/90">
                  {band.name}
                </div>
                <div className="mt-1 font-mono text-[10px] text-bone/40">
                  {band.country ?? 'ORIGIN UNKNOWN'} · №{(meta?.rank ?? 0) + 1} OF {meta?.ofTotal}
                </div>
              </>
            ) : (
              <>
                <div className="select-none font-display text-lg tracking-wide text-bone/25">
                  {redact(band.name)}
                </div>
                <div className="mt-1 font-mono text-[10px] text-bone/25">
                  UNRECOVERED SPECIMEN — DIG TO EXTRACT
                </div>
              </>
            )}
          </div>
        </button>
      </div>
    );
  }

  function renderShaft(path: Genre[]) {
    const genre = path[path.length - 1];
    const list = bandsByGenre.get(genre.id) ?? [];
    const children = childrenByParent.get(genre.id) ?? [];
    const rows = buildShaftRows(list, children);
    const stats = genreStats.get(genre.id) ?? { total: 0, recovered: 0 };

    return (
      <div key={path.map((g) => g.id).join('/')} className={ascending ? 'view-ascend' : 'view-descend'}>
        <div className="mx-auto max-w-3xl px-6 pb-40 pt-28">
          <p className="mb-1 font-mono text-xs tracking-[0.35em] text-bone/40">
            STRATUM {path.length} · {stats.recovered}/{stats.total} RECOVERED IN SECTOR
          </p>
          <h2 className="engraved mb-2 font-display text-5xl uppercase">{genre.name}</h2>
          <p className="mb-12 font-mono text-xs text-bone/40">
            {list.length} artifacts embedded below · {children.length} deeper galleries · most
            prominent near the surface — the deeper you dig, the rarer it gets.
          </p>

          <div className="relative flex flex-col gap-4 border-l border-steel pl-6">
            {rows.map((row) =>
              row.kind === 'band' ? (
                <div key={row.band.id}>{renderArtifact(row.band)}</div>
              ) : (
                <button
                  key={`portal-${row.genre.id}`}
                  type="button"
                  onClick={() => enterGenre(row.genre, path)}
                  className="group my-3 flex w-full max-w-md items-center gap-3 border border-brass-dim/60 bg-gradient-to-r from-slab to-void px-4 py-3 text-left transition-colors hover:border-brass"
                >
                  <span className="font-mono text-lg text-brass transition-transform duration-300 group-hover:translate-y-0.5">
                    ↓
                  </span>
                  <span>
                    <span className="block font-display text-sm uppercase tracking-widest text-brass">
                      GALLERY :: {row.genre.name}
                    </span>
                    <span className="font-mono text-[10px] text-bone/40">
                      {(genreStats.get(row.genre.id) ?? { total: 0 }).total} artifacts ·{' '}
                      {(childrenByParent.get(row.genre.id) ?? []).length} sub-galleries ·{' '}
                      {explored.has(row.genre.id) ? 'unsealed' : 'sealed'}
                    </span>
                  </span>
                </button>
              )
            )}
            <div className="mt-8 font-mono text-xs tracking-[0.3em] text-bone/25">
              {children.length > 0
                ? '⟶ BEDROCK. DEEPER CUTS LIE THROUGH THE GALLERIES ABOVE.'
                : '⟶ BEDROCK REACHED. THIS VEIN IS FULLY MAPPED.'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderDossier() {
    if (!dossier) return null;
    const { band, data } = dossier;
    const meta = bandMetaById.get(band.id);
    const query = encodeURIComponent(band.name);
    const links = typeof data === 'object' ? data.links : {};

    return (
      <aside className="drawer-in fixed bottom-0 right-0 top-0 z-40 w-full max-w-md overflow-y-auto border-l border-steel bg-void/97 p-6 backdrop-blur">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 font-mono text-[10px]">
              <span className="text-bone/35">{meta?.serial}</span>
              <span className={`border px-1.5 py-0.5 tracking-widest ${TIER_STYLE[meta?.tier ?? 'LOST']}`}>
                {meta?.tier}
              </span>
            </div>
            <h3 className="font-display text-3xl uppercase tracking-wide text-bone">{band.name}</h3>
          </div>
          <button
            type="button"
            onClick={() => setDossier(null)}
            className="font-mono text-bone/40 hover:text-brass"
            aria-label="Close dossier"
          >
            [x]
          </button>
        </div>

        {data === 'loading' && (
          <p className="cursor-blink font-mono text-xs text-bone/50">PULLING FILE FROM ARCHIVE</p>
        )}
        {data === 'error' && (
          <p className="font-mono text-xs text-ember">
            FILE CORRUPTED — the archive could not retrieve this dossier right now.
          </p>
        )}

        {typeof data === 'object' && (
          <>
            <dl className="mb-6 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-steel py-4 font-mono text-xs">
              <div>
                <dt className="text-bone/35">STATUS</dt>
                <dd className="text-bone/80">
                  {data.ended ? `DISSOLVED ${data.end ?? ''}` : 'ACTIVE'}
                </dd>
              </div>
              <div>
                <dt className="text-bone/35">FORMED</dt>
                <dd className="text-bone/80">{data.begin ?? 'UNKNOWN'}</dd>
              </div>
              <div>
                <dt className="text-bone/35">ORIGIN</dt>
                <dd className="text-bone/80">
                  {[data.begin_area, data.area].filter(Boolean).join(', ') || 'UNKNOWN'}
                </dd>
              </div>
              <div>
                <dt className="text-bone/35">EXTRACTED AT</dt>
                <dd className="text-brass">-{meta?.depth}m</dd>
              </div>
            </dl>

            <div className="mb-6">
              <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">LISTEN</p>
              <div className="flex flex-wrap gap-2">
                {LINK_SERVICES.map((service) => (
                  <a
                    key={service.key}
                    href={links[service.key] ?? service.search(query)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`border px-2.5 py-1.5 font-mono text-[10px] tracking-widest transition-colors ${
                      links[service.key]
                        ? 'border-brass/60 text-brass hover:bg-brass hover:text-void'
                        : 'border-steel text-bone/50 hover:border-bone/40 hover:text-bone'
                    }`}
                  >
                    {service.label}
                    {!links[service.key] && ' ↗'}
                  </a>
                ))}
                {links.homepage && (
                  <a
                    href={links.homepage}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="border border-cold/50 px-2.5 py-1.5 font-mono text-[10px] tracking-widest text-cold hover:bg-cold hover:text-void"
                  >
                    SITE
                  </a>
                )}
              </div>
            </div>

            <div>
              <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                DISCOGRAPHY · {data.release_groups.length} RECORDS
              </p>
              {data.release_groups.length === 0 ? (
                <p className="font-mono text-xs text-bone/40">no records catalogued.</p>
              ) : (
                <ul className="space-y-1.5 font-mono text-xs">
                  {data.release_groups.map((rg, i) => (
                    <li key={`${rg.title}-${i}`} className="flex gap-3">
                      <span className="w-10 shrink-0 text-brass/80">{rg.year ?? '————'}</span>
                      <span className="text-bone/80">{rg.title}</span>
                      {rg.type && rg.type !== 'Album' && (
                        <span className="text-bone/30">({rg.type})</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </aside>
    );
  }

  function renderSearch() {
    if (!searchOpen) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-start justify-center bg-void/80 pt-32 backdrop-blur-sm"
        onClick={() => setSearchOpen(false)}
      >
        <div
          className="w-full max-w-lg border border-steel bg-slab"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="search the archive — artist or sector…"
            className="w-full border-b border-steel bg-transparent px-4 py-3 font-mono text-sm text-bone placeholder-bone/25 outline-none"
          />
          <div className="max-h-96 overflow-y-auto p-2">
            {searchResults.genres.length === 0 && searchResults.bands.length === 0 && (
              <p className="px-2 py-3 font-mono text-xs text-bone/30">
                {searchQuery.trim().length < 2
                  ? 'type at least two characters.'
                  : 'nothing in the archive matches.'}
              </p>
            )}
            {searchResults.genres.length > 0 && (
              <p className="px-2 pb-1 pt-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                SECTORS
              </p>
            )}
            {searchResults.genres.map((genre) => (
              <button
                key={genre.id}
                type="button"
                onClick={() => jumpToGenre(genre)}
                className="flex w-full items-baseline justify-between px-2 py-1.5 text-left hover:bg-void"
              >
                <span className="font-display text-sm uppercase tracking-wider text-bone/90">
                  {genre.name}
                </span>
                <span className="font-mono text-[10px] text-bone/35">
                  {pathTo(genre)
                    .slice(0, -1)
                    .map((g) => g.name.toUpperCase())
                    .join(' / ') || 'SURFACE'}
                </span>
              </button>
            ))}
            {searchResults.bands.length > 0 && (
              <p className="px-2 pb-1 pt-3 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                ARTIFACTS
              </p>
            )}
            {searchResults.bands.map((band) => {
              const meta = bandMetaById.get(band.id);
              const genre = band.genre_id ? genreById.get(band.genre_id) : null;
              return (
                <button
                  key={band.id}
                  type="button"
                  onClick={() => jumpToBand(band)}
                  className="flex w-full items-baseline justify-between px-2 py-1.5 text-left hover:bg-void"
                >
                  <span className="font-display text-sm uppercase tracking-wider text-bone/90">
                    {band.name}
                    {!recovered.has(band.id) && (
                      <span className="ml-2 font-mono text-[9px] text-bone/30">UNRECOVERED</span>
                    )}
                  </span>
                  <span className="font-mono text-[10px] text-bone/35">
                    {genre?.name.toUpperCase()} · -{meta?.depth}m
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ---- top-level render ----

  if (error) {
    return (
      <div className="relative flex h-screen w-screen items-center justify-center bg-void px-6 text-center">
        <p className="font-mono text-sm text-ember">
          ARCHIVE UNREACHABLE :: {error} — is the backend running at {API_BASE_URL}?
        </p>
        <div className="archive-grain" />
        <div className="archive-vignette" />
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-void text-bone">
      {renderHud()}

      {/* Depth gauge, shaft views only */}
      {view.kind === 'shaft' && (
        <div className="pointer-events-none fixed bottom-8 left-4 top-24 z-20 hidden w-10 md:block">
          <div className="absolute bottom-0 left-1/2 top-0 w-px bg-steel" />
          <div
            ref={gaugeNeedleRef}
            className="absolute left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border border-brass bg-void"
            style={{ top: '8%' }}
          />
          <div
            ref={gaugeLabelRef}
            className="absolute bottom-[-4px] left-1/2 -translate-x-1/2 font-mono text-[10px] text-brass"
          >
            -0m
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleShaftScroll}
        className="h-full overflow-y-auto"
      >
        {ready && (view.kind === 'surface' ? renderSurface() : renderShaft(view.path))}
      </div>

      {/* Ledger feed */}
      <div className="pointer-events-none fixed bottom-4 left-4 z-30 flex flex-col gap-1 font-mono text-[11px] text-brass/90 md:left-16">
        {ledger.map((entry) => (
          <div key={entry.id}>{entry.text}</div>
        ))}
      </div>

      {renderDossier()}
      {renderSearch()}

      {/* Boot: brief, heavy, no theatrics */}
      {booting && (
        <div
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-void transition-opacity duration-500 ${
            ready ? 'opacity-100' : 'opacity-100'
          }`}
        >
          <div className="font-display text-3xl tracking-[0.3em] text-bone">GENRE//NET</div>
          <div className="mt-3 font-mono text-xs tracking-[0.3em] text-bone/40">
            {ready
              ? `INDEXING ARCHIVE :: ${genres.length} SECTORS · ${bands.length} ARTIFACTS`
              : 'OPENING THE ARCHIVE'}
          </div>
        </div>
      )}

      <div className="archive-grain z-40" />
      <div className="archive-vignette z-40" />
    </div>
  );
}
