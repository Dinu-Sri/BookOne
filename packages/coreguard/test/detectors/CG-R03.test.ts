import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { approvedRun, payLine, payoutWorld, plant } from '../partner-fixtures';

/**
 * CG-R03: a partner is never paid more than its payable balance at the time, and its balance is not left below zero
 * for more than 180 days (migration 104; design 9.4, 9.7).
 */
let payoutRef = '';
let partnerRef = '';
const closeRuns = `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now(), cancel_reason = 'test' WHERE status IN ('draft', 'checked', 'approved');`;

detector('CG-R03', [
  {
    name: 'accepts a payout of the whole balance, and a recent clawback that leaves the balance below zero',
    plant: async (h, c) => {
      await plant(h, closeRuns);
      const w = await payoutWorld(h, c, '5000.00');
      const r = await approvedRun(h, c, w, 5000);
      await payLine(h, c, w, r, 5000);
      await plant(h, `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${w.partner}','adjust',-300,'Refund after payout','operator-1','operator-2');`);
    },
    expect: () => [],
  },
  {
    name: 'finds a payout above the balance at the time, by how much',
    plant: async (h, c) => {
      const w = await payoutWorld(h, c, '5000.00');
      const run = randomUUID();
      const line = randomUUID();
      payoutRef = randomUUID();
      // A run paying 6,200 against a balance of 5,000, planted past the guards.
      await plant(
        h,
        `INSERT INTO partner_payout_runs(id,billing_tenant_id,pay_date,status,total_gross,total_net,second_approval_above,created_by,approved_by,approved_at,bank_reference,paid_on,paid_by,paid_at)
         VALUES ('${run}','${c.tenant}',(now() AT TIME ZONE 'Asia/Colombo')::date,'paid',6200,6200,1000000,'operator-1','operator-1',now(),'BOC-9',(now() AT TIME ZONE 'Asia/Colombo')::date,'operator-1',now());
         INSERT INTO partner_payout_lines(id,run_id,partner_id,payout_account_id,party_id,gross,net,status,paid_at)
         VALUES ('${line}','${run}','${w.partner}','${w.account}','${w.party}',6200,6200,'paid',now());
         INSERT INTO partner_commission_entries(id,partner_id,kind,payout_line_id,amount,created_by) VALUES ('${payoutRef}','${w.partner}','payout','${line}',6200,'operator-1');`,
      );
    },
    expect: () => [{ subject: { kind: 'beyond_balance', ref: payoutRef }, difference: '120000', severity: 'high' }],
  },
  {
    name: 'finds a balance below zero for more than 180 days',
    plant: async (h, c) => {
      const w = await payoutWorld(h, c, '100.00');
      partnerRef = w.partner;
      await plant(
        h,
        `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by,created_at)
         VALUES ('${w.partner}','adjust',-400,'Old clawback','operator-1','operator-2',now() - interval '200 days');`,
      );
    },
    expect: () => [{ subject: { kind: 'negative_aged', ref: partnerRef }, difference: '-30000' }],
  },
]);
