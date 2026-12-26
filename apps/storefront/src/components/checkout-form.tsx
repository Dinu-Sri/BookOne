'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { placeOrder, quoteCart } from '@/app/actions';
import { apiLines } from '@/lib/cart';
import { DISTRICTS } from '@/lib/districts';
import { formatMoney } from '@/lib/money';
import { goToPayHere, keepPayment } from '@/lib/pay';
import type { DeliveryChoice, Quote, Receipt, Shop } from '@/lib/types';
import { strings } from '@/templates/mobile-shop/strings';
import { cartActions, useCart, useCartReady } from './cart-store';

type Props = {
  currency: string;
  vat: Shop['vat'];
  delivery: DeliveryChoice[];
  payments: Shop['payments'];
  turnstileSiteKey: string | null;
  shopName: string;
};

type Fields = Record<string, string>;

declare global {
  interface Window {
    turnstile?: { reset: (el?: string | HTMLElement) => void };
  }
}

function choiceNote(c: DeliveryChoice, currency: string, plusVat: boolean): string {
  const t = strings();
  const fee = (v: string) => (Number(v) === 0 ? t.free : `${formatMoney(v, currency)}${plusVat ? ` ${t.plusVat}` : ''}`);
  if (c.kind === 'flat') return fee(c.fee);
  if (c.kind === 'free_above') return `${fee(c.fee)} · ${t.freeAbove(formatMoney(c.freeFrom, currency))}`;
  if (c.kind === 'by_district') return t.byDistrict;
  return c.locationName ? t.pickupAt(c.locationName) : t.free;
}

/**
 * Checkout on one short page (design 5.4 and 5.5): details, delivery, payment, then BookOne's price. The total shown is
 * BookOne's quote; placing the order sends it back, and BookOne refuses the order if its own price differs by a cent.
 */
export function CheckoutForm({ currency, vat, delivery, payments, turnstileSiteKey, shopName }: Props) {
  const t = strings();
  const cart = useCart();
  const ready = useCartReady();
  const lines = useMemo(() => apiLines(cart), [cart]);
  const linesKey = JSON.stringify(lines);
  const [checkoutId] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`));
  const [ruleId, setRuleId] = useState(delivery[0]?.id ?? '');
  const [district, setDistrict] = useState('');
  const [payment, setPayment] = useState(payments[0]?.method ?? '');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Fields>({});
  const [placing, setPlacing] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [leaving, setLeaving] = useState(false);
  const card = payment === 'payhere';
  const formRef = useRef<HTMLFormElement>(null);
  const rule = delivery.find((d) => d.id === ruleId) ?? null;
  const pickup = rule?.kind === 'pickup';
  const needsDistrict = rule?.kind === 'by_district' && !district;

  useEffect(() => {
    if (!lines.length || !rule || needsDistrict) {
      setQuote(null);
      return;
    }
    let stale = false;
    setQuoting(true);
    const timer = setTimeout(() => {
      void quoteCart(lines, rule.id, pickup ? null : district || null).then((r) => {
        if (stale) return;
        setQuoting(false);
        if (r.ok) {
          setQuote(r.quote);
          setQuoteError(null);
        } else {
          setQuote(null);
          setQuoteError(r.error);
        }
      });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesKey, ruleId, district, pickup, needsDistrict]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!quote || placing) return;
    const form = new FormData(e.currentTarget);
    const get = (k: string) => String(form.get(k) ?? '').trim();
    setPlacing(true);
    setError(null);
    setFields({});
    const r = await placeOrder({
      checkoutId,
      customer: { name: get('name'), phone: get('phone'), email: get('email') },
      address: { line1: get('line1'), city: get('city'), district },
      note: get('note'),
      deliveryRuleId: ruleId,
      payment,
      lines,
      clientTotal: quote.total,
      turnstileToken: get('cf-turnstile-response') || null,
    });
    setPlacing(false);
    if (r.ok) {
      cartActions.clear();
      if (r.pay) {
        keepPayment({ orderNumber: r.orderNumber, phone: get('phone'), pay: r.pay });
        setLeaving(true);
        goToPayHere(r.pay);
        return;
      }
      setReceipt(r);
      window.scrollTo({ top: 0 });
      return;
    }
    if (r.code === 'PRICE_CHANGED' && r.details?.quote) {
      setQuote(r.details.quote as Quote);
      setError(t.priceChanged);
    } else if (r.code === 'VALIDATION' && r.fields && Object.keys(r.fields).length) {
      setFields(r.fields);
      setError(t.checkFields);
    } else if (r.code === 'INSUFFICIENT_STOCK') {
      setError(`${r.error} ${t.shortStock}`);
    } else if (r.code === 'FORBIDDEN') {
      setError(t.robotCheck);
    } else {
      setError(r.error);
    }
    if (turnstileSiteKey) window.turnstile?.reset();
  }

  if (leaving) {
    return (
      <div className="sh-empty-box" aria-busy="true" role="status">
        <p>{t.goingToPay}</p>
      </div>
    );
  }

  if (receipt) {
    return (
      <section className="sh-receipt" aria-live="polite">
        <h1>{t.thanks}</h1>
        <p className="sh-receipt-number">
          {t.orderNumber}: <strong>{receipt.orderNumber}</strong>
        </p>
        <p>
          {t.total}: <strong>{formatMoney(receipt.quote.total, receipt.quote.currency)}</strong> · {receipt.payment.label}
        </p>
        {receipt.payment.method === 'bank_transfer' && receipt.bankDetails ? (
          <div className="sh-bank">
            <p>{t.payByTransfer}</p>
            <pre>{receipt.bankDetails}</pre>
            <p>{t.quoteReference(receipt.orderNumber)}</p>
          </div>
        ) : null}
        <p>{t.orderNext(shopName)}</p>
        <p className="sh-muted">{t.keepNumber}</p>
        <div className="sh-row">
          <Link className="sh-btn" href="/track">
            {t.track}
          </Link>
          <Link className="sh-btn sh-btn-secondary" href="/products">
            {t.continueShopping}
          </Link>
        </div>
      </section>
    );
  }

  if (!ready) {
    return (
      <div className="sh-empty-box" aria-busy="true">
        <p>{t.cartLoading}</p>
      </div>
    );
  }

  if (!cart.length) {
    return (
      <div className="sh-empty-box">
        <p>{t.cartEmpty}</p>
        <Link className="sh-btn" href="/products">
          {t.continueShopping}
        </Link>
      </div>
    );
  }

  const err = (k: string) => (fields[k] ? <span className="sh-error" id={`err-${k}`}>{fields[k]}</span> : null);
  const aria = (k: string) => (fields[k] ? { 'aria-invalid': true as const, 'aria-describedby': `err-${k}` } : {});
  const plusVat = vat.registered && vat.onDelivery === true;

  return (
    <form ref={formRef} className="sh-checkout" onSubmit={(e) => void submit(e)} noValidate>
      <h1>{t.checkout}</h1>
      {error ? (
        <p className="sh-alert" role="alert">
          {error}
        </p>
      ) : null}

      <div className="sh-checkout-main">
      <fieldset className="sh-box">
        <legend>{t.yourDetails}</legend>
        <label className="sh-field">
          <span>{t.name}</span>
          <input name="name" autoComplete="name" required maxLength={80} {...aria('name')} />
          {err('name')}
        </label>
        <label className="sh-field">
          <span>{t.phone}</span>
          <input name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} placeholder="077 123 4567" {...aria('phone')} />
          <small>{t.phoneHelp}</small>
          {err('phone')}
        </label>
        <label className="sh-field">
          <span>{card ? t.emailNeeded : t.email}</span>
          <input name="email" type="email" autoComplete="email" maxLength={254} required={card} {...aria('email')} />
          <small>{card ? t.emailCardHelp : t.emailHelp}</small>
          {err('email')}
        </label>
      </fieldset>

      <fieldset className="sh-box">
        <legend>{t.delivery}</legend>
        <div className="sh-choices" role="radiogroup">
          {delivery.map((d) => (
            <label key={d.id} className={`sh-choice${d.id === ruleId ? ' is-on' : ''}`}>
              <input type="radio" name="delivery" value={d.id} checked={d.id === ruleId} onChange={() => setRuleId(d.id)} />
              <span>
                <strong>{d.label}</strong>
                <small>{choiceNote(d, currency, plusVat)}</small>
              </span>
            </label>
          ))}
        </div>
        {err('delivery')}
        {!pickup ? (
          <>
            <label className="sh-field">
              <span>{t.address}</span>
              <input name="line1" autoComplete="street-address" required maxLength={200} {...aria('line1')} />
              {err('line1')}
            </label>
            <div className="sh-field-row">
              <label className="sh-field">
                <span>{t.city}</span>
                <input name="city" autoComplete="address-level2" required maxLength={60} {...aria('city')} />
                {err('city')}
              </label>
              <label className="sh-field">
                <span>{t.district}</span>
                <select name="district" value={district} onChange={(e) => setDistrict(e.target.value)} required {...aria('district')}>
                  <option value="">{t.chooseDistrict}</option>
                  {DISTRICTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                {err('district')}
              </label>
            </div>
          </>
        ) : null}
        <label className="sh-field">
          <span>{t.note}</span>
          <textarea name="note" rows={2} maxLength={500} {...aria('note')} />
          {err('note')}
        </label>
      </fieldset>

      <fieldset className="sh-box">
        <legend>{t.payment}</legend>
        <div className="sh-choices" role="radiogroup">
          {payments.map((p) => (
            <label key={p.method} className={`sh-choice${p.method === payment ? ' is-on' : ''}`}>
              <input type="radio" name="payment" value={p.method} checked={p.method === payment} onChange={() => setPayment(p.method)} />
              <span>
                <strong>{p.label}</strong>
                {p.method === 'payhere' ? <small>{t.cardNote}</small> : null}
              </span>
            </label>
          ))}
        </div>
        {err('payment')}
      </fieldset>
      </div>

      <div className="sh-checkout-side">

      <section className="sh-box" aria-labelledby="h-summary" aria-busy={quoting || undefined}>
        <h2 id="h-summary">{t.summary}</h2>
        {needsDistrict ? <p className="sh-muted">{t.chooseDistrict}.</p> : null}
        {quoteError ? <p className="sh-alert">{quoteError}</p> : null}
        {quote ? (
          <dl className="sh-sum">
            {quote.lines.map((l) => (
              <div key={l.productId}>
                <dt>
                  {l.name} × {Number(l.quantity)}
                </dt>
                <dd className="sh-num">{formatMoney(l.lineTotal, quote.currency)}</dd>
              </div>
            ))}
            {Number(quote.discount) > 0 ? (
              <div>
                <dt>{t.discount}</dt>
                <dd className="sh-num">−{formatMoney(quote.discount, quote.currency)}</dd>
              </div>
            ) : null}
            <div>
              <dt>{t.deliveryFee}</dt>
              <dd className="sh-num">{Number(quote.deliveryFee) === 0 ? t.free : formatMoney(quote.deliveryFee, quote.currency)}</dd>
            </div>
            {Number(quote.vat) > 0 ? (
              <div>
                <dt>{t.vat(String(Number(quote.vatRatePercent)))}</dt>
                <dd className="sh-num">{formatMoney(quote.vat, quote.currency)}</dd>
              </div>
            ) : null}
            <div className="sh-sum-total">
              <dt>{t.total}</dt>
              <dd className="sh-num">{formatMoney(quote.total, quote.currency)}</dd>
            </div>
          </dl>
        ) : quoting ? (
          <p className="sh-muted">{t.pricing}</p>
        ) : null}
      </section>

      {turnstileSiteKey ? <div className="cf-turnstile sh-turnstile" data-sitekey={turnstileSiteKey} data-size="flexible" /> : null}

      <div className="sh-sticky-total">
        <div>
          <span className="sh-muted">{t.total}</span>
          <strong>{quote ? formatMoney(quote.total, quote.currency) : '—'}</strong>
        </div>
        <button type="submit" className="sh-btn" disabled={!quote || quoting || placing} aria-busy={placing || undefined}>
          {placing ? t.placing : card ? t.payByCard : t.placeOrder}
        </button>
      </div>
      </div>
    </form>
  );
}
