import { NextResponse } from 'next/server';
import { getSignInIdentity, requireTenantContext } from '@bookone/auth';
import { readPartnerDocument } from '@/lib/partners';
import { hubUser } from '@/lib/partner-hub-session';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A partner document: for members of its partner (with two-factor) and BookOne operators; never public, never cached. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id) || !(await getSignInIdentity())) return new NextResponse('Not found', { status: 404 });
  let operator = false;
  try {
    const user = await requireTenantContext();
    operator = user.platformRole === 'super_admin' || user.role === 'super_admin';
  } catch {
    operator = false;
  }
  let file = null;
  if (operator) file = await readPartnerDocument(id, null);
  else {
    const user = await hubUser();
    if (user?.twoFactor) file = await readPartnerDocument(id, user.userId);
  }
  if (!file) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `inline; filename="${file.fileName.replace(/[^\w.\- ]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
