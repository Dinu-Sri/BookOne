import { loadShop } from '@/lib/shop';
import { letterIconSvg } from '@/lib/letter-icon';

export const dynamic = 'force-dynamic';

/** The default browser icon: the shop's first letter on its main colour (used until the owner uploads one). */
export async function GET() {
  const state = await loadShop();
  const shop = state.kind === 'open' || state.kind === 'closed' ? state.shop : null;
  const color = shop && typeof shop.settings.primaryColor === 'string' ? shop.settings.primaryColor : '#1f5fbf';
  const svg = letterIconSvg(shop?.displayName ?? 'Shop', color);
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
