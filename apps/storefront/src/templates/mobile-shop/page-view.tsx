import Link from 'next/link';
import type { RichDoc, Shop, ShopPage } from '@/lib/types';
import { RichDocView } from './rich-doc';
import { strings } from './strings';

/** The first paragraph's words, for search engines' description of an own page. */
export function pageDescription(doc: RichDoc): string {
  for (const b of doc.blocks ?? []) {
    if (b.type === 'p') return b.runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  return '';
}

/** A page of the website: a title band, the page, and the other pages beside it on a computer. */
export function PageView({ page, shop }: { page: ShopPage; shop: Shop }) {
  const t = strings();
  const policies = Object.entries(shop.pages)
    .filter(([, text]) => text.trim())
    .map(([key]) => ({ href: `/info/${key}`, title: t.pages[key] ?? key }));
  const own = (shop.pageLinks ?? []).map((p) => ({ href: `/pages/${p.slug}`, title: p.title }));
  const here = page.kind === 'policy' ? `/info/${page.slug}` : `/pages/${page.slug}`;
  const others = [...own, ...policies];
  return (
    <div className="sh-page">
      <header className="sh-page-head">
        <div className="sh-wrap">
          <nav className="sh-crumbs" aria-label="Breadcrumb">
            <Link href="/">{t.home}</Link>
            <span aria-hidden> / </span>
            <span>{page.title}</span>
          </nav>
          <h1>{page.title}</h1>
          {page.draft ? <p className="sh-draft">{t.draftPage}</p> : null}
        </div>
      </header>
      <div className="sh-wrap sh-page-body">
        <article className="sh-page-article">
          <RichDocView doc={page.doc} />
        </article>
        {others.length > 1 ? (
          <aside className="sh-page-side" aria-label={t.morePages}>
            <p className="sh-page-side-title">{t.morePages}</p>
            <ul>
              {others.map((o) => (
                <li key={o.href}>
                  <Link href={o.href} aria-current={o.href === here ? 'page' : undefined}>
                    {o.title}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/contact">{t.contact}</Link>
              </li>
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
