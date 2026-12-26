import { NextRequest, NextResponse } from 'next/server';
import { tenantAccessState, withTenantContext } from '@bookone/db';
import { ALL_INCLUDES, PAGE_KEYS, PAGE_LABELS, CommerceError, SITE_CARD_METHOD, commerceErrorBody, readCart, readCheckout, type CommerceActor, type CommerceService } from '@bookone/commerce';
import { makeCommerceService } from '@/lib/commerce-runtime';
import { publicOrigin } from '@/lib/public-origin';
import { cardCheckout } from '@/lib/shop-cards';
import { getWebsite, sitePageBySlug, type WebsiteDetail } from '@/lib/storefront-sites';
import {
  limitOrThrow,
  normaliseHost,
  policyDoc,
  previewFromHeader,
  publicSite,
  resolveStorefrontHost,
  sendOrderEmail,
  shopOrigin,
  siteForService,
  STOREFRONT_LIMITS,
  storefrontApiEnabled,
  storefrontError,
  storefrontKeyOk,
  turnstileOk,
  withImageUrls,
  withShopPrices,
} from '@/lib/storefront-api';

/**
 * Storefront API v1 (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.3, 5.5; docs/STOREFRONT_API.md). Called only by BookOne's shop app,
 * server to server: `Authorization: Bearer <STOREFRONT_SERVICE_KEY>`, `X-Storefront-Host: <the address the shopper used>` and
 * `X-Storefront-Client-Ip: <the shopper's IP>` for rate limits.
 *
 *   GET  site                 the website: name, design settings, pages, delivery choices, ways to pay
 *   GET  products             products on sale (cursor, limit, categoryId, brandId, q), prices with VAT included
 *   GET  products/{id}        one product
 *   GET  categories           categories on the website
 *   GET  pages/{slug}         one page: a policy (about, delivery, returns, privacy, terms) or an own page, as a page
 *                             document (design section 18); an own page in draft only in a staff preview
 *   POST quote                BookOne's price for a cart and a delivery choice
 *   POST checkout             places the order (201); a repeated checkout id returns the first order (200)
 *   POST track                "Track my order": order number and phone number
 *
 * `X-Storefront-Preview: <token>` (R2d) opens a draft or paused website from a staff preview link, at one of its own
 * addresses. A preview can read but not order: checkout needs a live website.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(data: unknown, status = 200, extra?: Record<string, string>) {
  return NextResponse.json(data, { status, headers: { ...NO_STORE, ...extra } });
}

function failure(err: unknown) {
  if (err instanceof CommerceError) {
    const headers: Record<string, string> = {};
    if (err.retryAfter) headers['Retry-After'] = String(err.retryAfter);
    return json(commerceErrorBody(err), err.httpStatus, headers);
  }
  console.error('[storefront-api]', err instanceof Error ? err.message : err);
  return json({ ok: false, code: 'UNSUPPORTED', error: 'The shop could not do this just now. Try again.' }, 500);
}

async function body(req: NextRequest): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 64_000) throw storefrontError('VALIDATION', 'The request is too large.', 413);
  try {
    const parsed = JSON.parse(text || '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw storefrontError('VALIDATION', 'The request is not JSON.', 400);
  }
}

type Ctx = { req: NextRequest; route: string; ip: string; host: string; site: WebsiteDetail; service: CommerceService; actor: CommerceActor; tenantId: string; preview: boolean };

async function handle(req: NextRequest, params: Promise<{ path: string[] }>, method: 'GET' | 'POST') {
  try {
    if (!storefrontApiEnabled()) throw storefrontError('UNSUPPORTED', 'The Storefront API is off on this server.', 503);
    if (!storefrontKeyOk(req.headers.get('authorization'))) throw storefrontError('UNAUTHENTICATED', 'The storefront key is missing or wrong.', 401);
    const host = normaliseHost(req.headers.get('x-storefront-host'));
    if (!host) throw storefrontError('VALIDATION', 'X-Storefront-Host must be the address the shopper used.', 400);
    const ip = (req.headers.get('x-storefront-client-ip') ?? '').trim().slice(0, 64) || 'unknown';
    const route = (await params).path.map((p) => decodeURIComponent(p)).join('/');

    // A staff preview names its company and website in a signed token. Otherwise the address does, through
    // storefront_resolve_host, the only read across companies.
    const preview = previewFromHeader(req.headers.get('x-storefront-preview'));
    const resolved = preview ? { ...preview, connectionId: null } : await resolveStorefrontHost(host);
    if (!resolved) throw storefrontError('NOT_FOUND', 'There is no shop at this address.', 404);
    limitOrThrow(`sf:read:${resolved.siteId}:${ip}`, STOREFRONT_LIMITS.read);

    return await withTenantContext(resolved.tenantId, async () => {
      const found = await getWebsite(resolved.tenantId, resolved.siteId);
      if (!found) throw storefrontError('NOT_FOUND', 'There is no shop at this address.', 404);
      // The access gate (PARTNER_PROGRAMME_DESIGN.md 6.10): a read-only or suspended company's shop shows as paused
      // ("Back soon") and takes no orders; its connection is read-only anyway.
      const blocked = (await tenantAccessState(resolved.tenantId)) !== 'full';
      const site = blocked && found.status === 'live' ? { ...found, status: 'paused' as const } : found;
      if (preview) {
        // Only at one of the website's own addresses, and never a closed website.
        if (site.status === 'closed' || !site.hosts.some((h) => h.host === host && h.status !== 'removed')) {
          throw storefrontError('NOT_FOUND', 'There is no shop at this address.', 404);
        }
      } else if (site.connection.id !== resolved.connectionId) {
        throw storefrontError('NOT_FOUND', 'There is no shop at this address.', 404);
      }
      const service = await makeCommerceService();
      const actor = await service.siteActor(resolved.tenantId, site.connection.id);
      const ctx: Ctx = { req, route, ip, host, site, service, actor, tenantId: resolved.tenantId, preview: Boolean(preview) };
      return method === 'GET' ? await get(ctx) : await post(ctx);
    });
  } catch (err) {
    return failure(err);
  }
}

async function mediaBase(tenantId: string): Promise<string> {
  const origin = await publicOrigin().catch(() => process.env.AUTH_URL ?? '');
  return `${origin.replace(/\/$/, '')}/api/commerce/media/${tenantId}`;
}

async function get({ req, route, site, service, actor, tenantId, preview }: Ctx) {
  const q = req.nextUrl.searchParams;
  if (route === 'site') {
    return json({ ok: true, site: publicSite(site, await service.siteShopInfo(actor), preview, await mediaBase(tenantId)) });
  }
  if (route === 'products') {
    const { vat } = await service.siteShopInfo(actor);
    const page = await service.catalogProducts(actor, {
      cursor: q.get('cursor'),
      limit: q.get('limit') ? Math.min(48, Math.max(1, Number(q.get('limit')) || 24)) : 24,
      status: 'active',
      categoryId: q.get('categoryId'),
      brandId: q.get('brandId'),
      q: q.get('q'),
      include: ALL_INCLUDES,
      scope: 'published',
      mediaBase: await mediaBase(tenantId),
    });
    return json({ ok: true, ...withShopPrices(page, vat) });
  }
  if (route.startsWith('products/')) {
    const id = route.slice('products/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw storefrontError('NOT_FOUND', 'This product is not sold here.', 404);
    const { vat } = await service.siteShopInfo(actor);
    const product = await service.catalogProduct(actor, { id }, ALL_INCLUDES, await mediaBase(tenantId), 'published');
    return json({ ok: true, product: withShopPrices(product, vat) });
  }
  if (route.startsWith('pages/')) {
    const slug = route.slice('pages/'.length);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) throw storefrontError('NOT_FOUND', 'This page was not found.', 404);
    const base = await mediaBase(tenantId);
    if ((PAGE_KEYS as readonly string[]).includes(slug)) {
      const key = slug as (typeof PAGE_KEYS)[number];
      const doc = policyDoc(site, key);
      if (!doc) throw storefrontError('NOT_FOUND', 'This page was not found.', 404);
      return json({ ok: true, page: { kind: 'policy', slug, title: PAGE_LABELS[key], doc: withImageUrls(doc, base), draft: false } });
    }
    const page = await sitePageBySlug(tenantId, site.id, slug, preview && site.status !== 'live');
    if (!page) throw storefrontError('NOT_FOUND', 'This page was not found.', 404);
    return json({ ok: true, page: { kind: 'own', slug: page.slug, title: page.title, doc: withImageUrls(page.body, base), draft: page.status === 'draft', updatedAt: page.updatedAt } });
  }
  if (route === 'categories') {
    return json({ ok: true, ...(await service.catalogCategories(actor, q.get('cursor'), 100)) });
  }
  throw storefrontError('NOT_FOUND', 'Unknown storefront route.', 404);
}

async function post({ req, route, ip, host, site, service, actor, tenantId }: Ctx) {
  if (route === 'quote') {
    limitOrThrow(`sf:quote:${site.id}:${ip}`, STOREFRONT_LIMITS.quote);
    const b = await body(req);
    const cart = readCart(b.lines);
    if (!cart.ok) throw storefrontError('VALIDATION', cart.message, 422);
    const quoted = await service.quoteSiteCart(actor, cart.lines, site.delivery, {
      ruleId: typeof b.deliveryRuleId === 'string' ? b.deliveryRuleId : '',
      district: typeof b.district === 'string' ? b.district : null,
    });
    return quoted.ok
      ? json({ ok: true, quote: quoted.quote })
      : json({ ok: false, code: 'VALIDATION', quoteRefusal: quoted.code, error: quoted.message }, 422);
  }

  if (route === 'checkout') {
    if (site.status !== 'live') throw storefrontError('INBOUND_PAUSED', 'This shop is closed for now. Please come back soon.', 409);
    limitOrThrow(`sf:checkout:${site.id}:${ip}`, STOREFRONT_LIMITS.checkout);
    limitOrThrow(`sf:checkout:${site.id}`, STOREFRONT_LIMITS.checkoutPerSite);
    const b = await body(req);
    const read = readCheckout(b, { delivery: site.delivery });
    if (!read.ok) return json({ ok: false, code: 'VALIDATION', error: read.message ?? 'Check the marked fields.', fields: read.errors }, 422);
    // A card order goes on to PayHere's page; the browser posts what BookOne signed (design 5.6).
    const withPay = async (receipt: Record<string, unknown>) => {
      const out = withBank(receipt, site);
      if (read.checkout.payment !== SITE_CARD_METHOD) return out;
      const order = await service.siteOrder(actor, String(receipt.orderNumber));
      const bookOne = (await publicOrigin().catch(() => process.env.AUTH_URL ?? '')).replace(/\/$/, '');
      return { ...out, pay: order ? await cardCheckout(site.id, order, read.checkout, { shop: shopOrigin(host), bookOne }) : null };
    };
    if (!(await turnstileOk(b.turnstileToken, ip === 'unknown' ? null : ip))) {
      // A repeated tap reuses a one-time robot check: give back the order it already made.
      const again = await service.siteReceiptFor(actor, site.id, read.checkout.checkoutId);
      if (again) return json(await withPay(again));
      throw storefrontError('FORBIDDEN', 'Please confirm you are not a robot, then place the order again.', 403);
    }
    const receipt = (await service.placeSiteOrder(actor, { site: siteForService(site), checkout: read.checkout })) as Record<string, unknown>;
    // A card order's email goes out once its money is confirmed (api/shops/payhere/notify).
    if (!receipt.replayed && read.checkout.payment !== SITE_CARD_METHOD) {
      const primary = site.hosts.find((h) => h.primary && h.status === 'active');
      await sendOrderEmail({
        to: read.checkout.customer.email,
        shopName: site.displayName,
        orderNumber: String(receipt.orderNumber),
        total: String((receipt.quote as { total?: string } | undefined)?.total ?? ''),
        currency: String((receipt.quote as { currency?: string } | undefined)?.currency ?? 'LKR'),
        method: read.checkout.payment,
        bankDetails: site.brand.bankDetails,
        trackUrl: primary ? `https://${primary.host}/track` : null,
      });
    }
    return json(await withPay(receipt), receipt.replayed ? 200 : 201);
  }

  if (route === 'track') {
    limitOrThrow(`sf:track:${site.id}:${ip}`, STOREFRONT_LIMITS.track);
    const b = await body(req);
    const order = await service.trackSiteOrder(actor, String(b.orderNumber ?? '').slice(0, 40), String(b.phone ?? '').slice(0, 20));
    return json({ ok: true, order });
  }
  throw storefrontError('NOT_FOUND', 'Unknown storefront route.', 404);
}

/** Bank transfer orders show the brand's bank details and the order number to quote (design 5.5 step 6). */
function withBank(receipt: Record<string, unknown>, site: WebsiteDetail) {
  const method = (receipt.payment as { method?: string } | undefined)?.method;
  return { ...receipt, bankDetails: method === 'bank_transfer' ? site.brand.bankDetails : null };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, ctx.params, 'GET');
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return handle(req, ctx.params, 'POST');
}
