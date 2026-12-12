import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArtistList, GenreGrid } from '@/components/lists';
import { TrackVisit } from '@/components/track-visit';
import { artistsIn, childrenOf, genres, getGenre, pathTo } from '@/lib/catalog';

const PAGE_SIZE = 50;

export function generateStaticParams() {
  return genres.map((g) => ({ slug: g.slug }));
}

export default async function GenrePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const genre = getGenre((await params).slug);
  if (!genre) notFound();

  const all = artistsIn(genre.slug);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number((await searchParams).page) || 1));
  const subgenres = childrenOf(genre.slug);

  return (
    <>
      <TrackVisit slug={genre.slug} />
      <nav className="mb-2 text-sm">
        <Link href="/genres" className="link">
          All genres
        </Link>
        {pathTo(genre)
          .slice(0, -1)
          .map((g) => (
            <span key={g.slug}>
              <span className="mx-1.5 text-muted">/</span>
              <Link href={`/genres/${g.slug}`} className="link">
                {g.name}
              </Link>
            </span>
          ))}
      </nav>
      <h1 className="title mb-6">{genre.name}</h1>

      {subgenres.length > 0 && (
        <section className="mb-8">
          <h2 className="heading">Go deeper</h2>
          <GenreGrid genres={subgenres} />
        </section>
      )}

      <h2 className="heading">
        {all.length} artist{all.length === 1 ? '' : 's'}, best known first
      </h2>
      <ArtistList artists={all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} />

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? (
            <Link href={`/genres/${genre.slug}?page=${page - 1}`} className="btn">
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={`/genres/${genre.slug}?page=${page + 1}`} className="btn">
              Next
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </>
  );
}
