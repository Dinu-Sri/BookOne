import Link from 'next/link';
import { facets, filterProducts } from '@/lib/catalog';
import { listProducts, openShop } from '@/lib/shop';
import { ProductGrid } from '@/templates/mobile-shop/product-card';
import { strings } from '@/templates/mobile-shop/strings';
import { bool, num, str } from '@/templates/mobile-shop/theme';

/** Home (design 5.4): hero, categories, featured products, new arrivals. */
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
  return (
    <>
      <section className="sh-hero">
        <h1>{title}</h1>
        {str(s, 'heroSubtitle') ? <p>{str(s, 'heroSubtitle')}</p> : null}
        <Link className="sh-btn sh-btn-light" href="/products">
          {str(s, 'heroButton') || t.shop}
        </Link>
      </section>

      {bool(s, 'showCategories') && categories.length ? (
        <section className="sh-section" aria-labelledby="h-cats">
          <h2 id="h-cats">{t.categories}</h2>
          <ul className="sh-chips">
            {categories.map((c) => (
              <li key={c.id}>
                <Link className="sh-chip" href={`/products?category=${encodeURIComponent(c.id)}`}>
                  {c.name}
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
            <Link href="/products">{t.seeAll}</Link>
          </div>
          <ProductGrid products={featured} currency={shop.currency} eagerFirst={2} />
        </section>
      ) : null}

      {bool(s, 'showNewArrivals') && fresh.length ? (
        <section className="sh-section" aria-labelledby="h-new">
          <div className="sh-section-head">
            <h2 id="h-new">{t.newArrivals}</h2>
            <Link href="/products?sort=new">{t.seeAll}</Link>
          </div>
          <ProductGrid products={fresh} currency={shop.currency} />
        </section>
      ) : null}
    </>
  );
}
