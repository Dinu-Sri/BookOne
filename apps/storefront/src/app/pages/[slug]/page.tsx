import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPage, openShop } from '@/lib/shop';
import { PageView, pageDescription } from '@/templates/mobile-shop/page-view';
import { strings } from '@/templates/mobile-shop/strings';

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const open = await openShop();
  const { slug } = await params;
  const page = open ? await getPage(open.ctx, slug) : null;
  if (!page || page.kind !== 'own') return { title: strings().notFound };
  return {
    title: page.title,
    description: pageDescription(page.doc) || undefined,
    alternates: { canonical: `/pages/${page.slug}` },
    ...(page.draft ? { robots: { index: false, follow: false } } : {}),
  };
}

/** One of the website's own pages (design section 18): a size guide, an FAQ, the brand's story. */
export default async function OwnPage({ params }: { params: Params }) {
  const open = await openShop();
  if (!open) return null;
  const { slug } = await params;
  const page = await getPage(open.ctx, slug);
  if (!page || page.kind !== 'own') notFound();
  return <PageView page={page} shop={open.shop} />;
}
