import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * PayHere as the provider's own merchant (docs/PARTNER_PROGRAMME_DESIGN.md 12.5, M1): the customer's browser posts a signed form to
 * PayHere's hosted page, the money settles to the provider, and PayHere's server tells BookOne. The signature of both is an MD5 with
 * the merchant's secret, as PayHere defines it; nothing here sends or stores the secret.
 */
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();

export const payhereCheckoutUrl = (sandbox: boolean) => (sandbox ? 'https://sandbox.payhere.lk/pay/checkout' : 'https://www.payhere.lk/pay/checkout');

export function payhereCheckoutHash(i: { merchantId: string; orderId: string; amount: string; currency: string; secret: string }): string {
  return md5(`${i.merchantId}${i.orderId}${i.amount}${i.currency}${md5(i.secret)}`);
}

export type PayhereNotice = { merchantId: string; orderId: string; paymentId: string; amount: string; currency: string; status: 'paid' | 'pending' | 'cancelled' | 'failed' | 'charged_back' };

const STATUS: Record<string, PayhereNotice['status']> = { '2': 'paid', '0': 'pending', '-1': 'cancelled', '-2': 'failed', '-3': 'charged_back' };

/** The notice, when it is complete and its signature is the merchant's; null otherwise. */
export function readPayhereNotice(form: Record<string, string>, secret: string): PayhereNotice | null {
  const { merchant_id, order_id, payment_id, payhere_amount, payhere_currency, status_code, md5sig } = form;
  if (!merchant_id || !order_id || !payment_id || !payhere_amount || !payhere_currency || !status_code || !md5sig) return null;
  const expected = Buffer.from(md5(`${merchant_id}${order_id}${payhere_amount}${payhere_currency}${status_code}${md5(secret)}`));
  const given = Buffer.from(md5sig.toUpperCase());
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const status = STATUS[status_code];
  if (!status || !/^\d{1,12}(\.\d{1,2})?$/.test(payhere_amount)) return null;
  return { merchantId: merchant_id, orderId: order_id, paymentId: payment_id, amount: payhere_amount, currency: payhere_currency, status };
}
