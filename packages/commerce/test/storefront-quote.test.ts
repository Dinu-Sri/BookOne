import { describe, expect, it } from 'vitest';
import { vatOn } from '../../accounting/src/money';
import {
  centsText,
  deliveryFeeCents,
  moneyCents,
  priceWithVat,
  quoteOrder,
  sameTotal,
  vatCents,
  type DeliveryRule,
  type QuoteInput,
  type QuoteProduct,
} from '../src/storefront-quote';
import type { PriceEntry, PriceListRaw } from '../src/pricing';

/** Website price quote (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5): the rules CG-C01 holds every website invoice to. */
const NOW = Date.parse('2026-12-14T10:00:00+05:30');
const product = (id: string, sellPrice: string, name = id): QuoteProduct => ({ id, sku: id.toUpperCase(), name, sellPrice, updatedAt: '2026-12-01T00:00:00Z' });
const entry = (productId: string, o: Partial<PriceEntry> = {}): PriceEntry => ({
  productId,
  price: null,
  compareAtPrice: null,
  salePrice: null,
  saleStartsAt: null,
  saleEndsAt: null,
  tiers: [],
  updatedAt: '2026-12-01T00:00:00Z',
  ...o,
});
const list = (...entries: PriceEntry[]): PriceListRaw => ({
  id: 'list-web',
  name: 'Web',
  currency: 'LKR',
  customerGroup: null,
  entries: new Map(entries.map((e) => [e.productId, e])),
  updatedAt: '2026-12-01T00:00:00Z',
});
const FLAT: DeliveryRule = { id: 'flat', kind: 'flat', label: 'Courier', fee: '350' };
const FREE: DeliveryRule = { id: 'free', kind: 'free_above', label: 'Courier', fee: '400', freeFrom: '5000' };
const DISTRICT: DeliveryRule = { id: 'district', kind: 'by_district', label: 'Courier', fees: { Colombo: '250', Gampaha: '300' }, otherFee: null };
const PICKUP: DeliveryRule = { id: 'pickup', kind: 'pickup', label: 'Pick up at the shop', locationId: 'loc-a' };

function input(o: Partial<QuoteInput> = {}): QuoteInput {
  return {
    currency: 'LKR',
    priceList: list(entry('phone', { price: '1000.00' })),
    vat: { registered: true, ratePercent: 18 },
    products: new Map([
      ['phone', product('phone', '1200.00', 'Phone')],
      ['case', product('case', '499.99', 'Case')],
    ]),
    lines: [{ productId: 'phone', quantity: 2 }],
    rules: [FLAT, FREE, DISTRICT, PICKUP],
    delivery: { ruleId: 'flat' },
    now: NOW,
    ...o,
  };
}

function quote(o: Partial<QuoteInput> = {}) {
  const r = quoteOrder(input(o));
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.quote;
}

describe('website price quote', () => {
  it('prices from the price list, adds VAT on the goods and the delivery fee without VAT (the detector order)', () => {
    expect(quote()).toEqual({
      version: 1,
      currency: 'LKR',
      priceListId: 'list-web',
      lines: [{ productId: 'phone', sku: 'PHONE', name: 'Phone', quantity: '2', unitPrice: '1000.00', discount: '0.00', lineTotal: '2000.00', source: 'price_list' }],
      subtotal: '2000.00',
      discount: '0.00',
      deliveryRuleId: 'flat',
      district: null,
      deliveryFee: '350.00',
      vatRatePercent: '18',
      vat: '360.00',
      total: '2710.00',
      vatOnDelivery: false,
    });
  });

  it('uses the sell price for a product the list does not carry, and says so', () => {
    const q = quote({ lines: [{ productId: 'case', quantity: 3 }] });
    expect(q.lines[0]).toMatchObject({ unitPrice: '499.99', lineTotal: '1499.97', source: 'sell_price' });
    // VAT 18 % of 1,499.97 = 269.9946 → 269.99
    expect(q.vat).toBe('269.99');
    expect(q.total).toBe('2119.96');
  });

  it('uses the sell price everywhere without a price list', () => {
    const q = quote({ priceList: null });
    expect(q.priceListId).toBeNull();
    expect(q.lines[0]).toMatchObject({ unitPrice: '1200.00', source: 'sell_price' });
  });

  it('takes an active sale and the best quantity tier, never a sale that has ended', () => {
    const sale = list(entry('phone', { price: '1000.00', salePrice: '900.00', saleEndsAt: '2026-12-31T00:00:00Z', tiers: [{ minQty: '2', price: '850.00' }] }));
    expect(quote({ priceList: sale }).lines[0]!.unitPrice).toBe('850.00');
    expect(quote({ priceList: sale, lines: [{ productId: 'phone', quantity: 1 }] }).lines[0]!.unitPrice).toBe('900.00');
    const ended = list(entry('phone', { price: '1000.00', salePrice: '900.00', saleEndsAt: '2026-12-01T00:00:00Z' }));
    expect(quote({ priceList: ended, lines: [{ productId: 'phone', quantity: 1 }] }).lines[0]!.unitPrice).toBe('1000.00');
  });

  it('charges no VAT for a company not registered for VAT', () => {
    const q = quote({ vat: { registered: false, ratePercent: 18 } });
    expect(q).toMatchObject({ vatRatePercent: '0', vat: '0.00', total: '2350.00' });
  });

  it('adds up repeated products into one line', () => {
    const q = quote({ lines: [{ productId: 'phone', quantity: 1 }, { productId: 'phone', quantity: 2 }] });
    expect(q.lines).toHaveLength(1);
    expect(q.lines[0]!.quantity).toBe('3');
  });

  describe('delivery rules', () => {
    it('free above an amount: the fee below it, nothing from it', () => {
      expect(quote({ delivery: { ruleId: 'free' } }).deliveryFee).toBe('400.00');
      expect(quote({ delivery: { ruleId: 'free' }, lines: [{ productId: 'phone', quantity: 5 }] }).deliveryFee).toBe('0.00');
    });
    it('by district, matched without regard to case, and refused where it does not deliver', () => {
      expect(quote({ delivery: { ruleId: 'district', district: 'colombo' } }).deliveryFee).toBe('250.00');
      const r = quoteOrder(input({ delivery: { ruleId: 'district', district: 'Jaffna' } }));
      expect(r).toEqual({ ok: false, code: 'NO_DELIVERY', message: 'This shop does not deliver to Jaffna.' });
      expect(deliveryFeeCents({ ...DISTRICT, otherFee: '600' }, 0, 'Jaffna')).toBe(60000);
    });
    it('pickup costs nothing; an unknown rule is refused', () => {
      expect(quote({ delivery: { ruleId: 'pickup' } }).deliveryFee).toBe('0.00');
      expect(quoteOrder(input({ delivery: { ruleId: 'drone' } }))).toMatchObject({ ok: false, code: 'NO_DELIVERY' });
    });
  });

  it('refuses an empty cart, a bad quantity, too much of one product and a product not on the channel', () => {
    expect(quoteOrder(input({ lines: [] }))).toMatchObject({ ok: false, code: 'EMPTY' });
    expect(quoteOrder(input({ lines: [{ productId: 'phone', quantity: 0 }] }))).toMatchObject({ ok: false, code: 'BAD_QUANTITY' });
    expect(quoteOrder(input({ lines: [{ productId: 'phone', quantity: 1.5 }] }))).toMatchObject({ ok: false, code: 'BAD_QUANTITY' });
    expect(quoteOrder(input({ lines: [{ productId: 'phone', quantity: 1000 }] }))).toMatchObject({ ok: false, code: 'BAD_QUANTITY' });
    expect(quoteOrder(input({ lines: [{ productId: 'laptop', quantity: 1 }] }))).toMatchObject({ ok: false, code: 'NOT_ON_CHANNEL' });
  });

  it('adds up the way CG-C01 checks it: line = quantity × price; total = lines − discount + delivery + VAT', () => {
    for (const [phone, cases, ruleId] of [[1, 0, 'flat'], [3, 7, 'free'], [2, 1, 'pickup'], [9, 13, 'district']] as const) {
      const lines = [
        { productId: 'phone', quantity: phone },
        ...(cases ? [{ productId: 'case', quantity: cases }] : []),
      ];
      const q = quote({ lines, delivery: { ruleId, district: 'Gampaha' } });
      const c = (v: string) => moneyCents(v)!;
      for (const l of q.lines) expect(c(l.lineTotal)).toBe(Number(l.quantity) * c(l.unitPrice) - c(l.discount));
      expect(c(q.subtotal)).toBe(q.lines.reduce((t, l) => t + c(l.lineTotal), 0));
      expect(c(q.total)).toBe(c(q.subtotal) - c(q.discount) + c(q.deliveryFee) + c(q.vat));
    }
  });

  it('works out VAT exactly as a BookOne sales invoice does (@bookone/accounting vatOn)', () => {
    // One expect for all 32,436 pairs: one each takes longer than the time limit on a busy computer.
    const different: string[] = [];
    let compared = 0;
    for (let cents = 0; cents <= 300000; cents += 37) {
      for (const rate of [18, 15, 8, 2.5]) {
        compared += 1;
        const ours = centsText(vatCents(cents, rate));
        const books = vatOn(cents / 100, rate).toFixed(2);
        if (ours !== books) different.push(`${cents} at ${rate}: ${ours}, books ${books}`);
      }
    }
    expect(different).toEqual([]);
    expect(compared).toBe(32436);
  });

  it('agrees with a browser total only to the cent', () => {
    const q = quote();
    expect(sameTotal('2710', q)).toBe(true);
    expect(sameTotal('2710.00', q)).toBe(true);
    expect(sameTotal('2710.01', q)).toBe(false);
    expect(sameTotal('2,710.00', q)).toBe(false);
    expect(sameTotal(undefined, q)).toBe(false);
  });

  it('shows a price with its VAT for the shop', () => {
    expect(priceWithVat('1000.00', { registered: true, ratePercent: 18 })).toBe('1180.00');
    expect(priceWithVat('499.99', { registered: true, ratePercent: 18 })).toBe('589.99');
    expect(priceWithVat('499.99', { registered: false, ratePercent: 18 })).toBe('499.99');
  });

  it('reads money strings in exact cents', () => {
    expect(moneyCents('1000')).toBe(100000);
    expect(moneyCents('0.5')).toBe(50);
    expect(moneyCents('12.345')).toBeNull();
    expect(moneyCents('-1')).toBeNull();
    expect(centsText(5)).toBe('0.05');
  });
});

/**
 * VAT on the delivery fee (company setting `sales_settings.vat_on_delivery`, v2.70.0). On: the fee is part of the taxable
 * sale, so VAT is on goods − discount + fee. Off: the fee is outside VAT, as in R2a. The quote says which.
 */
describe('VAT on the delivery fee', () => {
  it('charges VAT on the fee when the company says so', () => {
    const r = quoteOrder(input({ vat: { registered: true, ratePercent: 18, onDelivery: true } }));
    // 2 × 1,000.00 + 350.00 = 2,350.00; VAT 18 % = 423.00; total 2,773.00.
    expect(r).toMatchObject({ ok: true, quote: { subtotal: '2000.00', deliveryFee: '350.00', vat: '423.00', total: '2773.00', vatOnDelivery: true } });
  });

  it('leaves the fee outside VAT when the setting is off or missing', () => {
    for (const vat of [{ registered: true, ratePercent: 18, onDelivery: false }, { registered: true, ratePercent: 18 }]) {
      expect(quoteOrder(input({ vat }))).toMatchObject({ ok: true, quote: { vat: '360.00', total: '2710.00', vatOnDelivery: false } });
    }
  });

  it('charges no VAT at all for a company that is not VAT registered', () => {
    const r = quoteOrder(input({ vat: { registered: false, ratePercent: 18, onDelivery: true } }));
    expect(r).toMatchObject({ ok: true, quote: { vat: '0.00', total: '2350.00', vatOnDelivery: false } });
  });

  it('adds nothing for free delivery or a pick-up', () => {
    const r = quoteOrder(input({ vat: { registered: true, ratePercent: 18, onDelivery: true }, delivery: { ruleId: 'pickup' } }));
    expect(r).toMatchObject({ ok: true, quote: { deliveryFee: '0.00', vat: '360.00', total: '2360.00' } });
  });

  it('rounds VAT on goods and fee together, half a cent up, as the invoice does', () => {
    const r = quoteOrder(
      input({ vat: { registered: true, ratePercent: 18, onDelivery: true }, lines: [{ productId: 'case', quantity: 1 }], delivery: { ruleId: 'district', district: 'Gampaha' } }),
    );
    // 499.99 + 300.00 = 799.99; 18 % = 143.9982 → 144.00 (vatOn of the accounting package).
    expect(r).toMatchObject({ ok: true, quote: { vat: centsText(Math.round(vatOn(799.99, 18) * 100)), total: '943.99' } });
  });
});

/** Goods exempt from VAT (roadmap 17): the shop charges VAT on the other goods only, and shows an exempt price without it. */
describe('goods exempt from VAT', () => {
  const rice = { ...product('rice', '250.00', 'Rice'), vatExempt: true };
  const products = new Map([['phone', product('phone', '1000.00', 'Phone')], ['rice', rice]]);
  const both = [{ productId: 'phone', quantity: 1 }, { productId: 'rice', quantity: 2 }];
  const vat = { registered: true, ratePercent: 18, onDelivery: true };

  it('charges VAT on the taxed goods and the delivery, and marks the exempt line', () => {
    const q = quote({ priceList: null, products, lines: both, vat });
    // (1,000.00 + 350.00) x 18 % = 243.00; 1,500.00 + 350.00 + 243.00.
    expect(q).toMatchObject({ subtotal: '1500.00', vat: '243.00', total: '2093.00', vatOnDelivery: true });
    expect(q.lines.map((l) => l.vatExempt)).toEqual([undefined, true]);
  });

  it('charges no VAT when everything is exempt, not even on the delivery', () => {
    expect(quote({ priceList: null, products, lines: [both[1]!], vat })).toMatchObject({ vat: '0.00', total: '850.00', vatOnDelivery: false });
  });

  it('shows an exempt price without VAT, and marks nothing for a company outside VAT', () => {
    expect(priceWithVat('250.00', vat, true)).toBe('250.00');
    expect(quote({ priceList: null, products, lines: both, vat: { registered: false, ratePercent: 18 } }).lines.some((l) => 'vatExempt' in l)).toBe(false);
  });
});
