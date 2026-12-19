import Link from 'next/link';
import { buyables, cardPrice, inStock } from '@/lib/catalog';
import { cents, formatMoney } from '@/lib/money';
import type { Product } from '@/lib/types';
import { strings } from './strings';

/** A product in a grid: photo (a second photo on hover where there is one), badges, name, price and stock. */
export function ProductCard({ p, currency, eager = false }: { p: Product; currency: string; eager?: boolean }) {
  const t = strings();
  const price = cardPrice(p);
  const photos = [...(p.images ?? []), ...(p.variants ?? []).flatMap((v) => v.images ?? [])];
  const img = photos[0] ?? null;
  const second = photos.find((x) => x.id !== img?.id) ?? null;
  const available = inStock(p);
  const few = available && buyables(p).every((b) => b.stock.kind === 'few_left' || b.stock.kind === 'out');
  const off = price.compareAt && price.price ? Math.round((1 - cents(price.price) / cents(price.compareAt)) * 100) : 0;
  const kicker = p.categories[0]?.name ?? p.brand?.name ?? null;
  return (
    <li className="sh-card">
      <Link href={`/products/${p.id}`} className="sh-card-link">
        <span className={`sh-card-img${second ? ' has-second' : ''}`}>
          {img ? (
            <img src={img.url} alt={img.alt ?? p.name} width={img.width || 400} height={img.height || 400} loading={eager ? 'eager' : 'lazy'} decoding="async" {...(eager ? { fetchPriority: 'high' as const } : {})} />
          ) : (
            <span className="sh-card-noimg" aria-hidden>
              {p.name.slice(0, 1)}
            </span>
          )}
          {second ? <img className="sh-card-second" src={second.url} alt="" width={second.width || 400} height={second.height || 400} loading="lazy" decoding="async" /> : null}
          <span className="sh-card-badges">
            {off > 0 ? <span className="sh-tag">{`−${off}%`}</span> : price.compareAt ? <span className="sh-tag">{t.sale}</span> : null}
            {!available ? <span className="sh-tag is-muted">{t.outOfStock}</span> : few ? <span className="sh-tag is-warn">{t.fewLeftShort}</span> : null}
          </span>
        </span>
        <span className="sh-card-body">
          {kicker ? <span className="sh-card-kicker">{kicker}</span> : null}
          <span className="sh-card-name">{p.name}</span>
          <span className="sh-card-price">
            {price.from ? <small>{t.from} </small> : null}
            <strong>{formatMoney(price.price, currency)}</strong>
            {price.compareAt ? <s>{formatMoney(price.compareAt, currency)}</s> : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function ProductGrid({ products, currency, eagerFirst = 0 }: { products: Product[]; currency: string; eagerFirst?: number }) {
  return (
    <ul className="sh-grid">
      {products.map((p, i) => (
        <ProductCard key={p.id} p={p} currency={currency} eager={i < eagerFirst} />
      ))}
    </ul>
  );
}
