export const dynamic = 'force-dynamic';

/** Touches the database so Supabase does not pause it. Also a health check. */
export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_KEY;
  if (!url || !key) return Response.json({ database: 'not configured' }, { status: 503 });
  try {
    const res = await fetch(`${url}/rest/v1/rpc/ping`, {
      method: 'POST',
      headers: { apikey: key, 'content-type': 'application/json' },
      body: '{}',
      cache: 'no-store',
    });
    return Response.json({ database: res.ok ? 'ok' : 'error' }, { status: res.ok ? 200 : 503 });
  } catch {
    return Response.json({ database: 'unreachable' }, { status: 503 });
  }
}
