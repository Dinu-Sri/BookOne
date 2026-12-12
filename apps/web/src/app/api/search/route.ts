import { NextResponse } from 'next/server';
import { searchDocsHits } from '@/lib/docs-search';

/**
 * Fast in-process docs search (Fumadocs-compatible hit shape).
 * Avoids Orama init issues on our stack; plenty fast for MDX doc set. The index lives in lib/docs-search.ts.
 */
export function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('query') ?? searchParams.get('q') ?? '';
  return NextResponse.json(searchDocsHits(query, 24));
}
