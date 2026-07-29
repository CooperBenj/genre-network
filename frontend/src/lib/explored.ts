// Per-user record of which genres they've opened in /graph
// (user_explored_genres). This is a personalization signal only — it never
// gates or hides anything (docs/DECISIONS.md). RLS on the table scopes rows
// to auth.uid(); the user_id filter/insert here must match the signed-in
// user or the query returns nothing / the insert is rejected.

import { createClient } from '@/utils/supabase/client';

/** The signed-in user's explored genre ids (empty set when signed out). */
export async function fetchExploredGenres(userId: string): Promise<Set<string>> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('user_explored_genres')
    .select('genre_id')
    .eq('user_id', userId);
  if (error) {
    console.warn('user_explored_genres unavailable:', error.message);
    return new Set();
  }
  return new Set((data ?? []).map((r) => r.genre_id as string));
}

/** Fire-and-forget insert marking a genre explored for this user. */
export function persistExploredGenre(userId: string, genreId: string): void {
  const supabase = createClient();
  supabase
    .from('user_explored_genres')
    .insert({ user_id: userId, genre_id: genreId })
    .then(({ error }) => {
      if (error) console.error('explore insert failed:', error.message);
    });
}
