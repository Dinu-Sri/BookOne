import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pgClient } from '@bookone/db';
import {
  CommerceError,
  priceWithVat,
  rateLimit,
  SITE_PAYMENT_LABELS,
  sitePaymentMethods,
  PAGE_KEYS,
  PAGE_LABELS,
  readPreviewToken,
  textToDoc,
  type PageKey,
  type RichDoc,
  signPreviewToken,
  type SiteDelivery,
  type SitePaymentMethod,
} from '@bookone/commerce';
import { sendAuthEmail } from '@bookone/auth';
import type { WebsiteDetail } from '@/lib/storefront-sites';

/**
 * The Storefront API (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.3 and 11; release R2c). Only BookOne's shop app calls it,
 * server to server, with one platform secret (`STOREFRONT_SERVICE_KEY`) and the address the shopper used. The address names
 * the company, website and channel through `storefront_resolve_host`, the only read across companies; everything after it
 * runs inside that company's row-level security as the website's channel.
 *
 * The API is off until the secret is set (at least 32 characters).
 */

export const STOREFRONT_API_VERSION = '1';
const MIN_KEY_LENGTH = 32;

export function storefrontApiEnabled(): boolean {
  return (process.env.STOREFRONT_SERVICE_KEY ?? '').length >= MIN_KEY_LENGTH;
}

/** The platform secret, compared in constant time. */
export function storefrontKeyOk(authorization: string | null): boolean {
  const key = process.env.STOREFRONT_SERVICE_KEY ?? '';
  if (key.length < MIN_KEY_LENGTH) return false;
  const sent = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (!sent) return false;
  const a = createHash('sha256').update(sent).digest();
  const b = createHash('sha256').update(key).digest();
  return timingSafeEqual(a, b);
}

/** A host name as `storefront_site_hosts` keeps it: lower case, no port, no trailing dot. Null when it is not a host name. */
export function normaliseHost(raw: string | null | undefined): string | null {
  const host = (raw ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host.length > 253 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return null;
  return host;
}

export type ResolvedSite = { tenantId: string; siteId: string; connectionId: string };

/**
 * A draft preview (R2d, design section 8): the shop app forwards the `?preview=` token from the link as
 * `X-Storefront-Preview`. Null when no token was sent; refused when it is expired or not BookOne's.
 */
export function previewFromHeader(raw: string | null): { tenantId: string; siteId: string } | null {
  if (!raw) return null;
  const p = readPreviewToken(raw.trim(), process.env.STOREFRONT_SERVICE_KEY ?? '', Date.now());
  if (!p) throw storefrontError('NOT_FOUND', 'This preview link has expired. Open a new one from the website editor.', 404);
  return { tenantId: p.tenantId, siteId: p.siteId };
}

/** The shop's own origin for an address: https in production; `STOREFRONT_DEV_ORIGIN` (e.g. http://{site}.localhost:3200) locally. */
export function shopOrigin(host: string): string {
  const dev = (process.env.STOREFRONT_DEV_ORIGIN ?? '').trim();
  if (dev && process.env.NODE_ENV !== 'production') return dev.replace('{site}', host.split('.')[0] ?? host).replace(/\/$/, '');
  return `https://${host}`;
}

/** A preview link for staff: the website's address with a token good for a few hours. */
export function previewLink(site: { tenantId: string; siteId: string; host: string }): string {
  const token = signPreviewToken({ tenantId: site.tenantId, siteId: site.siteId }, process.env.STOREFRONT_SERVICE_KEY ?? '', Date.now());
  return `${shopOrigin(site.host)}/?preview=${encodeURIComponent(token)}`;
}

/** The company, website and channel an address belongs to; only active addresses of live or paused websites. */
export async function resolveStorefrontHost(host: string): Promise<ResolvedSite | null> {
  const rows = await pgClient()<{ tenant_id: string; site_id: string; connection_id: string }[]>`
    SELECT tenant_id, site_id, connection_id FROM storefront_resolve_host(${host})`;
  const r = rows[0];
  return r ? { tenantId: String(r.tenant_id), siteId: String(r.site_id), connectionId: String(r.connection_id) } : null;
}

export function storefrontError(code: ConstructorParameters<typeof CommerceError>[0]['code'], message: string, httpStatus: number, retryAfter?: number): CommerceError {
  return new CommerceError({ code, message, httpStatus, retryAfter });
}

/** Limits per website and shopper (design 5.3 "Abuse"). In memory per web process, like the Commerce API's. */
export const STOREFRONT_LIMITS = {
  read: { limit: 600, windowMs: 60_000 },
  quote: { limit: 60, windowMs: 60_000 },
  checkout: { limit: 10, windowMs: 10 * 60_000 },
  checkoutPerSite: { limit: 120, windowMs: 60_000 },
  track: { limit: 20, windowMs: 10 * 60_000 },
} as const;

export function limitOrThrow(key: string, rule: { limit: number; windowMs: number }) {
  const r = rateLimit(key, rule.limit, rule.windowMs);
  if (!r.ok) throw storefrontError('RATE_LIMITED', 'Too many requests. Wait a moment and try again.', 429, r.retryAfter);
}

/**
 * Cloudflare Turnstile on the checkout button (design 5.3). Checked only when `STOREFRONT_TURNSTILE_SECRET` is set; the shop
 * app sends the widget's token. No call is made in tests.
 */
export async function turnstileOk(token: unknown, ip: string | null, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const secret = process.env.STOREFRONT_TURNSTILE_SECRET ?? '';
  if (!secret) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const form = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(8_000),
    });
    const out = (await res.json().catch(() => ({}))) as { success?: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}

/** What a shop may know about its website. No staff names, ids of other records, or settings it does not use. */
/** A website picture's public address (design section 18). */
export function siteImageUrl(mediaBase: string, id: string): string {
  return `${mediaBase}/s_${id}/${id}.webp`;
}

/** A page document with its pictures' addresses filled in, for the shop. */
export function withImageUrls(doc: RichDoc, mediaBase: string): RichDoc {
  return { v: 1, blocks: doc.blocks.map((b) => (b.type === 'img' ? { ...b, url: siteImageUrl(mediaBase, b.id) } : b)) };
}

/** A policy page (about, delivery, returns, privacy, terms) as a document: the one edited in the page editor, else its text. */
export function policyDoc(site: WebsiteDetail, key: PageKey): RichDoc | null {
  const doc = site.pages.docs?.[key];
  if (doc && doc.blocks.length) return doc;
  const text = (site.pages[key] ?? '').trim();
  return text ? textToDoc(text) : null;
}

export function publicSite(
  site: WebsiteDetail,
  shop: { currency: string; vat: { registered: boolean; ratePercent: number; onDelivery?: boolean } },
  preview = false,
  mediaBase = '',
) {
  const primary = site.hosts.find((h) => h.primary && h.status === 'active') ?? site.hosts.find((h) => h.status === 'active') ?? null;
  const locations = new Map(site.brandLocations.map((l) => [l.id, l.name]));
  const pages: Record<string, string> = {};
  for (const k of PAGE_KEYS) pages[k] = site.pages[k] ?? '';
  return {
    apiVersion: STOREFRONT_API_VERSION,
    name: site.siteName,
    displayName: site.displayName,
    status: site.status === 'live' ? 'open' : 'closed_for_now',
    /** True when staff opened it with a preview link: the shop shows everything, marked as a preview, and takes no orders. */
    preview: preview && site.status !== 'live',
    templateId: site.templateId,
    settings: site.settings,
    /** The home page photo's address, when one is uploaded (design section 18). */
    heroImageUrl: typeof site.settings.heroImage === 'string' && site.settings.heroImage && mediaBase ? siteImageUrl(mediaBase, site.settings.heroImage) : null,
    /** The logo for the top bar and the browser icon, when uploaded; without an icon the shop draws its first letter. */
    logoUrl: typeof site.settings.logoImage === 'string' && site.settings.logoImage && mediaBase ? siteImageUrl(mediaBase, site.settings.logoImage) : null,
    faviconUrl: typeof site.settings.faviconImage === 'string' && site.settings.faviconImage && mediaBase ? siteImageUrl(mediaBase, site.settings.faviconImage) : null,
    pages,
    /** The website's own pages to link: published ones, and drafts too in a staff preview. */
    pageLinks: site.ownPages
      .filter((p) => p.status === 'published' || (preview && site.status !== 'live'))
      .filter((p) => p.placement !== 'none')
      .map((p) => ({ title: p.title, slug: p.slug, placement: p.placement, draft: p.status === 'draft' })),
    policyTitles: Object.fromEntries(PAGE_KEYS.map((k) => [k, PAGE_LABELS[k]])),
    contact: { phone: site.pages.contactPhone || null, email: site.pages.contactEmail || null, address: site.pages.contactAddress || null },
    brand: { name: site.brand.name },
    primaryHost: primary?.host ?? null,
    currency: shop.currency,
    vat: shop.vat,
    delivery: site.delivery.rules.map((r) =>
      r.kind === 'pickup' ? { ...r, locationName: locations.get(r.locationId) ?? null } : r,
    ),
    payments: sitePaymentMethods(site.delivery).map((m) => ({ method: m, label: SITE_PAYMENT_LABELS[m] })),
  };
}

/** Adds "price with VAT included" beside each catalogue price, so the shop never works VAT out itself. */
export function withShopPrices<T>(data: T, vat: { registered: boolean; ratePercent: number }): T {
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return void node.forEach(visit);
    const o = node as Record<string, unknown>;
    const price = o.price as { price?: string; compareAtPrice?: string | null } | undefined;
    if (price && typeof price === 'object' && typeof price.price === 'string') {
      Object.assign(price, {
        priceWithVat: priceWithVat(price.price, vat),
        compareAtPriceWithVat: price.compareAtPrice ? priceWithVat(price.compareAtPrice, vat) : null,
      });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') visit(v);
  };
  visit(data);
  return data;
}

/** The shop's confirmation email, sent only when the shopper gave an address. Never fails the order. */
export async function sendOrderEmail(args: {
  to: string | null;
  shopName: string;
  orderNumber: string;
  total: string;
  currency: string;
  method: SitePaymentMethod;
  bankDetails: string | null;
  trackUrl: string | null;
}) {
  if (!args.to) return;
  const lines = [
    `Thank you for your order from ${args.shopName}.`,
    '',
    `Order number: ${args.orderNumber}`,
    `Total: ${args.currency} ${args.total}`,
    `Payment: ${SITE_PAYMENT_LABELS[args.method]}`,
  ];
  if (args.method === 'bank_transfer' && args.bankDetails) {
    lines.push('', 'Please pay by bank transfer to:', args.bankDetails, `Quote ${args.orderNumber} as the reference.`);
  }
  lines.push('', `${args.shopName} will confirm your order soon.`);
  if (args.trackUrl) lines.push(`Track it at ${args.trackUrl} with your order number and phone number.`);
  await sendAuthEmail({ to: args.to, subject: `${args.shopName}: order ${args.orderNumber}`, text: lines.join('\n') }).catch((e: unknown) => {
    console.warn('[storefront] order email not sent', args.orderNumber, e instanceof Error ? e.message : e);
  });
}

/** Delivery settings as the service needs them. */
export function siteForService(site: WebsiteDetail): { id: string; name: string; delivery: SiteDelivery } {
  return { id: site.id, name: site.siteName, delivery: site.delivery };
}
