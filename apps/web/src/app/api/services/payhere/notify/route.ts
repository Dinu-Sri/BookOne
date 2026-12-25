import { NextResponse } from 'next/server';
import { bookOrderIfAuto } from '@/lib/service-books';
import { receiveGatewayNotice } from '@/lib/service-orders';

export const dynamic = 'force-dynamic';

/**
 * PayHere's server says how a payment to a provider went (docs/PARTNER_PROGRAMME_DESIGN.md 12.5). No session: a notice counts only
 * when it is signed with the secret of the provider the order belongs to. An unknown or wrongly signed one gets the same answer
 * as a good one, so nobody learns which orders exist. Our own failure answers 500, so PayHere sends the notice again.
 */
export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > 20_000) return new NextResponse('Too large', { status: 413 });
  let form: Record<string, string>;
  try {
    const raw = await req.text();
    if (raw.length > 20_000) return new NextResponse('Too large', { status: 413 });
    form = Object.fromEntries(new URLSearchParams(raw));
  } catch {
    return new NextResponse('Bad request', { status: 400 });
  }
  try {
    const paid = await receiveGatewayNotice(form);
    if (paid) await bookOrderIfAuto(paid.orderId);
    return new NextResponse('OK');
  } catch (error) {
    console.error('[marketplace] payment notice not recorded:', error instanceof Error ? error.message : error);
    return new NextResponse('Try again', { status: 500 });
  }
}
