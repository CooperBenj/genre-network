import { createBrowserClient } from '@supabase/ssr';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_KEY;

/** Null when the deployment has no Supabase settings: browsing still works. */
export const supabase = url && key ? createBrowserClient(url, key) : null;

export const NOT_CONFIGURED = 'Accounts are not available right now.';

/** Turn network failures into something a person can act on. */
export function friendlyError(message: string): string {
  return /fetch|network/i.test(message)
    ? 'Could not reach the account server. Please try again in a minute.'
    : message;
}
