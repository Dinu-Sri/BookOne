import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowIcon, CashIcon, ChatIcon, ReturnIcon, ShieldIcon, StoreIcon, TruckIcon, BankIcon } from '@/components/icons';
import { facets, filterProducts } from '@/lib/catalog';
import { whatsappLink } from '@/lib/links';
import { formatMoney } from '@/lib/money';
import { listProducts, openShop } from '@/lib/shop';
import type { Product, Shop } from '@/lib/types';
import { ProductGrid } from '@/templates/mobile-shop/product-card';
import { strings } from '@/templates/mobile-shop/strings';
import { bool, num, str } from '@/templates/mobile-shop/theme';

type Benefit = { icon: ReactNode; title: string; note: string };

/** The three benefit lines (design section 18): the owner's words, else what the website's delivery and payment say. */
function benefits(shop: Shop, hasWhatsapp: boolean): Benefit[] {
  const t = strings();
  const s = shop.settings;
  const pickupOnly = shop.delivery.length > 0 && shop.delivery.every((d) => d.kind === 'pickup');
  const free = shop.delivery.find((d) => d.kind === 'free_above');
  const cod = shop.payments.some((p) => p.method === 'cod');
  const auto: Benefit[] = [
    pickupOnly
      ? { icon: <StoreIcon />, title: t.benefitPickup, note: t.benefitDeliveryNote }
      : { icon: <TruckIcon />, title: t.benefitDelivery, note: free && free.kind === 'free_above' ? t.freeDeliveryFrom(formatMoney(free.freeFrom, shop.currency)) : t.benefitDeliveryNote },
    cod ? { icon: <CashIcon />, title: t.benefitCod, note: t.benefitCodNote } : { icon: <BankIcon />, title: t.benefitTransfer, note: t.benefitTransferNote },
    shop.pages.returns?.trim()
      ? { icon: <ReturnIcon />, title: t.benefitReturns, note: t.benefitReturnsNote }
      : hasWhatsapp
        ? { icon: <ChatIcon />, title: t.benefitHelp, note: t.benefitHelpNote }
        : { icon: <ShieldIcon />, title: t.benefitNote, note: t.secure },
  ];
  return auto.map((b, i) => {
    const own = str(s, `benefit${i + 1}`);
    return own ? { ...b, title: own, note: '' } : b;
  });
}

/** Photos for the hero when the owner uploaded none: the first products' photos. */
function productPhotos(list: Product[], n: number): { url: string; alt: string }[] {
  const out: { url: string; alt: string }[] = [];
  for (const p of list) {
    const img = p.images?.[0] ?? p.variants?.find((v) => v.images?.length)?.images?.[0];
    if (img) out.push({ url: img.url, alt: img.alt ?? p.name });
    if (out.length >= n) break;
  }
  return out;
}

/**
 * Home (design 5.4, second look in section 18): hero, benefits, shop by category, featured products, a promise band, new
 * arrivals and a closing call to order.
 */
export default async function HomePage() {
  const open = await openShop();
  if (!open) return null;
  const { shop, ctx } = open;
  const t = strings();
  const s = shop.settings;
  const all = await listProducts(ctx);
  const n = num(s, 'productsPerSection', 8, 4, 24);
  const byName = filterProducts(all, { sort: 'name', inStockOnly: true });
  const featured = (byName.length ? byName : filterProducts(all, { sort: 'name' })).slice(0, n);
  const fresh = filterProducts(all, { sort: 'new' }).slice(0, n);
  const { categories } = facets(all);
  const title = str(s, 'heroTitle') || shop.displayName;
  const subtitle = str(s, 'heroSubtitle') || t.heroSubtitleDefault;
  const style = ['split', 'banner', 'simple'].includes(str(s, 'heroStyle')) ? str(s, 'heroStyle') : 'split';
  const wa = whatsappLink(str(s, 'whatsappNumber'), t.whatsappHello(shop.displayName));
  const photos = shop.heroImageUrl ? [{ url: shop.heroImageUrl, alt: '' }] : productPhotos(filterProducts(all, { sort: 'name' }), 4);
  const cod = shop.payments.some((p) => p.method === 'cod');
  const promise = str(s, 'promiseText') || t.promiseDefault(cod);
  const sellable = filterProducts(all, {});

  // A category tile shows the photo of its first product.
  const tiles = categories
    .map((c) => {
      const first = sellable.find((p) => p.categories.some((x) => x.id === c.id) && (p.images?.length || p.variants?.some((v) => v.images?.length)));
      const img = first ? (first.images?.[0] ?? first.variants?.find((v) => v.images?.length)?.images?.[0] ?? null) : null;
      return { ...c, img };
    })
    .slice(0, 8);

  const collage = !shop.heroImageUrl && photos.length >= 4;
  const heroPhoto = style === 'banner' && photos[0] ? photos[0].url : null;

  return (
    <>
      <section
        className={`sh-hero sh-hero-${style}${heroPhoto ? ' has-photo' : ''}`}
        style={heroPhoto ? { backgroundImage: `url("${heroPhoto.replace(/"/g, '%22')}")` } : undefined}
        aria-labelledby="h-hero"
      >
        <div className="sh-wrap sh-hero-in">
          <div className="sh-hero-text">
            <h1 id="h-hero">{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
            <div className="sh-hero-actions">
              <Link className="sh-btn sh-btn-lg sh-hero-cta" href="/products">
                {str(s, 'heroButton') || t.shop} <ArrowIcon size={18} />
              </Link>
              {wa ? (
                <a className="sh-btn sh-btn-lg sh-btn-ghost" href={wa} target="_blank" rel="noopener noreferrer">
                  <ChatIcon size={18} /> {t.whatsapp}
                </a>
              ) : null}
            </div>
          </div>
          {style === 'split' && photos.length ? (
            <div className={`sh-hero-media${collage ? ' is-collage' : ''}`}>
              {(collage ? photos.slice(0, 4) : photos.slice(0, 1)).map((p, i) => (
                <img key={p.url} src={p.url} alt={p.alt} loading="eager" decoding="async" {...(i === 0 ? { fetchPriority: 'high' as const } : {})} />
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {bool(s, 'showBenefits') ? (
        <section className="sh-benefits" aria-label="Why buy here">
          <ul className="sh-wrap sh-benefits-in">
            {benefits(shop, Boolean(wa)).map((b) => (
              <li key={b.title}>
                <span className="sh-benefit-icon" aria-hidden>
                  {b.icon}
                </span>
                <span>
                  <strong>{b.title}</strong>
                  {b.note ? <small>{b.note}</small> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="sh-wrap sh-home">
        {bool(s, 'showCategories') && tiles.length ? (
          <section className="sh-section" aria-labelledby="h-cats">
            <div className="sh-section-head">
              <h2 id="h-cats">{t.shopByCategory}</h2>
              <Link href="/products">
                {t.seeAll} <ArrowIcon size={16} />
              </Link>
            </div>
            <ul className="sh-tiles">
              {tiles.map((c) => (
                <li key={c.id}>
                  <Link className="sh-tile" href={`/products?category=${encodeURIComponent(c.id)}`}>
                    <span className="sh-tile-img">
                      {c.img ? <img src={c.img.url} alt="" loading="lazy" decoding="async" /> : <span aria-hidden>{c.name.slice(0, 1)}</span>}
                    </span>
                    <span className="sh-tile-text">
                      <strong>{c.name}</strong>
                      <small>{t.productsIn(c.count)}</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {!all.length ? <p className="sh-empty">{t.noProducts}</p> : null}

        {bool(s, 'showFeatured') && featured.length ? (
          <section className="sh-section" aria-labelledby="h-featured">
            <div className="sh-section-head">
              <h2 id="h-featured">{t.featured}</h2>
              <Link href="/products">
                {t.seeAll} <ArrowIcon size={16} />
              </Link>
            </div>
            <ProductGrid products={featured} currency={shop.currency} eagerFirst={style === 'split' ? 0 : 2} />
          </section>
        ) : null}
      </div>

      {bool(s, 'showPromise') && all.length ? (
        <section className="sh-promise" aria-label="Our promise">
          <div className="sh-wrap sh-promise-in">
            <ShieldIcon size={30} />
            <p>{promise}</p>
            <Link className="sh-btn sh-btn-light" href="/products">
              {t.browseAll}
            </Link>
          </div>
        </section>
      ) : null}

      <div className="sh-wrap sh-home">
        {bool(s, 'showNewArrivals') && fresh.length ? (
          <section className="sh-section" aria-labelledby="h-new">
            <div className="sh-section-head">
              <h2 id="h-new">{t.newArrivals}</h2>
              <Link href="/products?sort=new">
                {t.seeAll} <ArrowIcon size={16} />
              </Link>
            </div>
            <ProductGrid products={fresh} currency={shop.currency} />
          </section>
        ) : null}

        {wa || shop.contact.phone ? (
          <section className="sh-closing" aria-labelledby="h-closing">
            <div>
              <h2 id="h-closing">{t.closingTitle}</h2>
              <p>{t.closingText}</p>
            </div>
            <div className="sh-closing-actions">
              {wa ? (
                <a className="sh-btn sh-btn-whatsapp" href={wa} target="_blank" rel="noopener noreferrer">
                  <ChatIcon size={18} /> {t.orderOnWhatsApp}
                </a>
              ) : null}
              <Link className="sh-btn sh-btn-secondary" href="/contact">
                {t.contact}
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
