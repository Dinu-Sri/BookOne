import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AddToCart, type BuyOption } from '@/components/add-to-cart';
import { buyables, productJsonLd, related, safeJson } from '@/lib/catalog';
import { whatsappLink } from '@/lib/links';
import { getProduct, listProducts, openShop } from '@/lib/shop';
import { CashIcon, ReturnIcon, TruckIcon } from '@/components/icons';
import { ProductGrid } from '@/templates/mobile-shop/product-card';
import { strings } from '@/templates/mobile-shop/strings';
import { str } from '@/templates/mobile-shop/theme';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const open = await openShop();
  if (!open) return {};
  const p = await getProduct(open.ctx, (await params).id);
  if (!p) return { title: strings().notFound };
  const img = p.images?.[0];
  return {
    title: p.name,
    description: (p.descriptionText ?? '').slice(0, 160) || `${p.name} at ${open.shop.displayName}`,
    alternates: { canonical: `/products/${p.id}` },
    openGraph: { title: p.name, type: 'website', ...(img ? { images: [{ url: img.url, width: img.width, height: img.height }] } : {}) },
  };
}

/** Product (design 5.4): swipeable photos, price with VAT, stock read live, options, add to cart, WhatsApp, related products. */
export default async function ProductPage({ params }: { params: Params }) {
  const open = await openShop();
  if (!open) return null;
  const { shop, ctx } = open;
  const t = strings();
  const { id } = await params;
  const [p, all] = await Promise.all([getProduct(ctx, id), listProducts(ctx)]);
  if (!p) notFound();

  const url = `https://${shop.primaryHost ?? ctx.host}/products/${p.id}`;
  const options: BuyOption[] = buyables(p).map((b) => ({ ...b, image: b.image?.url ?? null }));
  const photos = [...(p.images ?? []), ...(p.variants ?? []).flatMap((v) => v.images ?? [])].filter((img, i, list) => list.findIndex((x) => x.id === img.id) === i);
  const paragraphs = (p.descriptionText ?? '').split(/\n{2,}|\r?\n/).map((s) => s.trim()).filter(Boolean);
  const wa = whatsappLink(str(shop.settings, 'whatsappNumber'), t.whatsappProduct(p.name, url));
  const more = related(p, all);

  const cod = shop.payments.some((m) => m.method === 'cod');
  const hasReturns = Boolean(shop.pages.returns?.trim());

  return (
    <article className="sh-wrap sh-product">
      {/* Data, not a script: browsers do not run JSON-LD, so it needs no nonce. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJson(productJsonLd(p, url, shop.currency)) }} />
      <nav className="sh-crumbs" aria-label="Breadcrumb">
        <Link href="/">{t.home}</Link>
        <span aria-hidden> / </span>
        <Link href="/products">{t.shop}</Link>
        {p.categories[0] ? (
          <>
            <span aria-hidden> / </span>
            <Link href={`/products?category=${encodeURIComponent(p.categories[0].id)}`}>{p.categories[0].name}</Link>
          </>
        ) : null}
      </nav>
      <div className="sh-product-grid">
        <div className="sh-gallery" aria-label="Photos">
          {photos.length ? (
            <ul className="sh-gallery-track">
              {photos.map((img, i) => (
                <li key={img.id} id={`photo-${i + 1}`}>
                  <img src={img.url} alt={img.alt ?? p.name} width={img.width || 800} height={img.height || 800} loading={i === 0 ? 'eager' : 'lazy'} decoding="async" {...(i === 0 ? { fetchPriority: 'high' as const } : {})} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="sh-gallery-empty" aria-hidden>
              {p.name.slice(0, 1)}
            </div>
          )}
          {photos.length > 1 ? (
            <ul className="sh-thumbs" aria-label="Choose a photo">
              {photos.map((img, i) => (
                <li key={img.id}>
                  <a href={`#photo-${i + 1}`} aria-label={t.photoOf(i + 1, photos.length)}>
                    <img src={img.url} alt="" width={96} height={96} loading="lazy" decoding="async" />
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="sh-product-info">
          <div className="sh-buy-card">
            {p.brand ? <p className="sh-product-brand">{p.brand.name}</p> : null}
            <h1>{p.name}</h1>
            <AddToCart
              productName={p.name}
              href={`/products/${p.id}`}
              currency={shop.currency}
              options={options}
              optionName={p.options[0]?.name ?? null}
              whatsapp={wa}
              words={{
                choose: t.choose('{name}'),
                quantity: t.quantity,
                addToCart: t.addToCart,
                added: t.added,
                viewCart: t.viewCart,
                inStock: t.inStock,
                fewLeft: t.fewLeft(0).replace('0', '{n}'),
                outOfStock: t.outOfStock,
                backorder: t.backorder,
                vatIncluded: shop.vat.registered ? t.vatIncluded : '',
                askOnWhatsApp: t.askOnWhatsApp,
              }}
            />
            <ul className="sh-buy-notes">
              <li>
                <TruckIcon size={18} /> <span>{t.buyNotes.delivery}. {t.deliveryLine}</span>
              </li>
              {cod ? (
                <li>
                  <CashIcon size={18} /> <span>{t.buyNotes.cod}</span>
                </li>
              ) : null}
              {hasReturns ? (
                <li>
                  <ReturnIcon size={18} />{' '}
                  <span>
                    <Link href="/info/returns">{t.buyNotes.returns}</Link>
                  </span>
                </li>
              ) : null}
            </ul>
          </div>
          {paragraphs.length ? (
            <section className="sh-desc" aria-labelledby="h-desc">
              <h2 id="h-desc">{t.description}</h2>
              {paragraphs.map((text, i) => (
                <p key={i}>{text}</p>
              ))}
            </section>
          ) : null}
        </div>
      </div>
      {more.length ? (
        <section className="sh-section" aria-labelledby="h-related">
          <div className="sh-section-head">
            <h2 id="h-related">{t.related}</h2>
          </div>
          <ProductGrid products={more} currency={shop.currency} />
        </section>
      ) : null}
    </article>
  );
}
