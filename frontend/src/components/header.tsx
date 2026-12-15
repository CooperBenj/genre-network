'use client';

import Link from 'next/link';
import { supabase } from '@/utils/supabase/client';
import { useUser } from '@/lib/use-user';

export function Header() {
  const user = useUser();

  async function signOut() {
    await supabase?.auth.signOut();
    // Full load, so no page keeps the old user's data or redirects first.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/');
  }

  return (
    <header className="border-b border-line bg-card">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-sm">
        <Link href="/" className="text-base font-semibold">
          Genre Network
        </Link>
        <Link href="/genres" className="link">
          Genres
        </Link>
        <Link href="/ask" className="link">
          Ask AI
        </Link>
        <form action="/search" className="order-last w-full sm:order-none sm:ml-auto sm:w-56">
          <input name="q" type="search" placeholder="Search artists or genres" aria-label="Search" className="input py-1.5" />
        </form>
        <div className="ml-auto flex items-center gap-4 sm:ml-0">
          {user && (
            <>
              <Link href="/profile" className="link">
                My profile
              </Link>
              <button type="button" onClick={signOut} className="link">
                Log out
              </button>
            </>
          )}
          {user === null && (
            <>
              <Link href="/login" className="link">
                Log in
              </Link>
              <Link href="/signup" className="btn btn-primary">
                Sign up
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
