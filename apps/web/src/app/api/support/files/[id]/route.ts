import { NextResponse } from 'next/server';
import { getSignInIdentity } from '@bookone/auth';
import { readTicketFile } from '@/lib/support-tickets';
import { viewerFor } from '@/lib/support-viewer';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A ticket's file: for the company's people who see the ticket, its support partner and BookOne; never public, never cached. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const file =
    UUID.test(id) && (await getSignInIdentity())
      ? await viewerFor(new URL(req.url).searchParams.get('side') ?? 'company')
          .then((v) => readTicketFile(id, v))
          .catch(() => null)
      : null;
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
