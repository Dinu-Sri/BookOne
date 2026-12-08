import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { platformDb, reviewSources } from '@bookone/db';
import { getTenantInfo } from '@/app/actions/workspace';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { currentReviewExpert } from '@/lib/review-session';
import { getSourcePdf } from '@/lib/review-storage';

export const dynamic = 'force-dynamic';

async function allowed(): Promise<boolean> {
  const expert = await currentReviewExpert();
  if (expert && !expert.setupOnly && expert.status === 'active') return true;
  try {
    return isPlatformAdmin(await getTenantInfo());
  } catch {
    return false;
  }
}

/** A standard from the library: the stored PDF, or its link. Reviewers and the platform admin only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await allowed())) return new NextResponse('Sign in as a reviewer first.', { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse('Not found', { status: 404 });
  const [row] = await platformDb().select().from(reviewSources).where(eq(reviewSources.id, id)).limit(1);
  if (!row) return new NextResponse('Not found', { status: 404 });
  if (row.fileKey) {
    const bytes = await getSourcePdf(row.fileKey);
    if (bytes) {
      const name = (row.fileName ?? 'standard.pdf').replace(/[^a-zA-Z0-9._ -]/g, '_');
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${name}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  }
  if (row.url && /^https:\/\//i.test(row.url)) return NextResponse.redirect(row.url);
  return new NextResponse('The file is not available.', { status: 404 });
}
