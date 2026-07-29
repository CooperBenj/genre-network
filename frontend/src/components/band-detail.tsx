'use client';

// Band detail panel, shared by /graph and /discover: identity, lifespan,
// lineup, sourced trivia, streaming links, the by-type discography, and
// related artists computed from our own catalog data. Backed by
// GET /bands/{mbid}/dossier (the endpoint name is unchanged — "dossier" is
// just a neutral word for a detail record here).

import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/catalog';

/** Freeze the page behind an open overlay and put the reader back exactly
 * where they were when it closes.
 *
 * Without this the drawer costs the user their place three separate ways,
 * all measured: the page jumps on open (scrollY 1400 -> 238), the page
 * scrolls behind the drawer if you use the wheel over it (328 -> 1228), and
 * closing therefore lands you somewhere you never were. Pinning `body` with
 * `position: fixed` at a negative offset is what actually holds the
 * viewport still — `overflow: hidden` alone does not prevent the jump. */
function useFrozenBackground(): void {
  const scrollYRef = useRef(0);

  useEffect(() => {
    scrollYRef.current = window.scrollY;
    const { body } = document;
    const previous = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
    };
    body.style.position = 'fixed';
    body.style.top = `-${scrollYRef.current}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';

    return () => {
      body.style.position = previous.position;
      body.style.top = previous.top;
      body.style.left = previous.left;
      body.style.right = previous.right;
      body.style.width = previous.width;
      // `auto` so restoring the position isn't animated by any global
      // scroll-behavior, which would read as a second unwanted jump.
      window.scrollTo({ top: scrollYRef.current, behavior: 'auto' });
    };
  }, []);
}

export type ReleaseCategory = 'album' | 'ep' | 'single' | 'live' | 'compilation' | 'other';

export type LineupMember = {
  name: string;
  musicbrainz_id: string | null;
  roles: string[];
  begin: string | null;
  end: string | null;
  current: boolean;
};

export type Trivia = {
  wikidata_qid?: string;
  founded_year?: number;
  founded_place?: string;
  awards?: string[];
} | null;

export type SimilarArtist = {
  band_id: string;
  name: string;
  musicbrainz_id: string;
  genre_path: string[];
  score: number;
  match_explanation: string;
};

export type Dossier = {
  name: string;
  type: string | null;
  begin: string | null;
  end: string | null;
  ended: boolean;
  area: string | null;
  begin_area: string | null;
  lineup: LineupMember[];
  release_groups: {
    title: string;
    year: string | null;
    type: string | null;
    category: ReleaseCategory;
  }[];
  release_counts: Record<ReleaseCategory, number>;
  links: Record<string, string>;
};

export const LINK_SERVICES: { key: string; label: string; search: (q: string) => string }[] = [
  { key: 'spotify', label: 'SPOTIFY', search: (q) => `https://open.spotify.com/search/${q}` },
  { key: 'apple_music', label: 'APPLE', search: (q) => `https://music.apple.com/us/search?term=${q}` },
  { key: 'youtube', label: 'YOUTUBE', search: (q) => `https://www.youtube.com/results?search_query=${q}` },
  { key: 'bandcamp', label: 'BANDCAMP', search: (q) => `https://bandcamp.com/search?q=${q}` },
  { key: 'soundcloud', label: 'SOUNDCLOUD', search: (q) => `https://soundcloud.com/search?q=${q}` },
];

const RELEASE_CATEGORY_LABEL: Record<ReleaseCategory, [string, string]> = {
  album: ['STUDIO ALBUM', 'STUDIO ALBUMS'],
  ep: ['EP', 'EPS'],
  single: ['SINGLE', 'SINGLES'],
  live: ['LIVE ALBUM', 'LIVE ALBUMS'],
  compilation: ['COMPILATION', 'COMPILATIONS'],
  other: ['OTHER RECORD', 'OTHER RECORDS'],
};

/** "3 STUDIO ALBUMS · 12 SINGLES · 4 COMPILATIONS" — zero counts omitted. */
export function formatReleaseCounts(counts: Dossier['release_counts']): string {
  return (Object.keys(RELEASE_CATEGORY_LABEL) as ReleaseCategory[])
    .filter((category) => (counts[category] ?? 0) > 0)
    .map((category) => {
      const n = counts[category];
      return `${n} ${RELEASE_CATEGORY_LABEL[category][n === 1 ? 0 : 1]}`;
    })
    .join(' · ');
}

export function BandDetailPanel({
  bandName,
  genrePath = [],
  data,
  trivia,
  musicbrainzId,
  onClose,
  onSelectSimilar,
}: {
  bandName: string;
  /** Ancestor genre names, broadest first — plain context, no ranking. */
  genrePath?: string[];
  data: Dossier | 'loading' | 'error';
  trivia?: Trivia;
  musicbrainzId?: string;
  onClose: () => void;
  onSelectSimilar?: (musicbrainzId: string) => void;
}) {
  const query = encodeURIComponent(bandName);
  const links = typeof data === 'object' ? data.links : {};

  const [similar, setSimilar] = useState<SimilarArtist[] | 'loading' | 'error'>('loading');

  useFrozenBackground();

  // Escape closes, from anywhere on the page — the drawer is an overlay, so
  // the usual overlay dismissal has to work or it reads as a page you have
  // to navigate back out of.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!musicbrainzId) return;
    let cancelled = false;
    fetch(`${API_BASE_URL}/bands/${musicbrainzId}/similar`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status}`))))
      .then((body: { results: SimilarArtist[] }) => {
        if (!cancelled) setSimilar(body.results);
      })
      .catch(() => {
        if (!cancelled) setSimilar('error');
      });
    return () => {
      cancelled = true;
    };
    // Re-fetches whenever the panel switches to a different artist; the
    // previous artist's results linger on screen until this resolves
    // rather than flashing back to a loading state (setState synchronously
    // at the top of an effect is a lint error — react-hooks/set-state-in-effect).
  }, [musicbrainzId]);

  return (
    <>
      {/* Click-outside-to-dismiss, and a visual cue that the page underneath
          is still there and still where you left it. */}
      <div
        data-detail-backdrop
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 z-30 bg-void/60 backdrop-blur-[2px]"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${bandName} — band details`}
        className="drawer-in fixed bottom-0 right-0 top-0 z-40 w-full max-w-md overflow-y-auto border-l border-steel bg-void/97 p-6 backdrop-blur"
      >
      <div className="mb-6 flex items-start justify-between">
        <div className="min-w-0">
          <p className="mb-1 font-mono text-[10px] tracking-[0.3em] text-bone/35">BAND DETAILS</p>
          <h3 className="font-display text-3xl uppercase tracking-wide text-bone">{bandName}</h3>
          {genrePath.length > 0 && (
            <p className="mt-1 font-mono text-[10px] text-bone/40">
              {genrePath.join(' / ').toUpperCase()}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="font-mono text-bone/40 hover:text-brass"
          aria-label="Close band details"
        >
          [x]
        </button>
      </div>

      {data === 'loading' && (
        <p className="cursor-blink font-mono text-xs text-bone/50">LOADING DETAILS</p>
      )}
      {data === 'error' && (
        <p className="font-mono text-xs text-ember">
          Could not load details for this band right now.
        </p>
      )}

      {typeof data === 'object' && (
        <>
          <dl className="mb-6 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-steel py-4 font-mono text-xs">
            <div>
              <dt className="text-bone/35">STATUS</dt>
              <dd className="text-bone/80">{data.ended ? `DISSOLVED ${data.end ?? ''}` : 'ACTIVE'}</dd>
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
          </dl>

          {trivia && (trivia.founded_year || trivia.founded_place || trivia.awards?.length) && (
            <div className="mb-6 border-b border-steel pb-4">
              <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                SOURCED FACTS — WIKIDATA
              </p>
              <ul className="space-y-1 font-mono text-xs text-bone/70">
                {(trivia.founded_year || trivia.founded_place) && (
                  <li>
                    Founded
                    {trivia.founded_year ? ` ${trivia.founded_year}` : ''}
                    {trivia.founded_place ? ` in ${trivia.founded_place}` : ''}.
                  </li>
                )}
                {trivia.awards?.map((award) => <li key={award}>{award}</li>)}
              </ul>
            </div>
          )}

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

          {data.lineup.length > 0 && (
            <div className="mb-6">
              <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
                LINEUP · {data.lineup.filter((m) => m.current).length} CURRENT
              </p>
              <ul className="space-y-1.5 font-mono text-xs">
                {/* Index is part of the key on purpose: MusicBrainz returns one
                    relation per instrument, so the same person legitimately
                    appears several times with identical name and (often null)
                    begin date — name+begin collides and React then warns that
                    members may be duplicated or dropped. */}
                {data.lineup.map((member, i) => (
                  <li
                    key={`${member.name}-${member.begin}-${i}`}
                    className={`flex flex-wrap items-baseline gap-x-2 ${
                      member.current ? 'text-bone/85' : 'text-bone/40'
                    }`}
                  >
                    <span>{member.name}</span>
                    {member.roles.length > 0 && (
                      <span className="text-[10px] text-bone/35">
                        {member.roles.join(', ')}
                      </span>
                    )}
                    <span className="text-[10px] text-bone/30">
                      {member.begin ?? '?'}–{member.current ? 'present' : member.end ?? '?'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
              DISCOGRAPHY
              {data.release_groups.length > 0 && ` · ${formatReleaseCounts(data.release_counts)}`}
            </p>
            {data.release_groups.length === 0 ? (
              <p className="font-mono text-xs text-bone/40">no records catalogued.</p>
            ) : (
              <ul className="space-y-1.5 font-mono text-xs">
                {data.release_groups.map((rg, i) => (
                  <li key={`${rg.title}-${i}`} className="flex gap-3">
                    <span className="w-10 shrink-0 text-brass/80">{rg.year ?? '————'}</span>
                    <span className="text-bone/80">{rg.title}</span>
                    {rg.category !== 'album' && (
                      <span className="text-bone/30">
                        ({RELEASE_CATEGORY_LABEL[rg.category][0].toLowerCase()})
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {musicbrainzId && (
        <div className="mt-6 border-t border-steel pt-4">
          <p className="mb-2 font-mono text-[10px] tracking-[0.3em] text-bone/35">
            SIMILAR ARTISTS
          </p>
          {similar === 'loading' && (
            <p className="cursor-blink font-mono text-xs text-bone/40">COMPUTING</p>
          )}
          {similar === 'error' && (
            <p className="font-mono text-xs text-bone/30">unavailable right now.</p>
          )}
          {Array.isArray(similar) && similar.length === 0 && (
            <p className="font-mono text-xs text-bone/30">nothing close enough in the catalog.</p>
          )}
          {Array.isArray(similar) && similar.length > 0 && (
            <ul className="space-y-1.5">
              {similar.map((artist) => (
                <li key={artist.band_id}>
                  <button
                    type="button"
                    onClick={() => onSelectSimilar?.(artist.musicbrainz_id)}
                    disabled={!onSelectSimilar}
                    className="w-full text-left font-mono text-xs text-bone/70 hover:text-brass disabled:cursor-default disabled:hover:text-bone/70"
                  >
                    <span className="text-bone/90">{artist.name}</span>
                    {artist.genre_path.length > 0 && (
                      <span className="ml-2 text-[10px] text-bone/35">
                        {artist.genre_path.join(' / ')}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          </div>
        )}
      </aside>
    </>
  );
}
