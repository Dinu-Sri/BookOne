import type { MetadataRoute } from 'next';
import { loadShop } from '@/lib/shop';

export const dynamic = 'force-dynamic';

/** robots.txt (design 5.4): open shops let search engines in; previews, closed and unknown addresses do not. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const state = await loadShop();
  if (state.kind !== 'open' || state.shop.preview || !state.shop.primaryHost) return { rules: { userAgent: '*', disallow: '/' } };
  const base = `https://${state.shop.primaryHost}`;
  return { rules: { userAgent: '*', allow: '/', disallow: ['/cart', '/checkout', '/track'] }, sitemap: `${base}/sitemap.xml`, host: base };
}
