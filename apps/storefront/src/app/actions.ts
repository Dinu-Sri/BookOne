'use server';

import { apiPost } from '@/lib/api';
import { openShop } from '@/lib/shop';
import type { ApiError, Quote, Receipt, TrackedOrder } from '@/lib/types';

/**
 * The browser's three calls, passed on to the Storefront API from this server (design 5.3): the shopper's browser never sees
 * the secret or the ERP's address. BookOne prices, checks and records everything.
 */
type Lines = { productId: string; quantity: number }[];

function cleanLines(raw: unknown): Lines {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 50)
    .map((l) => ({ productId: String((l as { productId?: unknown })?.productId ?? ''), quantity: Math.floor(Number((l as { quantity?: unknown })?.quantity)) }))
    .filter((l) => /^[0-9a-f-]{36}$/i.test(l.productId) && l.quantity > 0 && l.quantity <= 999);
}

const CLOSED: ApiError = { ok: false, status: 409, code: 'INBOUND_PAUSED', error: 'This shop is closed for now.' };

export async function quoteCart(lines: unknown, deliveryRuleId: string, district: string | null): Promise<{ ok: true; quote: Quote } | ApiError> {
  const open = await openShop();
  if (!open) return CLOSED;
  return apiPost<{ quote: Quote }>(open.ctx, 'quote', { lines: cleanLines(lines), deliveryRuleId: String(deliveryRuleId).slice(0, 40), district: district ? String(district).slice(0, 40) : null });
}

export type PlaceOrderInput = {
  checkoutId: string;
  customer: { name: string; phone: string; email: string };
  address: { line1: string; city: string; district: string };
  note: string;
  deliveryRuleId: string;
  payment: string;
  lines: Lines;
  clientTotal: string;
  turnstileToken: string | null;
};

export async function placeOrder(input: PlaceOrderInput): Promise<({ ok: true } & Receipt) | ApiError> {
  const open = await openShop();
  if (!open) return CLOSED;
  const s = (v: unknown, max: number) => String(v ?? '').slice(0, max);
  return apiPost<Receipt>(open.ctx, 'checkout', {
    checkoutId: s(input.checkoutId, 64),
    customer: { name: s(input.customer?.name, 80), phone: s(input.customer?.phone, 20), email: s(input.customer?.email, 254) || undefined },
    address: { line1: s(input.address?.line1, 200), city: s(input.address?.city, 60), district: s(input.address?.district, 40) },
    note: s(input.note, 500) || undefined,
    deliveryRuleId: s(input.deliveryRuleId, 40),
    payment: s(input.payment, 20),
    lines: cleanLines(input.lines),
    clientTotal: s(input.clientTotal, 20),
    ...(input.turnstileToken ? { turnstileToken: s(input.turnstileToken, 2048) } : {}),
  });
}

/** For the page PayHere sends the shopper back to: has the money arrived? */
export async function cardPaymentState(orderNumber: string, phone: string): Promise<'paid' | 'cancelled' | 'waiting'> {
  const open = await openShop();
  if (!open) return 'waiting';
  const r = await apiPost<{ order: TrackedOrder }>(open.ctx, 'track', { orderNumber: String(orderNumber).slice(0, 40), phone: String(phone).slice(0, 20) });
  if (!r.ok) return 'waiting';
  return r.order.stage === 'cancelled' ? 'cancelled' : r.order.paid ? 'paid' : 'waiting';
}

export type TrackState = { order: TrackedOrder | null; error: string | null; orderNumber: string; phone: string };

export async function trackOrder(_prev: TrackState, form: FormData): Promise<TrackState> {
  const orderNumber = String(form.get('orderNumber') ?? '').trim().slice(0, 40);
  const phone = String(form.get('phone') ?? '').trim().slice(0, 20);
  const open = await openShop();
  if (!open) return { order: null, error: CLOSED.error, orderNumber, phone };
  if (!orderNumber || !phone) return { order: null, error: 'Enter the order number and the mobile number.', orderNumber, phone };
  const r = await apiPost<{ order: TrackedOrder }>(open.ctx, 'track', { orderNumber, phone });
  if (!r.ok) return { order: null, error: r.status === 404 ? 'No order was found with this order number and mobile number.' : r.error, orderNumber, phone };
  return { order: r.order, error: null, orderNumber, phone };
}
