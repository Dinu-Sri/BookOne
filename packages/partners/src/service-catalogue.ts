/** Services → the catalogue (docs/PARTNER_PROGRAMME_DESIGN.md 12.2): what a company sees after it searches, filters and sorts. */
export type CatalogueOffer = {
  id: string;
  providerId: string;
  category: string;
  title: string;
  summary: string;
  providerName: string;
  kind: string;
  price: string | null;
  deliveryDays: number;
  districts: string[];
  languages: string[];
  rating: number | null;
  reviews: number;
  finished: number;
  liveSince: string | null;
};

export const CATALOGUE_SORTS = [
  { value: 'best', label: 'Recommended' },
  { value: 'rating', label: 'Best rated' },
  { value: 'orders', label: 'Most orders' },
  { value: 'low', label: 'Price: low to high' },
  { value: 'high', label: 'Price: high to low' },
  { value: 'fast', label: 'Fastest' },
  { value: 'new', label: 'Newest' },
] as const;
export type CatalogueSort = (typeof CATALOGUE_SORTS)[number]['value'];

export type CatalogueFilter = {
  q: string;
  category: string;
  kind: string;
  /** Highest price before VAT; '' for any. */
  price: string;
  /** Delivered within this many days; '' for any. */
  days: string;
  district: string;
  language: string;
  provider: string;
  sort: CatalogueSort;
};
export const NO_FILTER: CatalogueFilter = { q: '', category: '', kind: '', price: '', days: '', district: '', language: '', provider: '', sort: 'best' };

/** Reads the filter from an address, so Back and a shared link show the same list. Unknown sorts are ignored. */
export function readCatalogueFilter(values: Record<string, string | string[] | undefined>): CatalogueFilter {
  const f = { ...NO_FILTER } as Record<keyof CatalogueFilter, string>;
  for (const key of Object.keys(NO_FILTER) as (keyof CatalogueFilter)[]) {
    const v = values[key];
    if (typeof v === 'string') f[key] = v.slice(0, 80);
  }
  if (!CATALOGUE_SORTS.some((s) => s.value === f.sort)) f.sort = 'best';
  return f as CatalogueFilter;
}

/** The part of the address after `?`, without what is not chosen. */
export function catalogueQuery(f: CatalogueFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v.trim() && !(k === 'sort' && v === 'best')) p.set(k, v.trim());
  return p.toString();
}

const byName = (a: CatalogueOffer, b: CatalogueOffer) => a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id);
/** An offer without the figure goes last, whichever way the list is sorted. */
const nullsLast = (a: number | null, b: number | null, direction: 1 | -1) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : (a - b) * direction);
const priceOf = (o: CatalogueOffer) => (o.kind === 'quote' || !o.price ? null : Number(o.price));
/** A monthly service has no delivery day. */
const daysOf = (o: CatalogueOffer) => (o.kind === 'subscription' ? null : o.deliveryDays);

/** `offers` arrive in BookOne's order (category, rating, finished orders): that is "Recommended". */
export function catalogue<T extends CatalogueOffer>(offers: readonly T[], f: CatalogueFilter): T[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = offers.filter((o) => {
    if (f.category && o.category !== f.category) return false;
    if (f.kind && o.kind !== f.kind) return false;
    if (f.provider && o.providerId !== f.provider) return false;
    // No district on an offer means all of Sri Lanka.
    if (f.district && o.districts.length && !o.districts.includes(f.district)) return false;
    if (f.language && !o.languages.includes(f.language)) return false;
    const price = priceOf(o);
    if (Number(f.price) > 0 && (price === null || price > Number(f.price))) return false;
    const days = daysOf(o);
    if (Number(f.days) > 0 && (days === null || days > Number(f.days))) return false;
    const text = `${o.title} ${o.summary} ${o.providerName} ${o.districts.join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const order: Record<Exclude<CatalogueSort, 'best'>, (a: T, b: T) => number> = {
    rating: (a, b) => nullsLast(a.rating, b.rating, -1) || b.reviews - a.reviews,
    orders: (a, b) => b.finished - a.finished,
    low: (a, b) => nullsLast(priceOf(a), priceOf(b), 1),
    high: (a, b) => nullsLast(priceOf(a), priceOf(b), -1),
    fast: (a, b) => nullsLast(daysOf(a), daysOf(b), 1),
    new: (a, b) => (b.liveSince ?? '').localeCompare(a.liveSince ?? ''),
  };
  if (f.sort === 'best') return rows;
  const by = order[f.sort];
  return rows.sort((a, b) => by(a, b) || byName(a, b));
}
