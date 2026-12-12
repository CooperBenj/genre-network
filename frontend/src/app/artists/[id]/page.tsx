import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArtistList } from '@/components/lists';
import { SaveButton } from '@/components/save-button';
import { artists, describe, getArtist, getGenre } from '@/lib/catalog';

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const artist = getArtist((await params).id);
  return { title: artist ? `${artist.name} · Genre Network` : 'Genre Network' };
}

export default async function ArtistPage({ params }: Props) {
  const artist = getArtist((await params).id);
  if (!artist) notFound();

  const q = encodeURIComponent(artist.name);
  const links = [
    ['Spotify', `https://open.spotify.com/search/${q}`],
    ['Apple Music', `https://music.apple.com/us/search?term=${q}`],
    ['YouTube', `https://www.youtube.com/results?search_query=${q}`],
    ['Bandcamp', `https://bandcamp.com/search?q=${q}`],
    ['MusicBrainz', `https://musicbrainz.org/artist/${artist.id}`],
  ];

  // Similar = shares the most (and narrowest) genres; ties go to the better known.
  const mine = new Set(artist.genres);
  const similar = artists
    .filter((a) => a.id !== artist.id)
    .map((a) => ({ a, score: a.genres.filter((g) => mine.has(g)).length }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || y.a.rank - x.a.rank)
    .slice(0, 8)
    .map((x) => x.a);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="title">{artist.name}</h1>
          <p className="text-muted">{describe(artist)}</p>
        </div>
        <SaveButton artistId={artist.id} name={artist.name} />
      </div>

      {artist.genres.length > 0 && (
        <section className="mb-6">
          <h2 className="heading">Genres</h2>
          <div className="flex flex-wrap gap-2">
            {artist.genres.map((slug) => (
              <Link key={slug} href={`/genres/${slug}`} className="btn">
                {getGenre(slug)?.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="mb-8">
        <h2 className="heading">Listen</h2>
        <div className="flex flex-wrap gap-4 text-sm">
          {links.map(([label, href]) => (
            <a key={label} href={href} target="_blank" rel="noreferrer" className="underline">
              {label}
            </a>
          ))}
        </div>
      </section>

      {similar.length > 0 && (
        <section>
          <h2 className="heading">Similar artists</h2>
          <ArtistList artists={similar} />
        </section>
      )}
    </>
  );
}
