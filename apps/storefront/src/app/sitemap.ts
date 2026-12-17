import type { MetadataRoute } from 'next';
import { sellable } from '@/lib/catalog';
import { listProducts, loadShop } from '@/lib/shop';

export const dynamic = 'force-dynamic';

/** sitemap.xml at the primary address (design 5.4): home, the shop, each product and the policy pages. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const state = await loadShop();
  if (state.kind !== 'open' || state.shop.preview || !state.shop.primaryHost) return [];
  const base = `https://${state.shop.primaryHost}`;
  const products = (await listProducts(state.ctx)).filter(sellable);
  const pages = Object.entries(state.shop.pages).filter(([, text]) => text.trim()).map(([k]) => k);
  return [
    { url: `${base}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/products`, changeFrequency: 'daily', priority: 0.8 },
    ...products.map((p) => ({ url: `${base}/products/${p.id}`, lastModified: p.updatedAt, changeFrequency: 'weekly' as const, priority: 0.7 })),
    ...pages.map((k) => ({ url: `${base}/info/${k}`, changeFrequency: 'monthly' as const, priority: 0.3 })),
    { url: `${base}/contact`, changeFrequency: 'monthly', priority: 0.3 },
  ];
}
