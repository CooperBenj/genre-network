'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { supabase } from '@/utils/supabase/client';
import { useUser } from '@/lib/use-user';
import type { Plan } from '@/lib/ai-plan';

type Result = { id: string; name: string; where: string; score: number; reasons: string[] };
type Answer = { query: string; plan: Plan; ignored: string[]; engine: 'claude' | 'keywords'; model: string | null; results: Result[] };

const EXAMPLES = ['gritty early 80s UK punk', 'mellow jazz from the 1950s', 'Scandinavian black metal', 'dreamy 90s shoegaze'];

export function AskAI({ initial, genreNames }: { initial: string; genreNames: Record<string, string> }) {
  const user = useUser();
  const [query, setQuery] = useState(initial);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ranInitial = useRef(false);

  const ask = useCallback(async (text: string) => {
    if (!supabase || text.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch('/api/ai-search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ query: text }),
      });
      const body = await res.json();
      if (!res.ok) {
        setAnswer(null);
        setError(body.error ?? 'Something went wrong.');
      } else setAnswer(body);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (user && initial && !ranInitial.current) {
      ranInitial.current = true;
      ask(initial);
    }
  }, [user, initial, ask]);

  function submit(event: FormEvent) {
    event.preventDefault();
    ask(query);
  }

  if (user === undefined) return <p className="text-muted">Loading…</p>;
  if (user === null)
    return (
      <p className="text-muted">
        AI search needs an account so each person gets a fair share.{' '}
        <Link href="/login" className="underline">
          Log in
        </Link>{' '}
        or{' '}
        <Link href="/signup" className="underline">
          sign up free
        </Link>
        .
      </p>
    );

  const plan = answer?.plan;
  const era =
    plan && (plan.active_from || plan.active_to) ? `${plan.active_from ?? '…'}–${plan.active_to ?? 'now'}` : null;

  return (
    <>
      <form onSubmit={submit} className="mb-3 flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={300}
          placeholder="Describe what you want to hear"
          aria-label="Describe what you want to hear"
          className="input"
        />
        <button type="submit" disabled={busy} className="btn btn-primary shrink-0">
          {busy ? 'Thinking…' : 'Search'}
        </button>
      </form>
      <div className="mb-8 flex flex-wrap gap-2 text-sm">
        <span className="text-muted">Try:</span>
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            className="link underline"
            onClick={() => {
              setQuery(example);
              ask(example);
            }}
          >
            {example}
          </button>
        ))}
      </div>

      {error && <p className="error mb-4">{error}</p>}

      {answer && plan && (
        <>
          <section className="card mb-6 hover:border-line">
            <h2 className="heading mb-2">{answer.engine === 'claude' ? 'How Claude read it' : 'How it was read'}</h2>
            <p className="mb-3">{plan.summary}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <Row label="Genres" values={plan.genres.map((s) => genreNames[s] ?? s)} />
              <Row label="Tags" values={plan.tags} />
              <Row label="Countries" values={plan.countries} />
              <Row label="Years" values={era ? [era] : []} />
              {answer.ignored.length > 0 && <Row label="Not in catalog" values={answer.ignored} />}
            </dl>
            <p className="mt-3 text-xs text-muted">
              {answer.engine === 'claude'
                ? `Claude (${answer.model}) only wrote this plan. The artists below come from an ordinary filter over the catalog, so every one is real.`
                : 'AI is unavailable right now, so this plan came from matching keywords in your words. The artists below are real catalog entries.'}
            </p>
          </section>

          <h2 className="heading">{answer.results.length ? `${answer.results.length} artists` : 'No artists matched'}</h2>
          {answer.results.length === 0 && (
            <p className="text-sm text-muted">Try fewer details, or browse the genres directly.</p>
          )}
          {answer.results.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-card">
              {answer.results.map((r) => (
                <li key={r.id}>
                  <Link href={`/artists/${r.id}`} className="block px-4 py-2.5 hover:bg-hover">
                    <span className="flex justify-between gap-4">
                      <span className="font-medium">{r.name}</span>
                      <span className="text-right text-sm text-muted">{r.where}</span>
                    </span>
                    <span className="block text-xs text-muted">Matched: {r.reasons.join(', ')}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function Row({ label, values }: { label: string; values: string[] }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd>{values.length ? values.join(', ') : '—'}</dd>
    </>
  );
}
