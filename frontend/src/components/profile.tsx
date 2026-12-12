'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { friendlyError, supabase } from '@/utils/supabase/client';
import { useUser } from '@/lib/use-user';
import type { Genre } from '@/lib/catalog';

type Saved = { id: string; artist_id: string | null; name: string; listened: boolean };

export function Profile({ genres }: { genres: Genre[] }) {
  const user = useUser();
  const router = useRouter();
  const [saved, setSaved] = useState<Saved[] | null>(null);
  const [visited, setVisited] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user === null) router.replace('/login');
  }, [user, router]);

  const userId = user?.id;
  useEffect(() => {
    if (!supabase || !userId) return;
    Promise.all([
      supabase.from('saved_artists').select('id, artist_id, name, listened').order('created_at', { ascending: false }),
      supabase.from('visited_genres').select('genre_slug').order('visited_at', { ascending: false }),
    ]).then(([artists, visits]) => {
      const failed = artists.error ?? visits.error;
      if (failed) return setError(friendlyError(failed.message));
      setSaved(artists.data as Saved[]);
      setVisited((visits.data ?? []).map((v) => v.genre_slug as string));
    });
  }, [userId]);

  if (!user) return <p className="text-muted">Loading…</p>;

  async function addArtist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name')).trim();
    if (!name) return;
    setError(null);
    const { data, error } = await supabase
      .from('saved_artists')
      .insert({ name })
      .select('id, artist_id, name, listened')
      .single();
    if (error) return setError(friendlyError(error.message));
    setSaved((list) => [data as Saved, ...(list ?? [])]);
    form.reset();
  }

  async function toggleListened(item: Saved) {
    if (!supabase) return;
    setError(null);
    const set = (listened: boolean) =>
      setSaved((list) => list?.map((s) => (s.id === item.id ? { ...s, listened } : s)) ?? null);
    // Tick the box straight away; undo it if the save fails.
    set(!item.listened);
    const { error } = await supabase
      .from('saved_artists')
      .update({ listened: !item.listened })
      .eq('id', item.id);
    if (error) {
      set(item.listened);
      setError(friendlyError(error.message));
    }
  }

  async function remove(item: Saved) {
    if (!supabase) return;
    setError(null);
    const { error } = await supabase.from('saved_artists').delete().eq('id', item.id);
    if (error) return setError(friendlyError(error.message));
    setSaved((list) => list?.filter((s) => s.id !== item.id) ?? null);
  }

  const explored = genres.filter((g) => visited.includes(g.slug));
  const listenedCount = saved?.filter((s) => s.listened).length ?? 0;

  return (
    <>
      <h1 className="title">{user.user_metadata.display_name || 'My profile'}</h1>
      <p className="mb-6 text-muted">{user.email}</p>
      {error && <p className="error mb-4">{error}</p>}

      <section className="mb-8">
        <h2 className="heading">
          My artists{saved && ` · ${saved.length} saved, ${listenedCount} listened`}
        </h2>
        <form onSubmit={addArtist} className="mb-3 flex gap-2">
          <input name="name" maxLength={200} placeholder="Add any artist by name" aria-label="Artist name" className="input" />
          <button type="submit" className="btn btn-primary">
            Add
          </button>
        </form>
        {saved?.length === 0 && (
          <p className="text-sm text-muted">
            Nothing saved yet.{' '}
            <Link href="/genres" className="underline">
              Browse genres
            </Link>{' '}
            to find someone.
          </p>
        )}
        {saved && saved.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {saved.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                {item.artist_id ? (
                  <Link href={`/artists/${item.artist_id}`} className="mr-auto font-medium hover:underline">
                    {item.name}
                  </Link>
                ) : (
                  <span className="mr-auto font-medium">{item.name}</span>
                )}
                <label className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={item.listened} onChange={() => toggleListened(item)} />
                  Listened
                </label>
                <button type="button" onClick={() => remove(item)} className="link text-sm">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="heading">
          Genres explored · {explored.length} of {genres.length}
        </h2>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-line">
          <div className="h-full bg-accent" style={{ width: `${(explored.length / genres.length) * 100}%` }} />
        </div>
        <div className="flex flex-wrap gap-2">
          {visited.map((slug) => {
            const genre = genres.find((g) => g.slug === slug);
            return (
              genre && (
                <Link key={slug} href={`/genres/${slug}`} className="btn">
                  {genre.name}
                </Link>
              )
            );
          })}
        </div>
      </section>
    </>
  );
}
