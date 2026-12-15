import Link from 'next/link';
import { GenreGrid } from '@/components/lists';
import { artists, childrenOf, genres } from '@/lib/catalog';

export default function Home() {
  return (
    <>
      <section className="mb-10">
        <h1 className="text-3xl font-semibold tracking-tight">Find your next favourite artist.</h1>
        <p className="mt-2 max-w-xl text-muted">
          Start with a genre, drill down into the styles inside it, and save the artists you want to
          keep. Or describe what you want and let AI search find it.{' '}
          {artists.length.toLocaleString('en')} artists across {genres.length} genres.
        </p>
        <div className="mt-5 flex gap-3">
          <Link href="/signup" className="btn btn-primary">
            Create a free account
          </Link>
          <Link href="/genres" className="btn">
            Browse genres
          </Link>
          <Link href="/ask" className="btn">
            Ask AI
          </Link>
        </div>
      </section>
      <h2 className="heading">Genres</h2>
      <GenreGrid genres={childrenOf(null)} />
    </>
  );
}
