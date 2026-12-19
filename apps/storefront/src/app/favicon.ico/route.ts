import { loadShop } from '@/lib/shop';

export const dynamic = 'force-dynamic';

/** Browsers and search engines also ask for /favicon.ico: send them to the uploaded icon, or the drawn default. */
export async function GET(req: Request) {
  const state = await loadShop();
  const uploaded = state.kind === 'open' || state.kind === 'closed' ? state.shop.faviconUrl : null;
  const to = uploaded || new URL('/favicon.svg', req.url).pathname;
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'public, max-age=300' } });
}
