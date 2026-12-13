import { type NextRequest, NextResponse } from 'next/server';

const SESSION_COOKIE = 'vrumbora_admin';

/**
 * Optimistic routing only: checks the cookie exists. The real authorization happens in
 * the dashboard layout (API /v1/admin/me) and, above all, on every API call.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has(SESSION_COOKIE);
  const { pathname } = req.nextUrl;

  // The dashboard found the token expired or revoked (account disabled, role changed,
  // password changed): drop the stale cookie here, or /login would bounce back to /dashboard.
  if (pathname === '/login' && req.nextUrl.searchParams.has('expired')) {
    const res = NextResponse.next();
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }
  if (pathname.startsWith('/dashboard') && !hasSession) {
    return NextResponse.redirect(new URL('/login', req.url));
  }
  if ((pathname === '/login' || pathname === '/') && hasSession) {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }
  if (pathname === '/') return NextResponse.redirect(new URL('/login', req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/login', '/dashboard/:path*'],
};
