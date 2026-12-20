import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { accrueSql, plant, referralWorld } from '../partner-fixtures';

/**
 * CG-R01: every cleared payment of an attributed company earns its commission once, at the locked rate, and only while
 * the attribution is in force (migration 103; design 9.4).
 */
const early = randomUUID();
let wrongRef = '';
let outsideRef = '';
let missingRef = '';

detector('CG-R01', [
  {
    name: 'accepts a payment with its commission at the rate, and one that cleared today without one yet',
    plant: async (h, c) => {
      const w = await referralWorld(h, c);
      await plant(h, accrueSql(w, '150.00'));
      await plant(
        h,
        `INSERT INTO platform_payments(invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
         VALUES ('${w.invoice}','${c.tenant}','${c.tenant}','payment','bank_transfer',100,(now() AT TIME ZONE 'Asia/Colombo')::date,(now() AT TIME ZONE 'Asia/Colombo')::date);`,
      );
    },
    expect: () => [],
  },
  {
    name: 'finds a payment the commission job missed, with the commission due',
    plant: async (h, c) => {
      const w = await referralWorld(h, c);
      missingRef = w.payment;
    },
    expect: () => [{ subject: { kind: 'missing', ref: missingRef }, difference: '15000', severity: 'high' }],
  },
  {
    name: 'finds a commission of the wrong amount, by how much',
    plant: async (h, c) => {
      const w = await referralWorld(h, c);
      await plant(h, accrueSql(w, '160.00'));
      wrongRef = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE payment_id = '${w.payment}'`);
    },
    expect: () => [{ subject: { kind: 'wrong', ref: wrongRef }, difference: '1000' }],
  },
  {
    name: 'finds a commission for a payment that cleared before the attribution started',
    plant: async (h, c) => {
      const w = await referralWorld(h, c);
      await plant(
        h,
        `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
         VALUES ('${early}','${w.invoice}','${c.tenant}','${c.tenant}','payment','bank_transfer',100,(now() AT TIME ZONE 'Asia/Colombo')::date - 60,(now() AT TIME ZONE 'Asia/Colombo')::date - 60);
         ${accrueSql(w, '150.00')}
         ${accrueSql(w, '12.71', early)}`,
      );
      outsideRef = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE payment_id = '${early}'`);
    },
    expect: () => [{ subject: { kind: 'outside', ref: outsideRef }, difference: '1271' }],
  },
]);
