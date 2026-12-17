/**
 * Draft preview links for BookOne websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 8; release R2d). A draft website has
 * no public address: staff open it at `https://{site address}/?preview=<token>`. The token names the company and website and
 * expires after a few hours; it is signed with the platform's storefront secret, so only the ERP can make one. A preview can
 * look but never take an order (checkout needs a live website).
 *
 * Pure: the clock and the key are arguments.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PREVIEW_HOURS = 4;
const MIN_KEY = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PreviewSite = { tenantId: string; siteId: string };

function mac(body: string, key: string): Buffer {
  return createHmac('sha256', `bookone-storefront-preview:${key}`).update(body).digest();
}

export function signPreviewToken(site: PreviewSite, key: string, now: number): string {
  if (key.length < MIN_KEY) throw new Error('The storefront secret is not set.');
  if (!UUID.test(site.tenantId) || !UUID.test(site.siteId)) throw new Error('A preview link needs a company and website id.');
  const body = Buffer.from(JSON.stringify({ t: site.tenantId, s: site.siteId, e: now + PREVIEW_HOURS * 3_600_000 })).toString('base64url');
  return `${body}.${mac(body, key).toString('base64url')}`;
}

export function readPreviewToken(token: string | null | undefined, key: string, now: number): (PreviewSite & { expiresAt: number }) | null {
  if (!token || token.length > 512 || key.length < MIN_KEY) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = mac(body, key);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { t?: unknown; s?: unknown; e?: unknown };
    if (typeof p.t !== 'string' || typeof p.s !== 'string' || typeof p.e !== 'number') return null;
    if (!UUID.test(p.t) || !UUID.test(p.s) || p.e < now) return null;
    return { tenantId: p.t, siteId: p.s, expiresAt: p.e };
  } catch {
    return null;
  }
}
