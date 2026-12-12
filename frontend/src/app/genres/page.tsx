import { GenreGrid } from '@/components/lists';
import { childrenOf } from '@/lib/catalog';

export default function GenresPage() {
  return (
    <>
      <h1 className="title mb-6">All genres</h1>
      <GenreGrid genres={childrenOf(null)} />
    </>
  );
}
