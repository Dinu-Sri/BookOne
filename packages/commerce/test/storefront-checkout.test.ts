import { describe, expect, it } from 'vitest';
import {
  colomboDate,
  colomboDay,
  holdExpired,
  nextSequence,
  phoneKey,
  readCart,
  readCheckout,
  siteCode,
  siteOrderInput,
  siteOrderNumber,
  sitePaymentMethods,
  trackingStage,
} from '../src/storefront-checkout';
import { emptyDelivery, validateDelivery, withDeliveryDefaults, type SiteDelivery } from '../src/site-builder';
import { quoteOrder, type QuoteProduct } from '../src/storefront-quote';

const delivery: SiteDelivery = {
  ...emptyDelivery(),
  rules: [
    { id: 'courier', kind: 'by_district', label: 'Courier', fees: { Colombo: '300.00', Kandy: '350.00' }, otherFee: null },
    { id: 'pickup', kind: 'pickup', label: 'Collect from the shop', locationId: 'loc-1' },
  ],
  cod: true,
  bankTransfer: true,
};

function body(over: Record<string, unknown> = {}) {
  return {
    checkoutId: 'chk_0001abcd',
    customer: { name: 'Nimal Perera', phone: '077 123 4567', email: 'Nimal@Example.com' },
    address: { line1: '12 Temple Road', city: 'Kandy', district: 'kandy' },
    note: 'Call before coming',
    deliveryRuleId: 'courier',
    payment: 'cod',
    lines: [{ productId: 'p1', quantity: 2 }],
    clientTotal: '1530.00',
    ...over,
  };
}

describe('website checkout: what a shopper may send', () => {
  it('reads a good checkout, with the phone and district tidied', () => {
    const r = readCheckout(body(), { delivery });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.checkout.customer).toEqual({ name: 'Nimal Perera', phone: '0771234567', email: 'nimal@example.com' });
    expect(r.checkout.address).toEqual({ line1: '12 Temple Road', city: 'Kandy', district: 'Kandy' });
    expect(r.checkout.payment).toBe('cod');
  });

  it('names each bad field in plain words', () => {
    const r = readCheckout(
      body({ customer: { name: 'N', phone: '011 234 5678', email: 'not-an-email' }, address: { line1: 'x', city: '', district: 'Atlantis' }, payment: 'card' }),
      { delivery },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['city', 'district', 'email', 'line1', 'name', 'payment', 'phone']);
    expect(r.errors.phone).toMatch(/Sri Lankan mobile/);
  });

  it('needs no address when the customer collects from the shop', () => {
    const r = readCheckout(body({ deliveryRuleId: 'pickup', address: {} }), { delivery });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.checkout.address).toEqual({ line1: '', city: '', district: null });
  });

  it('refuses a way to pay the website has turned off', () => {
    const r = readCheckout(body({ payment: 'bank_transfer' }), { delivery: { ...delivery, bankTransfer: false } });
    expect(r.ok).toBe(false);
    expect(sitePaymentMethods({ cod: true, bankTransfer: false })).toEqual(['cod']);
  });

  it('refuses an empty cart, odd quantities and a missing checkout id', () => {
    expect(readCart([])).toMatchObject({ ok: false });
    expect(readCart([{ productId: 'p1', quantity: 1.5 }])).toMatchObject({ ok: false });
    expect(readCart([{ productId: 'p1', quantity: 1000 }])).toMatchObject({ ok: false });
    expect(readCheckout(body({ checkoutId: 'x' }), { delivery })).toMatchObject({ ok: false, message: /Reload/ });
  });

  it('refuses angle brackets and control characters in names and notes', () => {
    const r = readCheckout(body({ customer: { name: '<script>', phone: '0771234567' }, note: 'a\u0007b' }), { delivery });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['name', 'note']);
  });
});

describe('website order numbers', () => {
  it('are SITECODE-yymmdd-nnnn in Sri Lanka time', () => {
    const at = new Date('2026-12-14T20:00:00.000Z'); // 01:30 on 15 Dec in Colombo
    expect(siteCode('colombo-office')).toBe('COLOMBOO');
    expect(siteCode('a-b')).toBe('AB');
    expect(colomboDay(at)).toBe('261215');
    expect(colomboDate(at)).toBe('2026-12-15');
    expect(siteOrderNumber('lanka-transport', at, 7)).toBe('LANKATRA-261215-0007');
  });

  it('count up within the day from the numbers already used', () => {
    const at = new Date('2026-12-15T05:00:00.000Z');
    expect(nextSequence('shop', at, [])).toBe(1);
    expect(nextSequence('shop', at, ['SHOP-261215-0001', 'SHOP-261215-0009', 'SHOP-261214-0044', 'OTHER-261215-0050'])).toBe(10);
  });
});

describe('the order a checkout makes', () => {
  const products = new Map<string, QuoteProduct>([['p1', { id: 'p1', sku: 'TEA-1', name: 'Ceylon tea', sellPrice: '590.00', updatedAt: '2026-12-01T00:00:00Z' }]]);

  it('takes every amount from the quote, and the delivery fee as shipping', () => {
    const quoted = quoteOrder({
      currency: 'LKR',
      priceList: null,
      vat: { registered: true, ratePercent: 18 },
      products,
      lines: [{ productId: 'p1', quantity: 2 }],
      rules: delivery.rules,
      delivery: { ruleId: 'courier', district: 'Kandy' },
    });
    expect(quoted.ok).toBe(true);
    if (!quoted.ok) return;
    const r = readCheckout(body({ clientTotal: quoted.quote.total }), { delivery });
    if (!r.ok) throw new Error('checkout');
    const order = siteOrderInput({ quote: quoted.quote, checkout: r.checkout, externalId: 'SHOP-261215-0001', placedAt: '2026-12-15T05:00:00.000Z', rule: delivery.rules[0]! });
    expect(order.lines).toEqual([
      { externalLineId: 'L1', sku: 'TEA-1', description: 'Ceylon tea', quantity: '2', unitPrice: '590.00', discountAmount: '0.00', taxAmount: '0' },
    ]);
    expect(order).toMatchObject({
      shippingAmount: '350.00',
      taxAmount: '212.40',
      total: '1742.40',
      payment: { status: 'pending', method: 'cod', amount: '1742.40' },
      delivery: { method: 'Courier', fee: '350.00' },
      shippingAddress: { line1: '12 Temple Road', city: 'Kandy', district: 'Kandy', country: 'LK' },
      customerNote: 'Call before coming',
    });
    // The arithmetic CG-C01 checks: lines + delivery + VAT = total.
    expect(Number(order.lines[0]!.unitPrice) * 2 + Number(order.shippingAmount) + Number(order.taxAmount)).toBeCloseTo(Number(order.total), 2);
  });
});

describe('website order settings', () => {
  it('default to posting when staff confirm and holding stock for 48 hours', () => {
    expect(withDeliveryDefaults({ rules: [], cod: true, bankTransfer: false } as never)).toMatchObject({ postOn: 'confirm', holdHours: 48 });
    expect(withDeliveryDefaults(null)).toMatchObject({ cod: true, bankTransfer: false, postOn: 'confirm', holdHours: 48 });
  });

  it('take only the offered choices', () => {
    expect(validateDelivery({ rules: [], cod: true, postOn: 'placement', holdHours: '72' }, [])).toMatchObject({ ok: true, delivery: { postOn: 'placement', holdHours: 72 } });
    expect(validateDelivery({ rules: [], postOn: 'never' }, [])).toMatchObject({ ok: false });
    expect(validateDelivery({ rules: [], holdHours: 5 }, [])).toMatchObject({ ok: false });
  });

  it('expire a hold after the chosen hours', () => {
    const placed = '2026-12-15T00:00:00.000Z';
    expect(holdExpired(placed, 48, Date.parse('2026-12-16T23:59:00.000Z'))).toBe(false);
    expect(holdExpired(placed, 48, Date.parse('2026-12-17T00:00:00.000Z'))).toBe(true);
  });
});

describe('Track my order', () => {
  it('compares the last nine digits of a phone number', () => {
    expect(phoneKey('+94 77 123 4567')).toBe(phoneKey('0771234567'));
    expect(phoneKey('')).toBe('');
  });

  it('says where an order is in a shopper’s words', () => {
    expect(trackingStage({ status: 'needs_review', documentId: null, fulfilment: { status: 'unfulfilled' } }).stage).toBe('placed');
    expect(trackingStage({ status: 'posted', documentId: 'd', fulfilment: { status: 'confirmed' } }).label).toBe('Confirmed');
    expect(trackingStage({ status: 'posted', documentId: 'd', fulfilment: { status: 'shipped' } }).label).toBe('On the way');
    expect(trackingStage({ status: 'posted', documentId: 'd', fulfilment: { status: 'delivered' } }).label).toBe('Delivered');
    expect(trackingStage({ status: 'cancelled', documentId: null }).label).toBe('Cancelled');
  });
});
