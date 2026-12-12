'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { friendlyError, NOT_CONFIGURED, supabase } from '@/utils/supabase/client';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signup = mode === 'signup';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return setError(NOT_CONFIGURED);
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    setBusy(true);
    setError(null);
    setMessage(null);

    const { data, error } = signup
      ? await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: String(form.get('name')).trim() },
            emailRedirectTo: `${window.location.origin}/profile`,
          },
        })
      : await supabase.auth.signInWithPassword({ email, password });

    setBusy(false);
    if (error) return setError(friendlyError(error.message));
    // No session after sign-up means the project requires email confirmation.
    if (!data.session) return setMessage('Check your email for a confirmation link, then log in.');
    router.push(signup ? '/genres' : '/profile');
  }

  return (
    <div className="mx-auto max-w-sm">
      <h1 className="title mb-6">{signup ? 'Create your account' : 'Log in'}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {signup && (
          <label className="field">
            Name
            <input name="name" required maxLength={60} autoComplete="name" className="input" />
          </label>
        )}
        <label className="field">
          Email
          <input name="email" type="email" required autoComplete="email" className="input" />
        </label>
        <label className="field">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={signup ? 8 : undefined}
            autoComplete={signup ? 'new-password' : 'current-password'}
            className="input"
          />
          {signup && <span className="text-xs text-muted">At least 8 characters.</span>}
        </label>
        {error && <p className="error">{error}</p>}
        {message && <p className="text-sm">{message}</p>}
        <button type="submit" disabled={busy} className="btn btn-primary">
          {busy ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}
        </button>
      </form>
      <p className="mt-4 text-sm text-muted">
        {signup ? 'Already have an account? ' : 'New here? '}
        <Link href={signup ? '/login' : '/signup'} className="underline">
          {signup ? 'Log in' : 'Create an account'}
        </Link>
      </p>
    </div>
  );
}
