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
    router.push('/graph');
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
    router.push('/graph');
  }

  return (
    <div className="crt-flicker relative flex h-screen w-screen items-center justify-center bg-void">
      <div className="w-full max-w-xs border-2 border-phosphor/40 bg-black/80 p-6 shadow-[0_0_24px_rgba(94,255,143,0.15)]">
        <p className="phosphor-glow cursor-blink mb-4 font-mono text-sm tracking-widest text-phosphor">
          GENRE//NET LOGIN
        </p>
        <div className="flex flex-col gap-3">
          <input
            type="email"
            placeholder="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded border border-neutral-700 bg-black px-3 py-2 font-mono text-sm text-phosphor placeholder-neutral-600 outline-none focus:border-phosphor"
          />
          <input
            type="password"
            placeholder="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded border border-neutral-700 bg-black px-3 py-2 font-mono text-sm text-phosphor placeholder-neutral-600 outline-none focus:border-phosphor"
          />

          {checkEmail && (
            <p className="font-mono text-xs text-phosphor">
              check your email to confirm your account
            </p>
          )}

          {error && <p className="font-mono text-xs text-red-400">{error}</p>}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={pending}
              onClick={handleSignIn}
              className="flex-1 rounded border border-neutral-700 px-3 py-2 font-mono text-sm text-phosphor hover:border-phosphor disabled:opacity-50"
            >
              sign in
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={handleSignUp}
              className="flex-1 rounded border border-neutral-700 px-3 py-2 font-mono text-sm text-phosphor hover:border-phosphor disabled:opacity-50"
            >
              sign up
            </button>
          </div>
        </div>
      </div>
      <div className="crt-scanlines" />
      <div className="crt-roll" />
      <div className="crt-vignette" />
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
