import type { Metadata } from "next";
import Link from "next/link";
import { facets, filterProducts, readSort, SORTS } from "@/lib/catalog";
import { listCategories, listProducts, openShop } from "@/lib/shop";
import { ProductGrid } from "@/templates/mobile-shop/product-card";
import { strings } from "@/templates/mobile-shop/strings";

const PER_PAGE = 24;
type Search = Promise<Record<string, string | string[] | undefined>>;

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Search;
}): Promise<Metadata> {
  const q = one((await searchParams).q);
  return {
    title: q ? `${strings().search}: ${q.slice(0, 60)}` : strings().allProducts,
    robots: q ? { index: false } : undefined,
  };
}

/** Category and search (design 5.4): grid, filters for category, brand, price and stock, and sort. Works without JavaScript. */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Search;
}) {
  const open = await openShop();
  if (!open) return null;
  const { shop, ctx } = open;
  const t = strings();
  const sp = await searchParams;
  const q = one(sp.q).slice(0, 100);
  const category = one(sp.category);
  const brand = one(sp.brand);
  const min = one(sp.min);
  const max = one(sp.max);
  const stock = one(sp.stock) === "1";
  const sort = readSort(one(sp.sort));
  const wantSearch = one(sp.search) === "1";

  const [all, cats] = await Promise.all([
    listProducts(ctx, q || null),
    listCategories(ctx),
  ]);
  const list = filterProducts(
    all,
    {
      categoryId: category || null,
      brandId: brand || null,
      inStockOnly: stock,
      min: min || null,
      max: max || null,
      sort,
    },
    cats,
  );
  const f = facets(all);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number(one(sp.page)) || 1));
  const shown = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const heading = q
    ? `${t.search}: ${q}`
    : (f.categories.find((c) => c.id === category)?.name ?? t.allProducts);
  const filtered = Boolean(category || brand || min || max || stock);

  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const base: Record<string, string> = {
      q,
      category,
      brand,
      min,
      max,
      stock: stock ? "1" : "",
      sort: sort === "new" ? "" : sort,
    };
    for (const [k, v] of Object.entries({ ...base, ...over }))
      if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/products?${s}` : "/products";
  };

  const filterForm = (where: string) => (
    <form action="/products" method="get" className="sh-filter-form">
      {q ? <input type="hidden" name="q" value={q} /> : null}
      {category ? <input type="hidden" name="category" value={category} /> : null}
      <label className="sh-field">
        <span>{t.sortBy}</span>
        <select name="sort" defaultValue={sort}>
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {t.sorts[s]}
            </option>
          ))}
        </select>
      </label>
      {f.brands.length > 1 ? (
        <label className="sh-field">
          <span>{t.brand}</span>
          <select name="brand" defaultValue={brand}>
            <option value="">—</option>
            {f.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="sh-field-row">
        <label className="sh-field">
          <span>{t.priceFrom}</span>
          <input name="min" inputMode="decimal" defaultValue={min} placeholder="0" maxLength={12} />
        </label>
        <label className="sh-field">
          <span>{t.priceTo}</span>
          <input name="max" inputMode="decimal" defaultValue={max} placeholder="" maxLength={12} />
        </label>
      </div>
      <label className="sh-check">
        <input type="checkbox" name="stock" value="1" defaultChecked={stock} id={`stock-${where}`} /> {t.inStockOnly}
      </label>
      <div className="sh-filter-actions">
        <button type="submit" className="sh-btn">
          {t.apply}
        </button>
        {filtered || sort !== "new" ? (
          <Link className="sh-btn sh-btn-secondary" href={q ? `/products?q=${encodeURIComponent(q)}` : "/products"}>
            {t.clear}
          </Link>
        ) : null}
      </div>
    </form>
  );

  const categoryLinks = f.categories.length > 1 ? (
    <>
      <li>
        <Link className={`sh-chip${category ? "" : " is-on"}`} href={href({ category: null, page: null })} aria-current={category ? undefined : "true"}>
          {t.allProducts}
        </Link>
      </li>
      {f.categories.map((c) => (
        <li key={c.id}>
          <Link className={`sh-chip${category === c.id ? " is-on" : ""}`} href={href({ category: c.id, page: null })} aria-current={category === c.id ? "true" : undefined}>
            {c.name} <small>{c.count}</small>
          </Link>
        </li>
      ))}
    </>
  ) : null;

  return (
    <div className="sh-wrap sh-list">
      <nav className="sh-crumbs" aria-label="Breadcrumb">
        <Link href="/">{t.home}</Link>
        <span aria-hidden> / </span>
        <span>{heading}</span>
      </nav>
      <div className="sh-list-head">
        <div>
          <h1>{heading}</h1>
          <p className="sh-muted">{t.results(list.length)}</p>
        </div>
        {/* The top bar already has a search box; this one appears only while searching, holding the words to change. */}
        {q || wantSearch ? (
          <form className="sh-search sh-search-page" action="/products" method="get" role="search">
            <label className="sr-only" htmlFor="sh-q2">
              {t.search}
            </label>
            <input id="sh-q2" name="q" type="search" defaultValue={q} placeholder={t.searchPlaceholder} autoFocus={wantSearch} enterKeyHint="search" maxLength={100} />
            <button type="submit" aria-label={t.search}>
              {t.search}
            </button>
          </form>
        ) : null}
      </div>

      <div className="sh-list-layout">
        <aside className="sh-list-side" aria-label={t.filters}>
          {categoryLinks ? (
            <div className="sh-side-block">
              <p className="sh-side-title">{t.categories}</p>
              <ul className="sh-side-cats">{categoryLinks}</ul>
            </div>
          ) : null}
          <div className="sh-side-block">
            <p className="sh-side-title">{t.filters}</p>
            {filterForm("side")}
          </div>
        </aside>

        <div className="sh-list-main">
          {categoryLinks ? (
            <ul className="sh-chips sh-chips-scroll sh-only-narrow" aria-label={t.categories}>
              {categoryLinks}
            </ul>
          ) : null}
          <details className="sh-filters sh-only-narrow" open={filtered || undefined}>
            <summary>
              {t.filters} · {t.sortBy}
            </summary>
            {filterForm("top")}
          </details>

          {shown.length ? (
            <ProductGrid products={shown} currency={shop.currency} eagerFirst={2} />
          ) : (
            <p className="sh-empty">{q ? t.noResults(q) : t.noProducts}</p>
          )}

          {pages > 1 ? (
            <nav className="sh-pager" aria-label="Pages">
              {page > 1 ? (
                <Link className="sh-btn sh-btn-secondary" href={href({ page: String(page - 1) })} rel="prev">
                  {t.previous}
                </Link>
              ) : (
                <span />
              )}
              <span className="sh-muted">{t.page(page, pages)}</span>
              {page < pages ? (
                <Link className="sh-btn sh-btn-secondary" href={href({ page: String(page + 1) })} rel="next">
                  {t.next}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </div>
      </div>
    </div>
  );
}
