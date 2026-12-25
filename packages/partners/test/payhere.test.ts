import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, partnerDataKeys } from '../src/crypto';
import { payhereCheckoutHash, payhereCheckoutUrl, readPayhereNotice } from '../src/payhere';
import { orderStatus, orderTurn, servicePrice } from '../src/service-words';

const md5 = (s: string) => createHash('md5').update(s).digest('hex').toUpperCase();
const secret = 'test-secret';
const notice = (over: Record<string, string> = {}, sign = secret) => {
  const f = { merchant_id: '1210000', order_id: 'c-1', payment_id: '3200', payhere_amount: '1180.00', payhere_currency: 'LKR', status_code: '2', ...over };
  return { ...f, md5sig: md5(`${f.merchant_id}${f.order_id}${f.payhere_amount}${f.payhere_currency}${f.status_code}${md5(sign)}`) };
};

describe('PayHere (design 12.5)', () => {
  it('signs a checkout as PayHere documents it', () => {
    expect(payhereCheckoutHash({ merchantId: '1210000', orderId: 'c-1', amount: '1180.00', currency: 'LKR', secret })).toBe(md5(`1210000c-11180.00LKR${md5(secret)}`));
    expect(payhereCheckoutUrl(true)).toContain('sandbox.');
    expect(payhereCheckoutUrl(false)).not.toContain('sandbox.');
  });
  it('reads a notice only when the merchant signed exactly these fields', () => {
    expect(readPayhereNotice(notice(), secret)).toEqual({ merchantId: '1210000', orderId: 'c-1', paymentId: '3200', amount: '1180.00', currency: 'LKR', status: 'paid' });
    expect(readPayhereNotice(notice({}, 'other'), secret)).toBeNull();
    expect(readPayhereNotice({ ...notice(), payhere_amount: '1.00' }, secret)).toBeNull();
    expect(readPayhereNotice({ ...notice(), order_id: 'c-2' }, secret)).toBeNull();
    expect(readPayhereNotice({ ...notice({ status_code: '-2' }), status_code: '2' }, secret)).toBeNull();
    expect(readPayhereNotice({ ...notice(), md5sig: '' }, secret)).toBeNull();
    expect(readPayhereNotice(notice({ status_code: '7' }), secret)).toBeNull();
    expect(readPayhereNotice(notice({ payhere_amount: '-5' }), secret)).toBeNull();
  });
  it('tells every outcome apart', () => {
    for (const [code, status] of [['0', 'pending'], ['-1', 'cancelled'], ['-2', 'failed'], ['-3', 'charged_back']] as const) expect(readPayhereNotice(notice({ status_code: code }), secret)?.status).toBe(status);
  });
});

describe('marketplace secrets and messages', () => {
  const keys = partnerDataKeys({ PARTNER_DATA_KEY: 'ab'.repeat(32) });
  it('use their own keys, bound to the partner or the order', () => {
    const m = encryptField('Private', 'service_message', 'order-1', keys.services);
    expect(m).toMatch(/^v1\./);
    expect(decryptField(m, 'service_message', 'order-1', keys.services)).toBe('Private');
    expect(() => decryptField(m, 'service_message', 'order-2', keys.services)).toThrow();
    expect(() => decryptField(m, 'service_message', 'order-1', keys.encryption)).toThrow();
    expect(() => decryptField(encryptField('s', 'gateway_secret', 'p', keys.encryption), 'account_no', 'p', keys.encryption)).toThrow();
  });
});

describe('order words', () => {
  it('say whose turn it is to each side', () => {
    expect(orderStatus('awaiting_payment', 'customer').label).toBe('Pay the provider');
    expect(orderStatus('awaiting_payment', 'provider').label).toBe('Waiting for payment');
    expect(orderTurn('delivered')).toBe('customer');
    expect(orderTurn('accepted')).toBeNull();
  });
  it('show a price with its kind and VAT', () => {
    expect(servicePrice({ kind: 'subscription', price: '15000.00', vatRateBp: 1800 })).toBe('LKR 15,000.00 + VAT a month');
    expect(servicePrice({ kind: 'from', price: '40000.00', vatRateBp: 0 })).toBe('From LKR 40,000.00');
    expect(servicePrice({ kind: 'quote', price: null, vatRateBp: 0 })).toBe('By quote');
  });
});
