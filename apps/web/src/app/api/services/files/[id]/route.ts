import { NextResponse } from 'next/server';
import { getSignInIdentity } from '@bookone/auth';
import { readServiceFile } from '@/lib/service-orders';
import { orderViewerFor } from '@/lib/support-viewer';

export const dynamic = 'force-dynamic';

/** A file of a marketplace order: for the two sides that see the order, and for BookOne where it may; never public, never cached. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const file = (await getSignInIdentity())
    ? await orderViewerFor(new URL(req.url).searchParams.get('side') ?? 'customer')
        .then((v) => readServiceFile(id, v))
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
