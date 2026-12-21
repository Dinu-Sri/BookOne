import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { approvedRun, payLine, payoutWorld, plant, supplierPayment } from '../partner-fixtures';

/**
 * CG-R04: paid partner payouts have their supplier payments and the right withholding in the platform billing company,
 * and each month's commission booking agrees with the ledger (migration 104; design 9.5-9.7, 13.1).
 */
const closeRuns = `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now(), cancel_reason = 'test' WHERE status IN ('draft', 'checked', 'approved');`;
const noBilling = `UPDATE platform_billing_settings SET billing_tenant_id = NULL WHERE id = 1;`;
let ref = '';
let lineRef = '';

detector('CG-R04', [
  {
    name: 'accepts a paid payout with withholding at the partner rate, and a booked month',
    plant: async (h, c) => {
      await plant(h, closeRuns);
      const w = await payoutWorld(h, c, '20000.00');
      await plant(h, `UPDATE parties SET wht_rate_bp = 500, wht_threshold = 0 WHERE id = '${w.party}';`);
      const r = await approvedRun(h, c, w, 20000, 1000);
      await payLine(h, c, w, r, 20000, 1000);
      const month = `date_trunc('month', (now() AT TIME ZONE 'Asia/Colombo') - interval '1 month')`;
      const doc = randomUUID();
      await plant(
        h,
        `UPDATE platform_billing_settings SET billing_tenant_id = '${c.tenant}' WHERE id = 1;
         INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by,created_at)
         VALUES ('${w.partner}','adjust',800,'Last month','operator-1','operator-2',${month} + interval '3 days');
         INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${doc}','${c.tenant}','${w.party}','purchase','PCB-1','open',now(),800);
         INSERT INTO partner_commission_bookings(partner_id,billing_tenant_id,month,kind,amount,document_id,created_by) VALUES ('${w.partner}','${c.tenant}',${month}::date,'bill',800,'${doc}','job');`,
      );
    },
    expect: () => [],
    restore: (h) => plant(h, noBilling),
  },
  {
    name: 'finds a paid line whose supplier payment was voided, and one reversed without a return',
    plant: async (h, c) => {
      await plant(h, closeRuns);
      const w = await payoutWorld(h, c, '3000.00');
      const r = await approvedRun(h, c, w, 3000);
      const tx = await payLine(h, c, w, r, 3000);
      lineRef = r.line;
      await supplierPayment(h, c, w, 3000, 0, { reverses: tx });
    },
    expect: () => [{ subject: { kind: 'reversed', ref: lineRef }, difference: '300000', severity: 'critical' }],
  },
  {
    name: 'finds a paid line without its supplier payments',
    plant: async (h, c) => {
      await plant(h, closeRuns);
      const w = await payoutWorld(h, c, '3000.00');
      const r = await approvedRun(h, c, w, 3000);
      lineRef = r.line;
      await plant(h, `UPDATE partner_payout_lines SET status = 'paid', paid_at = now() WHERE id = '${r.line}';`);
    },
    expect: () => [{ subject: { kind: 'unpaid', ref: lineRef }, difference: '300000' }],
  },
  {
    name: 'finds withholding missing when the partner has a rate and the month is over the threshold',
    plant: async (h, c) => {
      await plant(h, closeRuns);
      const w = await payoutWorld(h, c, '20000.00');
      await plant(h, `UPDATE parties SET wht_rate_bp = 500, wht_threshold = 10000 WHERE id = '${w.party}';`);
      const r = await approvedRun(h, c, w, 20000);
      await payLine(h, c, w, r, 20000);
      ref = await h.scalar('admin', `SELECT id FROM partner_payout_line_payments WHERE line_id = '${r.line}'`);
    },
    expect: () => [{ subject: { kind: 'withholding', ref }, difference: null }],
  },
  {
    name: 'finds a booking that differs from the month ledger, and a month never booked',
    plant: async (h, c) => {
      const w = await payoutWorld(h, c, '10.00');
      const month = `date_trunc('month', (now() AT TIME ZONE 'Asia/Colombo') - interval '2 months')`;
      const later = `date_trunc('month', (now() AT TIME ZONE 'Asia/Colombo') - interval '3 months')`;
      const doc = randomUUID();
      const booking = randomUUID();
      ref = booking;
      await plant(
        h,
        `UPDATE platform_billing_settings SET billing_tenant_id = '${c.tenant}' WHERE id = 1;
         INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by,created_at)
         VALUES ('${w.partner}','adjust',900,'Month A','operator-1','operator-2',${month} + interval '3 days'),
                ('${w.partner}','adjust',250,'Month B','operator-1','operator-2',${later} + interval '3 days');
         INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${doc}','${c.tenant}','${w.party}','purchase','PCB-2','open',now(),1000);
         INSERT INTO partner_commission_bookings(id,partner_id,billing_tenant_id,month,kind,amount,document_id,created_by) VALUES ('${booking}','${w.partner}','${c.tenant}',${month}::date,'bill',1000,'${doc}','job');`,
      );
      lineRef = `${w.partner}:${await h.scalar('admin', `SELECT to_char(${later}, 'YYYY-MM')`)}`;
    },
    expect: () => [
      { subject: { kind: 'booking', ref }, difference: '10000' },
      { subject: { kind: 'unbooked', ref: lineRef }, difference: '25000' },
    ],
    restore: (h) => plant(h, noBilling),
  },
]);
