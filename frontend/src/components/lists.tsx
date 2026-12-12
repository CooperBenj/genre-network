import Link from 'next/link';
import { artistsIn, childrenOf, describe, type Artist, type Genre } from '@/lib/catalog';

export function GenreGrid({ genres }: { genres: Genre[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {genres.map((genre) => {
        const subs = childrenOf(genre.slug).length;
        return (
          <li key={genre.slug}>
            <Link href={`/genres/${genre.slug}`} className="card block h-full">
              <span className="block font-medium">{genre.name}</span>
              <span className="text-sm text-muted">
                {artistsIn(genre.slug).length} artists
                {subs > 0 && ` · ${subs} subgenre${subs === 1 ? '' : 's'}`}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function ArtistList({ artists }: { artists: Artist[] }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-white">
      {artists.map((artist) => (
        <li key={artist.id}>
          <Link href={`/artists/${artist.id}`} className="flex justify-between gap-4 px-4 py-2.5 hover:bg-hover">
            <span className="font-medium">{artist.name}</span>
            <span className="text-right text-sm text-muted">{describe(artist)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
