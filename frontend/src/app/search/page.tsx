import { ArtistList, GenreGrid } from '@/components/lists';
import { search } from '@/lib/catalog';

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const raw = (await searchParams).q;
  const q = typeof raw === 'string' ? raw : '';
  const results = search(q);
  const nothing = results.genres.length === 0 && results.artists.length === 0;

  return (
    <>
      <h1 className="title mb-6">Search{q && `: ${q}`}</h1>
      {nothing && (
        <p className="text-muted">
          {q.trim().length < 2
            ? 'Type at least two characters in the search box.'
            : 'No matches. You can still add this artist by hand from your profile.'}
        </p>
      )}
      {results.genres.length > 0 && (
        <section className="mb-8">
          <h2 className="heading">Genres</h2>
          <GenreGrid genres={results.genres} />
        </section>
      )}
      {results.artists.length > 0 && (
        <section>
          <h2 className="heading">Artists</h2>
          <ArtistList artists={results.artists} />
        </section>
      )}
    </>
  );
}
