import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { publicOrigin } from '@/lib/public-origin';
import { recordReferralVisit, REFERRAL_COOKIE, REFERRAL_COOKIE_DAYS, VISITOR_COOKIE } from '@/lib/referrals';

/**
 * A partner's referral link, /r/<code> (docs/PARTNER_PROGRAMME_DESIGN.md 9.3 source 3). Records the visit (a random
 * first-party visitor id, hashed; no personal data), keeps the code for sign-up for 90 days (the last link clicked wins;
 * a code typed at sign-up beats it), and opens sign-up. An unknown or switched-off code just opens sign-up.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const origin = await publicOrigin();
  const visitor = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = visitor && /^[0-9a-f-]{36}$/.test(visitor) ? visitor : randomUUID();
  const utm: Record<string, string> = {};
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = request.nextUrl.searchParams.get(key);
    if (v) utm[key] = v.slice(0, 80);
  }
  const code = await recordReferralVisit(decodeURIComponent(raw ?? ''), visitorId, utm).catch(() => null);
  const target = new URL('/login', origin);
  target.searchParams.set('mode', 'signup');
  if (code) target.searchParams.set('ref', code);
  const response = NextResponse.redirect(target, 302);
  const secure = origin.startsWith('https://');
  const maxAge = REFERRAL_COOKIE_DAYS * 86_400;
  response.cookies.set(VISITOR_COOKIE, visitorId, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 365 * 86_400 });
  if (code) {
    // A code typed at sign-up is stronger; a link never replaces it.
    const current = request.cookies.get(REFERRAL_COOKIE)?.value ?? '';
    if (!current.startsWith('code:')) response.cookies.set(REFERRAL_COOKIE, `link:${code}`, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge });
  }
  return response;
}
