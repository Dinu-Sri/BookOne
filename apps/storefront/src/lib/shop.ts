import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { apiGet, type CallContext } from './api';
import { clientIp, mainAddress, shopHost } from './host';
import { looksLikeToken, previewCookieName } from './preview';
import type { Category, Product, Shop, ShopPage } from './types';

/** This request's address, shopper IP and staff preview token. */
export const callContext = cache(async (): Promise<CallContext | null> => {
  const h = await headers();
  const host = shopHost(h.get('x-forwarded-host') ?? h.get('host'), process.env);
  if (!host) return null;
  const jar = await cookies();
  const token = jar.get(previewCookieName(process.env.NODE_ENV === 'production'))?.value ?? null;
  return { host, ip: clientIp((n) => h.get(n)), preview: looksLikeToken(token) ? token : null };
});

export type ShopState =
  | { kind: 'open'; shop: Shop; ctx: CallContext }
  | { kind: 'closed'; shop: Shop; ctx: CallContext }
  | { kind: 'missing'; reason: 'no_shop' | 'expired_preview' }
  | { kind: 'down' };

/** The website at this address, once per request. */
export const loadShop = cache(async (): Promise<ShopState> => {
  let ctx = await callContext();
  if (!ctx) return { kind: 'missing', reason: 'no_shop' };
  let r = await apiGet<{ site: Shop }>(ctx, 'site');
  if (!r.ok && r.status === 404 && ctx.preview) {
    // An old preview link: show the website as everyone sees it, if it is open.
    ctx = { ...ctx, preview: null };
    r = await apiGet<{ site: Shop }>(ctx, 'site');
    if (!r.ok && r.status === 404) return { kind: 'missing', reason: 'expired_preview' };
  }
  if (!r.ok) return r.status === 404 ? { kind: 'missing', reason: 'no_shop' } : { kind: 'down' };
  const shop = r.site;
  return shop.status === 'open' || shop.preview ? { kind: 'open', shop, ctx } : { kind: 'closed', shop, ctx };
});

/**
 * Another address of the same shop leads to its main one. The website is read again uncached first: two copies cached just before a
 * change of the main address could otherwise send a shopper back and forth.
 */
export async function leadToMainAddress(state: ShopState): Promise<string | null> {
  if (state.kind !== 'open' && state.kind !== 'closed') return null;
  const path = (await headers()).get('x-shop-path');
  const opts = { production: process.env.NODE_ENV === 'production', preview: Boolean(state.ctx.preview) };
  if (!mainAddress(state.ctx.host, state.shop.primaryHost, path, opts)) return null;
  const now = await apiGet<{ site: Shop }>(state.ctx, 'site', { live: true });
  return now.ok ? mainAddress(state.ctx.host, now.site.primaryHost, path, opts) : null;
}

const PAGE = 48;
const MAX_PAGES = 10;

/**
 * Every product on sale, or every match for a search (up to 480). Shops in this phase are small enough to list whole, which
 * keeps sort and filters exact; the list is cached for a minute.
 */
export const listProducts = cache(async (ctx: CallContext, q: string | null = null): Promise<Product[]> => {
  const out: Product[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const params = new URLSearchParams({ limit: String(PAGE) });
    if (cursor) params.set('cursor', cursor);
    if (q) params.set('q', q);
    const r = await apiGet<{ items: Product[]; nextCursor: string | null }>(ctx, `products?${params.toString()}`);
    if (!r.ok) break;
    out.push(...r.items);
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return out;
});

/** One product, with stock read live (design 5.3: stock on the product page is never cached). */
export async function getProduct(ctx: CallContext, id: string): Promise<Product | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = await apiGet<{ product: Product }>(ctx, `products/${id}`, { live: true });
  return r.ok ? r.product : null;
}

export const listCategories = cache(async (ctx: CallContext): Promise<Category[]> => {
  const r = await apiGet<{ items: (Category & { status?: string })[] }>(ctx, 'categories');
  return r.ok ? r.items.filter((c) => c.status !== 'archived') : [];
});

/** For pages: the open website and how to call the API for it, or null (the layout then shows the notice). */
export async function openShop(): Promise<{ shop: Shop; ctx: CallContext } | null> {
  const state = await loadShop();
  return state.kind === 'open' ? { shop: state.shop, ctx: state.ctx } : null;
}

/** One page of the website (a policy or an own page, design section 18), or null when there is none at this address. */
export const getPage = cache(async (ctx: CallContext, slug: string): Promise<ShopPage | null> => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return null;
  const r = await apiGet<{ page: ShopPage }>(ctx, `pages/${slug}`);
  return r.ok ? r.page : null;
});
