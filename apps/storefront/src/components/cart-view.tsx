'use client';

import Link from 'next/link';
import { cartCount, cartEstimate } from '@/lib/cart';
import { formatMoney } from '@/lib/money';
import { cartActions, useCart, useCartReady } from './cart-store';

export type CartWords = { loading: string; empty: string; continueShopping: string; remove: string; estimate: string; estimateNote: string; checkout: string; quantity: string };

export function CartView({ currency, words, canOrder }: { currency: string; words: CartWords; canOrder: boolean }) {
  const cart = useCart();
  const ready = useCartReady();
  if (!ready) {
    return (
      <div className="sh-empty-box" aria-busy="true">
        <p>{words.loading}</p>
      </div>
    );
  }
  if (!cart.length) {
    return (
      <div className="sh-empty-box">
        <p>{words.empty}</p>
        <Link className="sh-btn" href="/products">
          {words.continueShopping}
        </Link>
      </div>
    );
  }
  return (
    <div className="sh-cart-layout">
      <ul className="sh-cart">
        {cart.map((l) => (
          <li key={l.productId} className="sh-cart-line">
            <Link href={l.href} className="sh-cart-img">
              {l.image ? <img src={l.image} alt="" width={72} height={72} loading="lazy" /> : <span aria-hidden>{l.name.slice(0, 1)}</span>}
            </Link>
            <div className="sh-cart-text">
              <Link href={l.href} className="sh-cart-name">
                {l.name}
              </Link>
              {l.option ? <span className="sh-muted">{l.option}</span> : null}
              <span className="sh-cart-price">{formatMoney(l.price, currency)}</span>
            </div>
            <div className="sh-cart-controls">
              <div className="sh-qty sh-qty-small" role="group" aria-label={`${words.quantity}: ${l.name}`}>
                <button type="button" onClick={() => cartActions.setQuantity(l.productId, l.quantity - 1)} aria-label="One less">
                  −
                </button>
                <output>{l.quantity}</output>
                <button type="button" onClick={() => cartActions.setQuantity(l.productId, l.quantity + 1)} aria-label="One more">
                  +
                </button>
              </div>
              <button type="button" className="sh-link-btn" onClick={() => cartActions.setQuantity(l.productId, 0)}>
                {words.remove}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <aside className="sh-cart-side">
        <div className="sh-sticky-total">
          <div>
            <span className="sh-muted">
              {words.estimate} ({cartCount(cart)})
            </span>
            <strong>{formatMoney(cartEstimate(cart), currency)}</strong>
          </div>
          {canOrder ? (
            <Link className="sh-btn" href="/checkout">
              {words.checkout}
            </Link>
          ) : null}
        </div>
        <p className="sh-muted sh-note">{words.estimateNote}</p>
        <Link className="sh-link-more" href="/products">
          {words.continueShopping}
        </Link>
      </aside>
    </div>
  );
}
