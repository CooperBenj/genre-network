'use client';

// Band dossier panel, shared by the /graph archive view and the /explore 3D
// view: identity, lifespan, streaming links, and the by-type discography.

export type Tier = 'SURFACE CUT' | 'DEEP CUT' | 'BURIED' | 'LOST';

export type ReleaseCategory = 'album' | 'ep' | 'single' | 'live' | 'compilation' | 'other';

export type Dossier = {
  name: string;
  type: string | null;
  begin: string | null;
  end: string | null;
  ended: boolean;
  area: string | null;
  begin_area: string | null;
  release_groups: {
    title: string;
    year: string | null;
    type: string | null;
    category: ReleaseCategory;
  }[];
  release_counts: Record<ReleaseCategory, number>;
  links: Record<string, string>;
};

export type DossierMeta = { serial: string; tier: Tier; depth: number };

export const TIER_STYLE: Record<Tier, string> = {
  'SURFACE CUT': 'text-bone/80 border-bone/30',
  'DEEP CUT': 'text-brass border-brass/50',
  BURIED: 'text-ember border-ember/50',
  LOST: 'text-cold border-cold/50',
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

export function BandDossierPanel({
  bandName,
  meta,
  data,
  onClose,
}: {
  bandName: string;
  meta: DossierMeta | null;
  data: Dossier | 'loading' | 'error';
  onClose: () => void;
}) {
  const query = encodeURIComponent(bandName);
  const links = typeof data === 'object' ? data.links : {};

  return (
    <aside className="drawer-in fixed bottom-0 right-0 top-0 z-40 w-full max-w-md overflow-y-auto border-l border-steel bg-void/97 p-6 backdrop-blur">
      <div className="mb-6 flex items-start justify-between">
        <div>
          {meta && (
            <div className="mb-1 flex items-center gap-2 font-mono text-[10px]">
              <span className="text-bone/35">{meta.serial}</span>
              <span className={`border px-1.5 py-0.5 tracking-widest ${TIER_STYLE[meta.tier]}`}>
                {meta.tier}
              </span>
            </div>
          )}
          <h3 className="font-display text-3xl uppercase tracking-wide text-bone">{bandName}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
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
            {meta && (
              <div>
                <dt className="text-bone/35">EXTRACTED AT</dt>
                <dd className="text-brass">-{meta.depth}m</dd>
              </div>
            )}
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
    </aside>
  );
}
