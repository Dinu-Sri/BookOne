import { NextResponse } from 'next/server';
import { partnerStatementCsv } from '@/lib/partner-payouts';
import { hubUser } from '@/lib/partner-hub-session';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A partner's monthly commission statement (CSV): members who can see money, with two-factor; never cached. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const partnerId = url.searchParams.get('partner') ?? '';
  const month = url.searchParams.get('month') ?? '';
  if (!UUID.test(partnerId) || !/^\d{4}-\d{2}$/.test(month)) return new NextResponse('Not found', { status: 404 });
  const user = await hubUser();
  if (!user?.twoFactor) return new NextResponse('Not found', { status: 404 });
  try {
    const file = await partnerStatementCsv(partnerId, user.userId, month);
    return new NextResponse(file.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }
}
