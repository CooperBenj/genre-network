'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(searchParams.get('error'));
  const [pending, setPending] = useState(false);
  const [checkEmail, setCheckEmail] = useState(false);

  async function handleSignIn() {
    setPending(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setPending(false);
    if (error) {
      setError(error.message);
      return;
    }
    router.push('/discover');
  }

  async function handleSignUp() {
    setPending(true);
    setError(null);
    setCheckEmail(false);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    setPending(false);
    if (error) {
      setError(error.message);
      return;
    }
    if (!data.session) {
      setCheckEmail(true);
      return;
    }
    router.push('/discover');
  }

  return (
    <div className="relative flex h-screen w-screen items-center justify-center bg-void">
      <div className="w-full max-w-sm border border-steel bg-gradient-to-b from-slab to-void p-8">
        <p className="mb-1 font-display text-2xl tracking-[0.25em] text-bone">GENRE//NET</p>
        <p className="mb-8 font-mono text-[10px] tracking-[0.35em] text-bone/40">
          THE ARCHIVE — CREDENTIALS REQUIRED
        </p>
        <div className="flex flex-col gap-3">
          <input
            type="email"
            placeholder="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="border border-steel bg-void px-3 py-2 font-mono text-sm text-bone placeholder-bone/25 outline-none focus:border-brass"
          />
          <input
            type="password"
            placeholder="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="border border-steel bg-void px-3 py-2 font-mono text-sm text-bone placeholder-bone/25 outline-none focus:border-brass"
          />

          {checkEmail && (
            <p className="font-mono text-xs text-brass">
              check your email to confirm your account
            </p>
          )}

          {error && <p className="font-mono text-xs text-ember">{error}</p>}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              disabled={pending}
              onClick={handleSignIn}
              className="flex-1 border border-steel px-3 py-2 font-mono text-sm text-bone transition-colors hover:border-brass hover:text-brass disabled:opacity-50"
            >
              sign in
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={handleSignUp}
              className="flex-1 border border-steel px-3 py-2 font-mono text-sm text-bone transition-colors hover:border-brass hover:text-brass disabled:opacity-50"
            >
              sign up
            </button>
          </div>
        </div>
      </div>
      <div className="archive-grain" />
      <div className="archive-vignette" />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
