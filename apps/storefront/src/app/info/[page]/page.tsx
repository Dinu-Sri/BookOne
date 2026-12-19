import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPage, openShop } from '@/lib/shop';
import { PageView } from '@/templates/mobile-shop/page-view';
import { strings } from '@/templates/mobile-shop/strings';

const KEYS = ['about', 'delivery', 'returns', 'privacy', 'terms'];
type Params = Promise<{ page: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { page } = await params;
  return { title: strings().pages[page] ?? strings().notFound, alternates: { canonical: `/info/${page}` } };
}

/**
 * About and the policies (design 5.4), drawn from their page document (design section 18): headings, lists, links, pictures
 * and tables, never HTML. A policy written before section 18 comes as paragraphs.
 */
export default async function InfoPage({ params }: { params: Params }) {
  const open = await openShop();
  if (!open) return null;
  const { page } = await params;
  if (!KEYS.includes(page)) notFound();
  const doc = await getPage(open.ctx, page);
  if (!doc) notFound();
  return <PageView page={doc} shop={open.shop} />;
}
