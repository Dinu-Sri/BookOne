import Link from 'next/link';
import { cardPrice, inStock } from '@/lib/catalog';
import { formatMoney } from '@/lib/money';
import type { Product } from '@/lib/types';
import { strings } from './strings';

export function ProductCard({ p, currency, eager = false }: { p: Product; currency: string; eager?: boolean }) {
  const t = strings();
  const price = cardPrice(p);
  const img = p.images?.[0] ?? p.variants?.find((v) => v.images?.length)?.images?.[0] ?? null;
  const available = inStock(p);
  return (
    <li className="sh-card">
      <Link href={`/products/${p.id}`} className="sh-card-link">
        <span className="sh-card-img">
          {img ? (
            <img src={img.url} alt={img.alt ?? p.name} width={img.width || 400} height={img.height || 400} loading={eager ? 'eager' : 'lazy'} decoding="async" {...(eager ? { fetchPriority: 'high' as const } : {})} />
          ) : (
            <span className="sh-card-noimg" aria-hidden>
              {p.name.slice(0, 1)}
            </span>
          )}
          {price.compareAt ? <span className="sh-tag">Sale</span> : null}
        </span>
        <span className="sh-card-name">{p.name}</span>
        <span className="sh-card-price">
          {price.from ? <small>{t.from} </small> : null}
          {formatMoney(price.price, currency)}
          {price.compareAt ? <s>{formatMoney(price.compareAt, currency)}</s> : null}
        </span>
        {!available ? <span className="sh-card-out">{t.outOfStock}</span> : null}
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
