import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { accrueSql, plant, referralWorld } from '../partner-fixtures';

/**
 * CG-R02: a refund or chargeback of an invoice that earned commission takes back its share (migration 103; design 9.4).
 * The world: LKR 1,180 paid, LKR 150.00 commission. A refund of LKR 590 calls for LKR 75.00 back.
 */
let refundId = randomUUID();
const refundSql = (invoice: string, tenant: string, id: string = refundId, amount = 590, kind = 'refund', days = 3) =>
  `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on)
   VALUES ('${id}','${invoice}','${tenant}','${tenant}','${kind}','bank_transfer',${amount},(now() AT TIME ZONE 'Asia/Colombo')::date - ${days});`;
const clawSql = (partner: string, attribution: string, accrue: string, payment: string, amount: string) =>
  `INSERT INTO partner_commission_entries(partner_id,kind,attribution_id,accrue_id,payment_id,amount,created_by)
   VALUES ('${partner}','clawback','${attribution}','${accrue}','${payment}',${amount},'job');`;

detector('CG-R02', [
  {
    name: 'accepts a refund with its clawback, and a refund from today not yet handled',
    plant: async (h, c) => {
      const w = await referralWorld(h, c);
      await plant(h, accrueSql(w, '150.00'));
      const acc = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE kind = 'accrue' AND payment_id = '${w.payment}'`);
      await plant(h, refundSql(w.invoice, c.tenant) + clawSql(w.partner, w.attribution, acc, refundId, '75.00'));
      await plant(h, refundSql(w.invoice, c.tenant, randomUUID(), 100, 'chargeback', 0));
    },
    expect: () => [],
  },
  {
    name: 'finds a refund with no clawback, by what is due',
    plant: async (h, c) => {
      refundId = randomUUID();
      const w = await referralWorld(h, c);
      await plant(h, accrueSql(w, '150.00') + refundSql(w.invoice, c.tenant));
    },
    expect: () => [{ subject: { refund: refundId }, difference: '-7500', severity: 'high' }],
  },
  {
    name: 'finds a chargeback that took back too much, capped by what the invoice earned',
    plant: async (h, c) => {
      refundId = randomUUID();
      const w = await referralWorld(h, c);
      await plant(h, accrueSql(w, '150.00'));
      const acc = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE kind = 'accrue' AND payment_id = '${w.payment}'`);
      const first = randomUUID();
      await plant(
        h,
        refundSql(w.invoice, c.tenant, first, 1000, 'refund', 5) +
          clawSql(w.partner, w.attribution, acc, first, '127.12') +
          refundSql(w.invoice, c.tenant, refundId, 180, 'chargeback', 3) +
          clawSql(w.partner, w.attribution, acc, refundId, '30.00'),
      );
    },
    // 1,000 of 1,180 is LKR 127.12 back; the chargeback of 180 would be 22.88, exactly what is left; 30.00 is 7.12 over.
    expect: () => [{ subject: { refund: refundId }, difference: '712' }],
  },
]);
