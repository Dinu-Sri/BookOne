import { NextResponse } from 'next/server';
import { withTenantContext } from '@bookone/db';
import { receiveCardNotice } from '@/lib/shop-cards';
import { sendOrderEmail } from '@/lib/storefront-api';
import { getWebsite } from '@/lib/storefront-sites';

export const dynamic = 'force-dynamic';

/**
 * PayHere's server says how a shopper's card payment went (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.6). No session: a notice counts only
 * with the signature of the website the order belongs to. An unknown or wrongly signed one gets the same answer as a good one. Our own
 * failure answers 500, so PayHere sends the notice again.
 */
export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > 20_000) return new NextResponse('Too large', { status: 413 });
  try {
    const raw = await req.text();
    if (raw.length > 20_000) return new NextResponse('Too large', { status: 413 });
    const paid = await receiveCardNotice(Object.fromEntries(new URLSearchParams(raw)));
    if (paid) {
      const site = await withTenantContext(paid.tenantId, () => getWebsite(paid.tenantId, paid.siteId));
      const main = site?.hosts.find((h) => h.primary && h.status === 'active');
      await sendOrderEmail({
        to: paid.order.snapshot.customer?.email ?? null,
        shopName: site?.displayName ?? '',
        orderNumber: paid.order.externalId,
        total: paid.order.total,
        currency: paid.order.currency,
        method: 'payhere',
        bankDetails: null,
        trackUrl: main ? `https://${main.host}/track` : null,
      });
    }
    return new NextResponse('OK');
  } catch (error) {
    console.error('[shops] card payment not recorded:', error instanceof Error ? error.message : error);
    return new NextResponse('Try again', { status: 500 });
  }
}
