'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { friendlyError, supabase } from '@/utils/supabase/client';
import { useUser } from '@/lib/use-user';

export function SaveButton({ artistId, name }: { artistId: string; name: string }) {
  const user = useUser();
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !user) return;
    supabase
      .from('saved_artists')
      .select('id')
      .eq('artist_id', artistId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setError(friendlyError(error.message));
        else setSaved(Boolean(data));
      });
  }, [user, artistId]);

  if (user === undefined) return null;
  if (!user) {
    return (
      <Link href="/signup" className="btn btn-primary">
        Sign up to save
      </Link>
    );
  }

  async function toggle() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error } = saved
      ? await supabase.from('saved_artists').delete().eq('artist_id', artistId)
      : await supabase.from('saved_artists').insert({ artist_id: artistId, name });
    setBusy(false);
    if (error) setError(friendlyError(error.message));
    else setSaved(!saved);
  }

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy || saved === null}
        className={`btn ${saved ? '' : 'btn-primary'}`}
      >
        {saved ? 'Saved ✓ (remove)' : 'Save artist'}
      </button>
      {error && <p className="error mt-2">{error}</p>}
    </div>
  );
}
