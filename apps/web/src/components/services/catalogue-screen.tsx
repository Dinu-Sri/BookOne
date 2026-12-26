'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Calculator, Globe2, LayoutGrid, Megaphone, MonitorSmartphone, Printer, Scale, Star, Wrench, type LucideIcon } from 'lucide-react';
import { CATALOGUE_SORTS, NO_FILTER, PROVIDER_LANGUAGES, SERVICE_KIND, catalogue, catalogueQuery, servicePrice, type CatalogueFilter } from '@bookone/partners';
import { Button } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { SearchField } from '@/components/ui/text-field';
import type { Offer } from '@/lib/marketplace';

const PAGE = 12;
const ICON: Record<string, LucideIcon> = { accounting: Calculator, legal: Scale, import: Globe2, marketing: Megaphone, it: MonitorSmartphone, hardware: Printer };
const CategoryIcon = ({ code }: { code: string }) => {
  const Icon = code ? (ICON[code] ?? Wrench) : LayoutGrid;
  return <Icon size={18} aria-hidden />;
};

/** The provider's logo, or its first letters while it has none. */
export function ProviderLogo({ name, src, large = false }: { name: string; src: string | null; large?: boolean }) {
  const letters = name.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return (
    <span className={`svc-logo${large ? ' is-large' : ''}${src ? ' has-picture' : ''}`} aria-hidden>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" />
      ) : (
        letters || '?'
      )}
    </span>
  );
}

export function Rating({ rating, reviews }: { rating: number | null; reviews: number }) {
  if (rating === null) return <span className="svc-rating is-new">New</span>;
  return (
    <span className="svc-rating" aria-label={`${rating.toFixed(1)} of 5, ${reviews} reviews`}>
      <Star size={14} aria-hidden /> {rating.toFixed(1)} <span>({reviews})</span>
    </span>
  );
}

const deliveredIn = (o: Offer) => (o.kind === 'subscription' ? 'Every month' : `${o.deliveryDays} ${o.deliveryDays === 1 ? 'day' : 'days'}`);

/** One service as a card: who offers it, what it is, how others found it and what it costs. */
export function ServiceCard({ o }: { o: Offer }) {
  return (
    <article className="svc-card">
      <div className="svc-card-by">
        <ProviderLogo name={o.providerName} src={o.logo} />
        <span className="svc-card-names">
          <strong>{o.providerName}</strong>
          <span>{o.categoryName}</span>
        </span>
      </div>
      <h3>
        <Link href={`/services/${o.id}`}>{o.title}</Link>
      </h3>
      <p>{o.summary}</p>
      <div className="svc-card-facts">
        <Rating rating={o.rating} reviews={o.reviews} />
        {o.finished ? <span>{o.finished} finished</span> : null}
        <span>{deliveredIn(o)}</span>
      </div>
      <div className="svc-card-price">{servicePrice(o)}</div>
    </article>
  );
}

const LIMITS = [5000, 10000, 25000, 50000, 100000, 250000];
const any = (label: string) => ({ value: '', label });

/** Services → Find a service (design 12.2): every offer of the approved providers as cards, with search, filters and sorting. */
export function ServiceCatalogue({ offers, suggested, start }: { offers: Offer[]; suggested: Record<string, string>; start: CatalogueFilter }) {
  const [f, setF] = useState(start);
  const [page, setPage] = useState(1);
  const set = (change: Partial<CatalogueFilter>) => {
    setF((now) => ({ ...now, ...change }));
    setPage(1);
  };
  // The address keeps the filters: Back, a reload and a shared link show the same list.
  useEffect(() => {
    const query = catalogueQuery(f);
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [f]);

  const categories = useMemo(() => {
    const seen = new Map<string, { code: string; name: string; count: number }>();
    for (const o of offers) seen.set(o.category, { code: o.category, name: o.categoryName, count: (seen.get(o.category)?.count ?? 0) + 1 });
    return [...seen.values()];
  }, [offers]);
  const districts = useMemo(() => [...new Set(offers.flatMap((o) => o.districts))].sort(), [offers]);
  const provider = f.provider ? offers.find((o) => o.providerId === f.provider)?.providerName : undefined;
  const rows = useMemo(() => catalogue(offers, f), [offers, f]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const now = Math.min(page, pages);
  const filtered = catalogueQuery({ ...f, sort: 'best' }) !== '';
  const hints = Object.entries(suggested).filter(([c]) => c !== f.category && categories.some((k) => k.code === c));

  if (offers.length === 0) {
    return (
      <div className="ux-card ux-empty">
        <h2>No services yet</h2>
        <p>BookOne is checking the first providers. Come back soon.</p>
      </div>
    );
  }
  const tile = (code: string, name: string, count: number): ReactNode => (
    <button key={code || 'all'} type="button" className="svc-tile" aria-pressed={f.category === code} onClick={() => set({ category: code })}>
      <CategoryIcon code={code} />
      <span>{name}</span>
      <small>{count}</small>
    </button>
  );
  return (
    <div className="svc-page">
      <div className="svc-search">
        <SearchField id="service-search" label="Search" value={f.q} onChange={(q) => set({ q })} placeholder="What do you need? For example VAT return, website, printer" />
      </div>
      <div className="svc-tiles" role="group" aria-label="Categories">
        {tile('', 'All', offers.length)}
        {categories.map((c) => tile(c.code, c.name, c.count))}
      </div>
      {hints.map(([c, why]) => (
        <div key={c} className="hub-notice">
          {why}{' '}
          <button type="button" className="service-link" onClick={() => set({ category: c })}>
            See {categories.find((k) => k.code === c)!.name}
          </button>
        </div>
      ))}
      <div className="svc-filters" role="group" aria-label="Filters">
        <SelectField id="svc-price" label="Price" value={f.price} onChange={(price) => set({ price })} options={[any('Any price'), ...LIMITS.map((n) => ({ value: String(n), label: `Up to LKR ${n.toLocaleString('en-LK')}` }))]} />
        <SelectField id="svc-kind" label="How it is priced" value={f.kind} onChange={(kind) => set({ kind })} options={[any('Any'), ...Object.entries(SERVICE_KIND).map(([value, k]) => ({ value, label: k.label }))]} />
        <SelectField id="svc-days" label="Delivered in" value={f.days} onChange={(days) => set({ days })} options={[any('Any time'), ...[1, 3, 7, 14, 30].map((n) => ({ value: String(n), label: n === 1 ? '1 day' : `Up to ${n} days` }))]} />
        {districts.length ? <SelectField id="svc-district" label="District" value={f.district} onChange={(district) => set({ district })} options={[any('All of Sri Lanka'), ...districts.map((d) => ({ value: d, label: d }))]} /> : null}
        <SelectField id="svc-language" label="Language" value={f.language} onChange={(language) => set({ language })} options={[any('Any language'), ...PROVIDER_LANGUAGES.map((l) => ({ value: l, label: l }))]} />
        <SelectField id="svc-sort" label="Sort by" value={f.sort} onChange={(sort) => set({ sort: sort as CatalogueFilter['sort'] })} options={CATALOGUE_SORTS.map((s) => ({ ...s }))} />
      </div>
      <div className="svc-count" role="status">
        <span>
          {rows.length} {rows.length === 1 ? 'service' : 'services'}
          {provider ? ` from ${provider}` : ''}
        </span>
        {filtered ? (
          <button type="button" className="service-link" onClick={() => set({ ...NO_FILTER, sort: f.sort })}>
            Clear filters
          </button>
        ) : null}
      </div>
      {rows.length ? (
        <div className="svc-grid">
          {rows.slice((now - 1) * PAGE, now * PAGE).map((o) => (
            <ServiceCard key={o.id} o={o} />
          ))}
        </div>
      ) : (
        <div className="ux-card ux-empty">
          <h2>Nothing matches</h2>
          <p>Clear a filter or search for another word.</p>
        </div>
      )}
      {pages > 1 ? (
        <div className="party-pagination">
          <span>
            Page {now} of {pages}
          </span>
          <div className="party-pagination-actions">
            <Button variant="secondary" type="button" disabled={now <= 1} onClick={() => setPage(now - 1)}>
              Previous
            </Button>
            <Button variant="secondary" type="button" disabled={now >= pages} onClick={() => setPage(now + 1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
      <p className="muted-line">Providers are independent businesses that BookOne checked. You order from them and pay them directly; BookOne keeps the order, the messages and the steps in one place.</p>
    </div>
  );
}
