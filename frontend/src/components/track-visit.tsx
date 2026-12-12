'use client';

import { useEffect } from 'react';
import { supabase } from '@/utils/supabase/client';
import { useUser } from '@/lib/use-user';

/** Records that a signed-in user has opened this genre. */
export function TrackVisit({ slug }: { slug: string }) {
  const user = useUser();

  useEffect(() => {
    if (!supabase || !user) return;
    supabase
      .from('visited_genres')
      .upsert(
        { user_id: user.id, genre_slug: slug, visited_at: new Date().toISOString() },
        { onConflict: 'user_id,genre_slug' }
      )
      .then(({ error }) => {
        if (error) console.error('could not record visit:', error.message);
      });
  }, [user, slug]);

  return null;
}
