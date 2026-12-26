/**
 * The price quote of a BookOne website order (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5, migration 089). Prices come from
 * BookOne, never from the browser: each line from the channel's price list (sale and quantity tiers included) or the sell
 * price, the delivery fee from the website's rules, VAT the way a BookOne sales invoice works it out. The quote is stored on
 * the order once (G25) and its invoice must match it (CG-C01).
 *
 * Basis, the same as a sales invoice (`createCommercialDocumentWithUser`): prices are before VAT; VAT is the rate on the goods
 * after discounts, half a cent up (`vatOn`). The delivery fee follows the company setting (v2.70.0): with VAT on delivery it is
 * a taxable invoice line and VAT is on goods − discount + fee; without, it is the invoice's freight, outside VAT. Total = goods
 * − discount + delivery + VAT. A company not registered for VAT charges no VAT, and exempt goods carry none (v2.105.0).
 */
import { channelPrice, unitPriceFor, type PriceListRaw } from './pricing';

export const QUOTE_VERSION = 1;
/** Most of one product a website order may ask for. */
export const MAX_QUOTE_QTY = 999;
export const MAX_QUOTE_LINES = 50;

export type DeliveryRule =
  | { id: string; kind: 'flat'; label: string; fee: string }
  | { id: string; kind: 'free_above'; label: string; fee: string; freeFrom: string }
  | { id: string; kind: 'by_district'; label: string; fees: Record<string, string>; otherFee: string | null }
  | { id: string; kind: 'pickup'; label: string; locationId: string };

export type QuoteProduct = { id: string; sku: string; name: string; sellPrice: string; updatedAt: string; /** Exempt from VAT: outside the VAT of the quote (roadmap 17). */ vatExempt?: boolean };

export type QuoteInput = {
  currency: string;
  /** The channel's price list, or null for the sell price. */
  priceList: PriceListRaw | null;
  /** onDelivery: the delivery fee carries VAT too (company setting, v2.70.0). Missing means outside VAT, as in R2a. */
  vat: { registered: boolean; ratePercent: number; onDelivery?: boolean };
  /** The products the order may contain (those on the channel), by id. */
  products: ReadonlyMap<string, QuoteProduct>;
  lines: ReadonlyArray<{ productId: string; quantity: number }>;
  rules: readonly DeliveryRule[];
  delivery: { ruleId: string; district?: string | null };
  now?: number;
};

export type QuoteLine = {
  productId: string;
  sku: string;
  name: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  lineTotal: string;
  source: 'price_list' | 'sell_price';
  /** Sold without VAT because the product is exempt. Absent on taxed lines and on quotes from before v2.105.0. */
  vatExempt?: true;
};

export type Quote = {
  version: typeof QUOTE_VERSION;
  currency: string;
  priceListId: string | null;
  lines: QuoteLine[];
  subtotal: string;
  discount: string;
  deliveryRuleId: string;
  district: string | null;
  deliveryFee: string;
  vatRatePercent: string;
  vat: string;
  total: string;
  /** VAT includes the delivery fee: the invoice carries the fee as a taxable delivery line. Absent in R2c quotes (= false). */
  vatOnDelivery?: boolean;
};

export type QuoteResult = { ok: true; quote: Quote } | { ok: false; code: QuoteRefusal; message: string };
export type QuoteRefusal = 'EMPTY' | 'TOO_MANY_LINES' | 'BAD_QUANTITY' | 'NOT_ON_CHANNEL' | 'NO_DELIVERY' | 'BAD_PRICE';

const MONEY = /^\d+(\.\d{1,2})?$/;

/** Exact cents of a money string ("1000", "1000.5", "1000.50"); null when it is not one. */
export function moneyCents(value: string | null | undefined): number | null {
  const raw = (value ?? '').trim();
  if (!MONEY.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

export function centsText(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** VAT on net cents, half a cent up: the same rule as @bookone/accounting `vatOn` (a test holds them equal). */
export function vatCents(netCents: number, ratePercent: number): number {
  return Math.round(Number(((netCents * ratePercent) / 100).toFixed(4)));
}

/** The delivery fee a rule gives for these goods, or null when it does not deliver there. */
export function deliveryFeeCents(rule: DeliveryRule, goodsCents: number, district: string | null): number | null {
  switch (rule.kind) {
    case 'flat':
      return moneyCents(rule.fee);
    case 'free_above': {
      const from = moneyCents(rule.freeFrom);
      const fee = moneyCents(rule.fee);
      if (from === null || fee === null) return null;
      return goodsCents >= from ? 0 : fee;
    }
    case 'by_district': {
      const key = (district ?? '').trim().toLowerCase();
      const hit = Object.entries(rule.fees).find(([d]) => d.trim().toLowerCase() === key);
      if (hit) return moneyCents(hit[1]);
      return rule.otherFee === null ? null : moneyCents(rule.otherFee);
    }
    case 'pickup':
      return 0;
  }
}

function refuse(code: QuoteRefusal, message: string): QuoteResult {
  return { ok: false, code, message };
}

export function quoteOrder(input: QuoteInput): QuoteResult {
  // One line per product; quantities of repeated products add up.
  const wanted = new Map<string, number>();
  for (const l of input.lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) return refuse('BAD_QUANTITY', 'Each quantity is a whole number of at least 1.');
    wanted.set(l.productId, (wanted.get(l.productId) ?? 0) + l.quantity);
  }
  if (wanted.size === 0) return refuse('EMPTY', 'The cart is empty.');
  if (wanted.size > MAX_QUOTE_LINES) return refuse('TOO_MANY_LINES', `An order can have up to ${MAX_QUOTE_LINES} products.`);

  const now = input.now ?? Date.now();
  const lines: QuoteLine[] = [];
  let goods = 0;
  let taxedGoods = 0;
  let hasTaxed = false;
  for (const [productId, quantity] of wanted) {
    if (quantity > MAX_QUOTE_QTY) return refuse('BAD_QUANTITY', `Up to ${MAX_QUOTE_QTY} of one product per order.`);
    const product = input.products.get(productId);
    if (!product) return refuse('NOT_ON_CHANNEL', 'A product in the cart is no longer sold here.');
    const price = channelPrice(product, input.priceList, input.currency, now);
    const unit = moneyCents(unitPriceFor(price, quantity));
    if (unit === null) return refuse('BAD_PRICE', `${product.name} has no price.`);
    const lineTotal = unit * quantity;
    goods += lineTotal;
    if (!product.vatExempt) {
      taxedGoods += lineTotal;
      hasTaxed = true;
    }
    lines.push({
      productId,
      sku: product.sku,
      name: product.name,
      quantity: String(quantity),
      unitPrice: centsText(unit),
      discount: '0.00',
      lineTotal: centsText(lineTotal),
      source: input.priceList?.entries.has(productId) ? 'price_list' : 'sell_price',
      ...(input.vat.registered && product.vatExempt ? { vatExempt: true as const } : {}),
    });
  }

  const rule = input.rules.find((r) => r.id === input.delivery.ruleId);
  const district = input.delivery.district?.trim() || null;
  const fee = rule ? deliveryFeeCents(rule, goods, district) : null;
  if (!rule || fee === null) {
    return refuse('NO_DELIVERY', district ? `This shop does not deliver to ${district}.` : 'Choose how to receive the order.');
  }

  const discount = 0;
  const rate = input.vat.registered ? input.vat.ratePercent : 0;
  // Delivery follows the goods: with only exempt goods in the basket there is no VAT on it.
  const onDelivery = rate > 0 && hasTaxed && input.vat.onDelivery === true;
  const vat = rate > 0 ? vatCents(taxedGoods - discount + (onDelivery ? fee : 0), rate) : 0;
  return {
    ok: true,
    quote: {
      version: QUOTE_VERSION,
      currency: input.currency,
      priceListId: input.priceList?.id ?? null,
      lines,
      subtotal: centsText(goods),
      discount: centsText(discount),
      deliveryRuleId: rule.id,
      district,
      deliveryFee: centsText(fee),
      vatRatePercent: String(rate),
      vat: centsText(vat),
      total: centsText(goods - discount + fee + vat),
      vatOnDelivery: onDelivery,
    },
  };
}

/** A total the browser showed agrees with BookOne's quote only to the cent. */
export function sameTotal(clientTotal: string | null | undefined, quote: Pick<Quote, 'total'>): boolean {
  const c = moneyCents(clientTotal);
  return c !== null && c === moneyCents(quote.total);
}

/** What the shop shows as a line's price "VAT included": the price plus its own VAT. The checkout total is the quote's. */
export function priceWithVat(unitPrice: string, vat: QuoteInput['vat'], vatExempt = false): string {
  const cents = moneyCents(unitPrice) ?? 0;
  return centsText(vat.registered && !vatExempt ? cents + vatCents(cents, vat.ratePercent) : cents);
}
