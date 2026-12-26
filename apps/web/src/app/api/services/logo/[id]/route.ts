import { NextResponse } from 'next/server';
import { getSignInIdentity } from '@bookone/auth';
import { isId, providerLogo } from '@/lib/marketplace';

export const dynamic = 'force-dynamic';

/** The logo a provider shows on its services: for everyone who is signed in. A new logo has a new address, so it may be kept. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bytes = isId(id) && (await getSignInIdentity()) ? await providerLogo(id) : null;
  if (!bytes) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' },
  });
}
