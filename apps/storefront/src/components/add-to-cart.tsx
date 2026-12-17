'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatMoney } from '@/lib/money';
import { cartActions } from './cart-store';

export type BuyOption = {
  id: string;
  label: string | null;
  price: string | null;
  compareAt: string | null;
  stock: { kind: 'in_stock' | 'few_left' | 'out' | 'backorder'; left?: number };
  image: string | null;
};

export type AddToCartWords = {
  choose: string;
  quantity: string;
  addToCart: string;
  added: string;
  viewCart: string;
  inStock: string;
  fewLeft: string;
  outOfStock: string;
  backorder: string;
  vatIncluded: string;
  askOnWhatsApp: string;
};

/**
 * The buy box of template 1's product page (design 5.4): option buttons, quantity, and an add-to-cart bar that stays at the
 * bottom of a phone screen. The price shown is the one BookOne sent; the checkout prices the order again.
 */
export function AddToCart({
  productName,
  href,
  currency,
  options,
  optionName,
  words,
  whatsapp,
}: {
  productName: string;
  href: string;
  currency: string;
  options: BuyOption[];
  optionName: string | null;
  words: AddToCartWords;
  whatsapp: string | null;
}) {
  const firstBuyable = options.find((o) => o.stock.kind !== 'out') ?? options[0] ?? null;
  const [chosenId, setChosen] = useState<string | null>(options.length === 1 ? (options[0]?.id ?? null) : (firstBuyable?.id ?? null));
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const chosen = options.find((o) => o.id === chosenId) ?? null;
  const out = !chosen || chosen.stock.kind === 'out' || chosen.price === null;
  const max = chosen?.stock.kind === 'few_left' && chosen.stock.left ? chosen.stock.left : 99;

  function add() {
    if (!chosen || out) return;
    cartActions.add({ productId: chosen.id, quantity: qty, name: productName, price: chosen.price ?? '0.00', image: chosen.image, option: chosen.label, href });
    setAdded(true);
  }

  const stockText = !chosen
    ? ''
    : chosen.stock.kind === 'out'
      ? words.outOfStock
      : chosen.stock.kind === 'few_left'
        ? words.fewLeft.replace('{n}', String(chosen.stock.left ?? ''))
        : chosen.stock.kind === 'backorder'
          ? words.backorder
          : words.inStock;

  return (
    <div className="sh-buy">
      <p className="sh-buy-price">
        <strong>{formatMoney(chosen?.price ?? options[0]?.price, currency)}</strong>
        {chosen?.compareAt ? <s>{formatMoney(chosen.compareAt, currency)}</s> : null}
        <small>{words.vatIncluded}</small>
      </p>
      <p className={`sh-stock is-${chosen?.stock.kind ?? 'in_stock'}`}>{stockText}</p>

      {options.length > 1 ? (
        <fieldset className="sh-options">
          <legend>{optionName ? words.choose.replace('{name}', optionName) : words.choose.replace('{name}', 'option')}</legend>
          <div className="sh-option-list">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`sh-option${o.id === chosenId ? ' is-on' : ''}`}
                aria-pressed={o.id === chosenId}
                disabled={o.stock.kind === 'out'}
                onClick={() => {
                  setChosen(o.id);
                  setAdded(false);
                }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="sh-qty" role="group" aria-label={words.quantity}>
        <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="One less" disabled={qty <= 1}>
          −
        </button>
        <output aria-live="polite">{qty}</output>
        <button type="button" onClick={() => setQty((q) => Math.min(max, q + 1))} aria-label="One more" disabled={qty >= max}>
          +
        </button>
      </div>

      <div className="sh-buy-bar">
        <button type="button" className="sh-btn sh-btn-block" onClick={add} disabled={out}>
          {out ? words.outOfStock : words.addToCart}
        </button>
        {whatsapp ? (
          <a className="sh-btn sh-btn-whatsapp" href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label={words.askOnWhatsApp}>
            WhatsApp
          </a>
        ) : null}
      </div>
      {added ? (
        <p className="sh-added" role="status">
          {words.added}. <Link href="/cart">{words.viewCart}</Link>
        </p>
      ) : null}
    </div>
  );
}
