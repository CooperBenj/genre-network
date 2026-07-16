import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL('/graph', request.url));
    }
  }

  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set(
    'error',
    'That confirmation link is invalid or has expired. Please sign up or sign in again.'
  );
  return NextResponse.redirect(loginUrl);
}
