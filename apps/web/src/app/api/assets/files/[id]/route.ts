import { NextResponse } from 'next/server';
import { assetFileForDownload } from '@/app/actions/asset-media';
import { readAssetBytes } from '@/lib/asset-files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** An asset photo, file or custodian signature, only for signed-in users of its company (they are never public). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let found: Awaited<ReturnType<typeof assetFileForDownload>> = null;
  try {
    found = await assetFileForDownload(id);
  } catch {
    return NextResponse.json({ error: 'Sign in to see this file.' }, { status: 403 });
  }
  const bytes = found ? await readAssetBytes(found.tenantId, found.storageKey) : null;
  if (!found || !bytes) return NextResponse.json({ error: 'That file was not found.' }, { status: 404 });
  const download = new URL(req.url).searchParams.get('download') === '1';
  const name = found.fileName.replace(/["\\\r\n]/g, '_');
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': found.contentType,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
