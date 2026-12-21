import { NextResponse } from 'next/server';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import { payoutBankFile } from '@/lib/partner-payouts';
import { writePartnerAudit } from '@/lib/partners';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The bank file of an approved payout run (bank account numbers in clear): BookOne operators only; recorded on the run. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse('Not found', { status: 404 });
  let operatorId: string;
  try {
    const user = await requireTenantContext();
    if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') return new NextResponse('Not found', { status: 404 });
    operatorId = (await authUserIdForEmail(user.email)) ?? `user:${user.id}`;
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }
  try {
    const file = await payoutBankFile(id, operatorId);
    await writePartnerAudit({ actorUserId: operatorId, action: 'partner.payout_bank_file', summary: `Bank file of payout run ${id.slice(0, 8)} downloaded` }).catch(() => undefined);
    return new NextResponse(file.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return new NextResponse(error instanceof Error ? error.message : 'Not found', { status: 409 });
  }
}
