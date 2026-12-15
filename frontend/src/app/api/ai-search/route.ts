// POST /api/ai-search  { query: string }  with  Authorization: Bearer <supabase access token>
//
// 1. Check the user is signed in and under the daily limit.
// 2. Ask Claude for a search plan, constrained to the catalog's vocabulary.
//    No API key, no credit left, or an error: build the plan from keywords instead.
// 3. Validate the plan and run it with ordinary code (lib/ai-plan.ts).
// 4. Save the question and plan to the user's history.

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { createClient } from '@supabase/supabase-js';
import { PlanSchema, runPlan, validatePlan, vocabularyText, type Plan } from '@/lib/ai-plan';
import { keywordPlan } from '@/lib/keyword-plan';
import { describe } from '@/lib/catalog';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Turning a sentence into a plan is a small job, so the cheapest current model does it.
const MODEL = 'claude-haiku-5-5';
const DAILY_LIMIT = 20;
const MAX_QUERY = 300;

const SYSTEM = `You turn a music listener's request into a search plan for a catalog of artists.

Rules:
- Use only genre slugs, tags and country codes that appear in the lists below. Never invent one.
- Prefer the most specific genre that fits; add its parent only if the request is broad.
- Use tags for moods and details a genre alone does not capture.
- Set active_from/active_to only when the request mentions a time ("80s" = 1980-1989, "early 90s" = 1990-1994).
- Set countries only when the request names a place ("UK" = GB, "Scandinavian" = SE, NO, DK, FI, IS).
- If the request is not about music, return empty lists and say so in the summary.

${vocabularyText()}`;

const anthropic = process.env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 45_000, maxRetries: 1 }) : null;

function fail(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_KEY;
  if (!url || !key) return fail(503, 'Search needs the account server, which is not set up on this deployment.');

  const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token) return fail(401, 'Log in to use AI search.');

  let query: string;
  try {
    query = String((await request.json()).query ?? '').trim();
  } catch {
    return fail(400, 'Send JSON: { "query": "..." }');
  }
  if (query.length < 3 || query.length > MAX_QUERY) return fail(400, `Describe what you want in 3 to ${MAX_QUERY} characters.`);

  // Acting as the user, so row level security applies to everything below.
  const db = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: authError } = await db.auth.getUser(token);
  if (authError || !userData.user) return fail(401, 'Your session has expired. Log in again.');

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await db
    .from('ai_searches')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since);
  if (countError) return fail(502, 'Could not reach the account server. Try again in a minute.');
  if ((count ?? 0) >= DAILY_LIMIT) return fail(429, `That is ${DAILY_LIMIT} AI searches today. Browsing still works.`);

  const asked = await askClaude(query);
  const { plan, ignored } = validatePlan(asked?.plan ?? keywordPlan(query));
  const matches = runPlan(plan);

  const { error: saveError } = await db
    .from('ai_searches')
    .insert({ query, plan, result_count: matches.length });
  if (saveError) console.error('ai-search: could not save history', saveError.message);

  return Response.json({
    query,
    plan,
    ignored,
    engine: asked ? 'claude' : 'keywords',
    model: asked?.model ?? null,
    results: matches.map((m) => ({
      id: m.artist.id,
      name: m.artist.name,
      where: describe(m.artist),
      score: m.score,
      reasons: m.reasons,
    })),
  });
}

/** Claude's plan, or null when Claude is unavailable, out of credit, errors or declines. */
async function askClaude(query: string): Promise<{ plan: Plan; model: string } | null> {
  if (!anthropic) return null;
  try {
    const response = await anthropic.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low', format: zodOutputFormat(PlanSchema) },
      // The vocabulary is the same on every call, so cache it.
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral', ttl: '1h' } }],
      messages: [{ role: 'user', content: query }],
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) return null;
    return { plan: response.parsed_output, model: response.model };
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      // Out of credit shows up as a 400, a bad key as a 401. Either way, keywords take over.
      console.error('ai-search: Claude unavailable, using keywords', error.status, error.message);
      return null;
    }
    throw error;
  }
}
