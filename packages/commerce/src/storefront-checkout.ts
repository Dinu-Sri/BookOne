/**
 * Checkout of a BookOne website (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.5, release R2c). Pure: what a shopper may send,
 * which products a website order may contain, the shop's order number, and the CommerceBridge order built from BookOne's
 * own price quote. The service (`placeSiteOrder`) stores the order, holds its stock and posts it; CG-C01 checks the invoice
 * against the quote.
 *
 * Money rule: every price, the delivery fee, VAT and the total come from the quote (`quoteOrder`), never from the browser.
 * The browser's total is only compared, to the cent, so a shopper never pays a price they were not shown.
 */
import { visibleTree, type CatalogBundle } from './catalog';
import { MAX_QUOTE_LINES, MAX_QUOTE_QTY, type DeliveryRule, type Quote, type QuoteProduct } from './storefront-quote';
import { isSriLankanMobile, normalisePhone, SRI_LANKA_DISTRICTS, type FieldErrors, type SiteDelivery } from './site-builder';
import type { OrderInput } from './types';

/** How a website order is paid: cash or bank transfer (design D3), or by card through the website's own gateway (R4, D4). */
export const SITE_PAYMENT_METHODS = ['cod', 'bank_transfer', 'payhere'] as const;
export type SitePaymentMethod = (typeof SITE_PAYMENT_METHODS)[number];
export const SITE_PAYMENT_LABELS: Record<SitePaymentMethod, string> = {
  cod: 'Cash on delivery',
  bank_transfer: 'Bank transfer',
  payhere: 'Card (PayHere)',
};

/** The method that is paid on the gateway's page before the order reaches the books. */
export const SITE_CARD_METHOD: SitePaymentMethod = 'payhere';
/** An order whose card payment does not arrive gives its stock back after this. */
export const SITE_CARD_HOLD_HOURS = 2;

/** The reason an order of a website shows while it waits for staff. */
export const SITE_WAITING_REASON = 'Waiting for confirmation.';
export const SITE_CARD_REASON = 'Waiting for the card payment. It posts by itself once PayHere confirms the money.';

export type SiteCartLine = { productId: string; quantity: number };

export type SiteCheckout = {
  /** The shop's id for this checkout; a repeated checkout id makes one order (design 5.5 step 3). */
  checkoutId: string;
  customer: { name: string; phone: string; email: string | null };
  address: { line1: string; city: string; district: string | null };
  note: string | null;
  deliveryRuleId: string;
  payment: SitePaymentMethod;
  lines: SiteCartLine[];
  /** The total the shopper was shown. Compared with the quote to the cent. */
  clientTotal: string;
};

const UUIDISH = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[A-Za-z]{2,}$/;
const CONTROL = /[\u0000-\u001f\u007f<>]/;

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max + 1) : '';
}

/** A cart as the shop sends it: product ids and whole quantities. */
export function readCart(raw: unknown): { ok: true; lines: SiteCartLine[] } | { ok: false; message: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, message: 'The cart is empty.' };
  if (raw.length > MAX_QUOTE_LINES) return { ok: false, message: `An order can have up to ${MAX_QUOTE_LINES} products.` };
  const lines: SiteCartLine[] = [];
  for (const item of raw) {
    const row = (item ?? {}) as Record<string, unknown>;
    const productId = typeof row.productId === 'string' ? row.productId.trim() : '';
    const quantity = typeof row.quantity === 'number' ? row.quantity : Number(row.quantity);
    if (!productId || productId.length > 64) return { ok: false, message: 'A product in the cart is not known.' };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUOTE_QTY) {
      return { ok: false, message: `Each quantity is a whole number from 1 to ${MAX_QUOTE_QTY}.` };
    }
    lines.push({ productId, quantity });
  }
  return { ok: true, lines };
}

/**
 * Checks a checkout form. Field errors are keyed by the form's field names, in words a shopper understands.
 * `rules` are the website's delivery choices; a pickup choice needs no address district.
 */
export function readCheckout(
  raw: unknown,
  site: { delivery: SiteDelivery },
): { ok: true; checkout: SiteCheckout } | { ok: false; errors: FieldErrors; message?: string } {
  const body = (raw ?? {}) as Record<string, unknown>;
  const errors: FieldErrors = {};
  const customer = (body.customer ?? {}) as Record<string, unknown>;
  const address = (body.address ?? {}) as Record<string, unknown>;

  const checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId.trim() : '';
  if (!UUIDISH.test(checkoutId)) return { ok: false, errors: {}, message: 'Reload the page and try again.' };

  const name = text(customer.name, 80);
  if (name.length < 2 || name.length > 80 || CONTROL.test(name)) errors.name = 'Your name, 2 to 80 characters.';
  const phoneRaw = text(customer.phone, 20);
  const phone = normalisePhone(phoneRaw);
  if (!isSriLankanMobile(phoneRaw)) errors.phone = 'A Sri Lankan mobile number, e.g. 077 123 4567.';
  const emailRaw = text(customer.email, 254);
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  if (email && (!EMAIL.test(email) || email.length > 254)) errors.email = 'An email address like name@example.com, or leave it empty.';

  const deliveryRuleId = typeof body.deliveryRuleId === 'string' ? body.deliveryRuleId : '';
  const rule = site.delivery.rules.find((r) => r.id === deliveryRuleId);
  if (!rule) errors.delivery = 'Choose how to receive the order.';
  const pickup = rule?.kind === 'pickup';

  const line1 = text(address.line1, 200);
  const city = text(address.city, 60);
  const districtRaw = text(address.district, 40);
  const district = (SRI_LANKA_DISTRICTS as readonly string[]).find((d) => d.toLowerCase() === districtRaw.toLowerCase()) ?? null;
  if (!pickup) {
    if (line1.length < 4 || line1.length > 200 || CONTROL.test(line1)) errors.line1 = 'The delivery address, 4 to 200 characters.';
    if (city.length < 2 || city.length > 60 || CONTROL.test(city)) errors.city = 'The town or city.';
    if (!district) errors.district = 'Choose the district.';
  }

  const payment = body.payment as SitePaymentMethod;
  if (!SITE_PAYMENT_METHODS.includes(payment) || !paymentAllowed(site.delivery, payment)) errors.payment = 'Choose how to pay.';
  if (payment === SITE_CARD_METHOD && !email && !errors.email) errors.email = 'Your email address: the card payment page needs it.';

  const noteRaw = text(body.note, 500);
  if (noteRaw.length > 500 || CONTROL.test(noteRaw)) errors.note = 'A note of up to 500 characters.';

  const cart = readCart(body.lines);
  const clientTotal = typeof body.clientTotal === 'string' || typeof body.clientTotal === 'number' ? String(body.clientTotal) : '';
  if (!cart.ok) return { ok: false, errors, message: cart.message };
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    checkout: {
      checkoutId,
      customer: { name, phone, email },
      address: { line1: pickup ? '' : line1, city: pickup ? '' : city, district: pickup ? null : district },
      note: noteRaw || null,
      deliveryRuleId,
      payment,
      lines: cart.lines,
      clientTotal,
    },
  };
}

export function paymentAllowed(delivery: Pick<SiteDelivery, 'cod' | 'bankTransfer' | 'card'>, method: SitePaymentMethod): boolean {
  return method === 'cod' ? delivery.cod : method === 'bank_transfer' ? delivery.bankTransfer : delivery.card === true;
}

/** The ways to pay a website shows, in order. */
export function sitePaymentMethods(delivery: Pick<SiteDelivery, 'cod' | 'bankTransfer' | 'card'>): SitePaymentMethod[] {
  return SITE_PAYMENT_METHODS.filter((m) => paymentAllowed(delivery, m));
}

/**
 * Products a website order may contain: active, sellable products on the website's channel (published or linked), and the
 * variants shown under a product on the channel. A variable product's parent is not itself bought.
 */
export function siteOrderableProducts(b: CatalogBundle): Map<string, QuoteProduct> {
  const out = new Map<string, QuoteProduct>();
  const add = (p: CatalogBundle['products'][number]) => {
    if (!p.sellable || !p.isActive || p.archived) return;
    out.set(p.id, { id: p.id, sku: p.sku, name: p.name, sellPrice: p.sellPrice, updatedAt: p.updatedAt, vatExempt: p.taxStatus === 'exempt' });
  };
  for (const { product, variants } of visibleTree(b, 'published')) {
    if (variants.length) variants.forEach(add);
    else if (!(product.productType === 'variable' || product.productOptions.length > 0)) add(product);
  }
  return out;
}

/** The website's code in its order numbers: its name in capitals without hyphens, up to 8 characters. */
export function siteCode(siteName: string): string {
  const code = siteName.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 8);
  return code || 'SHOP';
}

/** The day an order number carries, in Sri Lanka time (UTC+05:30), as yymmdd. */
export function colomboDay(at: Date): string {
  const local = new Date(at.getTime() + 330 * 60_000);
  return local.toISOString().slice(2, 10).replace(/-/g, '');
}

/** The calendar date in Sri Lanka (UTC+05:30), yyyy-mm-dd: a website order's invoice date. */
export function colomboDate(at: Date): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** The shop's order number: `{SITECODE}-{yymmdd}-{nnnn}` (design 5.5 step 3). */
export function siteOrderNumber(siteName: string, at: Date, sequence: number): string {
  return `${siteCode(siteName)}-${colomboDay(at)}-${String(sequence).padStart(4, '0')}`;
}

/** The next sequence number for the day, from the order numbers the website already used that day. */
export function nextSequence(siteName: string, at: Date, existing: readonly string[]): number {
  const prefix = `${siteCode(siteName)}-${colomboDay(at)}-`;
  let max = 0;
  for (const id of existing) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return max + 1;
}

/** The idempotency key of a checkout: one order per website and checkout id. */
export function siteIdempotencyKey(siteId: string, checkoutId: string): string {
  return `site:${siteId}:${checkoutId}`;
}

/**
 * The CommerceBridge order of a website checkout, built only from the quote: each line's price, the delivery fee as
 * shipping (the invoice's freight), the quote's VAT as the order's tax and its total. Payment is pending: cash on delivery
 * and bank transfer are received later in Sales → Receive payments.
 */
export function siteOrderInput(args: {
  quote: Quote;
  checkout: SiteCheckout;
  externalId: string;
  placedAt: string;
  rule: DeliveryRule;
}): OrderInput {
  const { quote, checkout, rule } = args;
  return {
    externalId: args.externalId,
    displayNumber: args.externalId,
    currency: quote.currency,
    placedAt: args.placedAt,
    sourceTimezone: 'Asia/Colombo',
    customer: { name: checkout.customer.name, phone: checkout.customer.phone, ...(checkout.customer.email ? { email: checkout.customer.email } : {}) },
    lines: quote.lines.map((l, i) => ({
      externalLineId: `L${i + 1}`,
      sku: l.sku,
      description: l.name,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountAmount: l.discount,
      taxAmount: '0',
    })),
    shippingAmount: quote.deliveryFee,
    discountAmount: quote.discount,
    taxAmount: quote.vat,
    total: quote.total,
    payment: { status: 'pending', method: checkout.payment, amount: quote.total },
    shippingAddress:
      rule.kind === 'pickup'
        ? null
        : {
            name: checkout.customer.name,
            phone: checkout.customer.phone,
            line1: checkout.address.line1,
            city: checkout.address.city,
            district: checkout.address.district ?? undefined,
            country: 'LK',
          },
    delivery: { method: rule.label, fee: quote.deliveryFee },
    ...(checkout.note ? { customerNote: checkout.note } : {}),
  };
}

/** Whether an unconfirmed order has held its stock for longer than the website allows. */
export function holdExpired(placedAt: string, holdHours: number, now: number = Date.now()): boolean {
  const t = Date.parse(placedAt);
  return Number.isFinite(t) && now - t >= holdHours * 3_600_000;
}

/** The last nine digits of a phone number, the part "Track my order" compares. */
export function phoneKey(phone: string | null | undefined): string {
  return (phone ?? '').replace(/\D/g, '').slice(-9);
}

/** What "Track my order" says about an order, in a shopper's words. */
export function trackingStage(order: {
  status: string;
  documentId: string | null;
  fulfilment?: { status?: string; shipments?: unknown[] } | null;
  snapshot?: { payment?: { method?: string; status?: string } | null } | null;
}): { stage: 'placed' | 'confirmed' | 'dispatched' | 'delivered' | 'cancelled'; label: string } {
  if (order.status === 'cancelled' || order.status === 'refunded') return { stage: 'cancelled', label: 'Cancelled' };
  const f = order.fulfilment?.status ?? 'unfulfilled';
  if (f === 'delivered') return { stage: 'delivered', label: 'Delivered' };
  if (f === 'returned') return { stage: 'cancelled', label: 'Returned' };
  if (f === 'shipped' || f === 'out_for_delivery') return { stage: 'dispatched', label: 'On the way' };
  if (order.documentId || f === 'confirmed' || f === 'picking' || f === 'packed') return { stage: 'confirmed', label: 'Confirmed' };
  const pay = order.snapshot?.payment;
  if (pay?.method === SITE_CARD_METHOD && pay.status !== 'paid') return { stage: 'placed', label: 'Placed, waiting for the card payment' };
  return { stage: 'placed', label: 'Placed, waiting for the shop to confirm' };
}
