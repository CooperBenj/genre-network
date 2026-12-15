import { AskAI } from '@/components/ask-ai';
import { genres } from '@/lib/catalog';

export const metadata = { title: 'Ask AI · Genre Network' };

export default async function AskPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams).q;
  const genreNames = Object.fromEntries(genres.map((g) => [g.slug, g.name]));
  return (
    <>
      <h1 className="title">Ask AI</h1>
      <p className="mb-6 max-w-xl text-muted">
        Describe music the way you would to a friend. Claude turns it into genres, tags, places and years from this
        catalog, and you can see exactly what it chose.
      </p>
      <AskAI initial={typeof raw === 'string' ? raw.slice(0, 300) : ''} genreNames={genreNames} />
    </>
  );
}
