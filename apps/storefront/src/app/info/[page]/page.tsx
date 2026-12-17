import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { openShop } from '@/lib/shop';
import { strings } from '@/templates/mobile-shop/strings';

const KEYS = ['about', 'delivery', 'returns', 'privacy', 'terms'];
type Params = Promise<{ page: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { page } = await params;
  return { title: strings().pages[page] ?? strings().notFound, alternates: { canonical: `/info/${page}` } };
}

/** About and the policies (design 5.4), as plain text: shops show no company-supplied HTML (design 5.1 safeguard 3). */
export default async function InfoPage({ params }: { params: Params }) {
  const open = await openShop();
  if (!open) return null;
  const { page } = await params;
  const text = KEYS.includes(page) ? (open.shop.pages[page] ?? '').trim() : '';
  if (!text) notFound();
  const t = strings();
  return (
    <article className="sh-narrow sh-prose">
      <h1>{t.pages[page]}</h1>
      {text.split(/\n{2,}/).map((para, i) => (
        <p key={i}>{para}</p>
      ))}
    </article>
  );
}
