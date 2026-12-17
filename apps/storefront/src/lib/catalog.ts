import { cents } from './money';
import type { Category, Image, Product, Variant } from './types';

/** What a shopper can buy of a product or variant: a price with VAT and whether it is in stock. */
export type Buyable = { id: string; label: string | null; price: string | null; compareAt: string | null; stock: StockState; image: Image | null };
export type StockState = { kind: 'in_stock' } | { kind: 'few_left'; left: number } | { kind: 'out' } | { kind: 'backorder' };

const FEW = 5;

export function stockState(inv: { trackInventory: boolean; available: string | null; allowBackorder: boolean } | undefined): StockState {
  if (!inv || !inv.trackInventory || inv.available === null) return { kind: 'in_stock' };
  const left = Math.floor(Number(inv.available));
  if (left <= 0) return inv.allowBackorder ? { kind: 'backorder' } : { kind: 'out' };
  return left <= FEW ? { kind: 'few_left', left } : { kind: 'in_stock' };
}

export function canBuy(s: StockState): boolean {
  return s.kind !== 'out';
}

function variantLabel(v: Variant): string {
  return v.options.map((o) => o.value).join(' / ');
}

/** The things on a product page a shopper can put in the cart: the product itself, or each active variant. */
export function buyables(p: Product): Buyable[] {
  const variants = (p.variants ?? []).filter((v) => v.status === 'active');
  if (p.type === 'variable' && variants.length) {
    return variants.map((v) => ({
      id: v.id,
      label: variantLabel(v) || v.sku,
      price: v.price?.priceWithVat ?? null,
      compareAt: v.price?.compareAtPriceWithVat ?? null,
      stock: stockState(v.inventory),
      image: v.images?.[0] ?? null,
    }));
  }
  return [{ id: p.id, label: null, price: p.price?.priceWithVat ?? null, compareAt: p.price?.compareAtPriceWithVat ?? null, stock: stockState(p.inventory), image: p.images?.[0] ?? null }];
}

/** The price a card shows: the product's, or the lowest variant price ("from"). */
export function cardPrice(p: Product): { price: string | null; from: boolean; compareAt: string | null } {
  const list = buyables(p).filter((b) => b.price !== null);
  if (!list.length) return { price: null, from: false, compareAt: null };
  const low = list.reduce((a, b) => (cents(b.price) < cents(a.price) ? b : a));
  const from = list.some((b) => b.price !== low.price);
  return { price: low.price, from, compareAt: from ? null : low.compareAt };
}

export function inStock(p: Product): boolean {
  return buyables(p).some((b) => canBuy(b.stock));
}

/** Only products a shopper can see a price for. A product with no price on the channel is left out of the shop. */
export function sellable(p: Product): boolean {
  return cardPrice(p).price !== null;
}

export const SORTS = ['new', 'price-asc', 'price-desc', 'name'] as const;
export type Sort = (typeof SORTS)[number];

export function readSort(raw: string | null | undefined): Sort {
  return (SORTS as readonly string[]).includes(raw ?? '') ? (raw as Sort) : 'new';
}

export type ShopFilter = { categoryId?: string | null; brandId?: string | null; inStockOnly?: boolean; min?: string | null; max?: string | null; sort?: Sort };

function underCategory(p: Product, categoryId: string, cats: Category[]): boolean {
  const ids = new Set([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) (ids.add(c.id), (grew = true));
  }
  return p.categories.some((c) => ids.has(c.id));
}

export function filterProducts(list: Product[], f: ShopFilter, cats: Category[] = []): Product[] {
  const min = f.min && /^\d+(\.\d{1,2})?$/.test(f.min) ? cents(f.min) : null;
  const max = f.max && /^\d+(\.\d{1,2})?$/.test(f.max) ? cents(f.max) : null;
  const out = list.filter((p) => {
    if (!sellable(p)) return false;
    if (f.categoryId && !underCategory(p, f.categoryId, cats)) return false;
    if (f.brandId && p.brand?.id !== f.brandId) return false;
    if (f.inStockOnly && !inStock(p)) return false;
    const price = cents(cardPrice(p).price);
    if (min !== null && price < min) return false;
    if (max !== null && price > max) return false;
    return true;
  });
  const sort = f.sort ?? 'new';
  const byNew = (a: Product, b: Product) => (b.createdAt ?? b.updatedAt).localeCompare(a.createdAt ?? a.updatedAt) || a.name.localeCompare(b.name);
  return out.sort((a, b) => {
    if (sort === 'price-asc') return cents(cardPrice(a).price) - cents(cardPrice(b).price) || a.name.localeCompare(b.name);
    if (sort === 'price-desc') return cents(cardPrice(b).price) - cents(cardPrice(a).price) || a.name.localeCompare(b.name);
    if (sort === 'name') return a.name.localeCompare(b.name);
    return byNew(a, b);
  });
}

/** Categories and brands that have something on sale, for the filters. */
export function facets(list: Product[]): { categories: { id: string; name: string; count: number }[]; brands: { id: string; name: string; count: number }[] } {
  const cats = new Map<string, { id: string; name: string; count: number }>();
  const brands = new Map<string, { id: string; name: string; count: number }>();
  for (const p of list.filter(sellable)) {
    for (const c of p.categories) {
      const e = cats.get(c.id) ?? { id: c.id, name: c.name, count: 0 };
      e.count++;
      cats.set(c.id, e);
    }
    if (p.brand) {
      const e = brands.get(p.brand.id) ?? { id: p.brand.id, name: p.brand.name, count: 0 };
      e.count++;
      brands.set(p.brand.id, e);
    }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { categories: [...cats.values()].sort(byName), brands: [...brands.values()].sort(byName) };
}

/** Products in the same category, then any others, never the product itself. */
export function related(p: Product, list: Product[], n = 4): Product[] {
  const cat = new Set(p.categories.map((c) => c.id));
  const others = list.filter((x) => x.id !== p.id && sellable(x));
  const same = others.filter((x) => x.categories.some((c) => cat.has(c.id)));
  const rest = others.filter((x) => !same.includes(x));
  return [...same, ...rest].slice(0, n);
}

/** schema.org Product for search engines (design 5.4): name, images, price with VAT and availability. */
export function productJsonLd(p: Product, url: string, currency: string): Record<string, unknown> {
  const items = buyables(p).filter((b) => b.price !== null);
  const availability = (b: Buyable) =>
    b.stock.kind === 'out' ? 'https://schema.org/OutOfStock' : b.stock.kind === 'backorder' ? 'https://schema.org/BackOrder' : 'https://schema.org/InStock';
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    sku: p.sku,
    url,
    ...(p.descriptionText ? { description: p.descriptionText.slice(0, 5000) } : {}),
    ...(p.images?.length ? { image: p.images.map((i) => i.url) } : {}),
    ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand.name } } : {}),
    offers: items.map((b) => ({ '@type': 'Offer', price: b.price, priceCurrency: currency, availability: availability(b), url, ...(b.label ? { name: b.label } : {}) })),
  };
}

/** JSON for a script tag: `<` is escaped so text in a product cannot close the tag. */
export function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}
