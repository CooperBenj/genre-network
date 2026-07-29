'use client';

// The one band card. Both /discover (search + lyric results) and /graph
// (catalog browsing) render bands through this component — there is
// deliberately no second card design to keep in sync.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  logDiscoverInteraction,
  fetchCoverUrl,
  fetchRomanizedName,
  type DiscoverResult,
} from '@/lib/discover';
import { LINK_SERVICES } from '@/components/band-detail';

export function formatEra(era: DiscoverResult['era']): string | null {
  if (!era || (era.start === null && era.end === null)) return null;
  return `${era.start ?? '?'}–${era.end ?? 'present'}`;
}

export function CoverThumb({ musicbrainzId, name }: { musicbrainzId: string; name: string }) {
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
      <span className="font-display text-2xl text-bone/15">{name.slice(0, 1).toUpperCase()}</span>
    </div>
  );
}

/** Official MusicBrainz romanization, lazily fetched only for non-Latin-
 * script bands — shown alongside the native name, never replacing it. */
export function RomanizedName({
  musicbrainzId,
  script,
}: {
  musicbrainzId: string;
  script: DiscoverResult['name_script'];
}) {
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
  return (
    <span className="ml-1.5 font-mono text-xs font-normal normal-case text-bone/45">({name})</span>
  );
}

export function BandCard({
  result,
  queryText,
  userId,
  onOpenDossier,
  songTitle = null,
  showCatalogLink = false,
  highlighted = false,
}: {
  result: DiscoverResult;
  queryText: string;
  userId: string | null;
  onOpenDossier: (name: string, musicbrainzId: string) => void;
  /** Set on lyric-search results — the song the fragment was identified as. */
  songTitle?: string | null;
  /** Shows the "view in catalog" jump into /graph (used from /discover). */
  showCatalogLink?: boolean;
  highlighted?: boolean;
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
    <div
      id={`band-${result.band_id}`}
      className={`foil group flex gap-4 border bg-gradient-to-b from-slab to-void p-3 transition-transform duration-300 hover:-translate-y-0.5 hover:border-brass-dim ${
        highlighted ? 'border-brass shadow-[0_0_24px_rgba(201,162,39,0.35)]' : 'border-steel'
      }`}
    >
      <div className="h-20 w-20 shrink-0 overflow-hidden border border-steel/60">
        <CoverThumb musicbrainzId={result.musicbrainz_id} name={result.name} />
      </div>
      <div className="min-w-0 flex-1">
        {songTitle && (
          <p className="mb-0.5 truncate font-mono text-[10px] tracking-widest text-brass/80">
            ♪ {songTitle.toUpperCase()}
          </p>
        )}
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
          {result.region && (
            <span className="border border-steel px-1.5 py-0.5">{result.region}</span>
          )}
          {result.descriptor_tags.slice(0, 3).map((tag) => (
            <span key={tag} className="border border-brass-dim/50 px-1.5 py-0.5 text-brass/80">
              {tag}
            </span>
          ))}
        </div>
        <p className="mt-1.5 font-mono text-[11px] leading-snug text-bone/55">
          {result.match_explanation}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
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
          <button
            type="button"
            onClick={() => onOpenDossier(result.name, result.musicbrainz_id)}
            className="border border-steel px-2 py-1 font-mono text-[9px] tracking-widest text-bone/50 transition-colors hover:border-brass/60 hover:text-brass"
          >
            DETAILS
          </button>
          {showCatalogLink && result.genre_id && (
            <Link
              href={`/graph?genre=${result.genre_id}&band=${result.band_id}`}
              className="border border-brass-dim/50 px-2 py-1 font-mono text-[9px] tracking-widest text-brass/80 transition-colors hover:border-brass hover:text-brass"
            >
              VIEW IN CATALOG
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
