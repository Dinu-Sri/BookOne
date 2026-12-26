import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp } from '@/lib/csp';
import { looksLikeToken, PREVIEW_MAX_AGE, PREVIEW_PARAM, previewCookieName } from '@/lib/preview';

/**
 * Every shop page gets its own content security policy with a fresh nonce (design 5.1 safeguard 4). A staff preview link
 * (`?preview=<token>`) is turned into a host-only cookie and the address is cleaned, so the token does not stay in the
 * address bar, the history or the Referer of outgoing links.
 */
export function middleware(req: NextRequest) {
  const production = process.env.NODE_ENV === 'production';
  const token = req.nextUrl.searchParams.get(PREVIEW_PARAM);
  if (token !== null) {
    const clean = req.nextUrl.clone();
    clean.searchParams.delete(PREVIEW_PARAM);
    const res = NextResponse.redirect(clean, 303);
    if (looksLikeToken(token)) {
      res.cookies.set(previewCookieName(production), token, { httpOnly: true, secure: production, sameSite: 'lax', path: '/', maxAge: PREVIEW_MAX_AGE });
    }
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, { dev: !production });
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  // Where the shopper is, for the step to the shop's main address (lib/shop.ts).
  requestHeaders.set('x-shop-path', `${req.nextUrl.pathname}${req.nextUrl.search}`);
  requestHeaders.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico).*)' }],
};
