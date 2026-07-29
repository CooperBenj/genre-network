import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isRoot = request.nextUrl.pathname === '/';
  const isProtected =
    isRoot ||
    request.nextUrl.pathname.startsWith('/graph') ||
    request.nextUrl.pathname.startsWith('/discover');

  if (!user && isProtected) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  // The two surfaces are /discover (search) and /graph (catalog browsing),
  // and they link to each other in both directions. /discover is the default
  // landing page because search is the fastest path to something to listen
  // to. /explore (a 3D spatial-field interface) was removed after user
  // testing showed the interaction model didn't serve this product's actual
  // users — see docs/DECISIONS.md.
  if (user && isRoot) {
    const url = request.nextUrl.clone();
    url.pathname = '/discover';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ['/', '/graph/:path*', '/discover/:path*'],
};
