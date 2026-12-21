import { randomUUID } from 'node:crypto';
import { detector } from '../detector';
import { approvedRun, liveReferrer, payLine, payoutWorld, plant } from '../partner-fixtures';

/**
 * CG-R12: no payout while a fraud finding holds the partner, every open holding finding has its hold, and an approved
 * commission adjustment matches its ledger entry (migration 105; design 9.8, 9.12). Runs on the billing company.
 */
const closeRuns = `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now(), cancel_reason = 'test' WHERE status IN ('draft', 'checked', 'approved');`;
const billingIs = (tenant: string) => `UPDATE platform_billing_settings SET billing_tenant_id = '${tenant}' WHERE id = 1;`;
const noBilling = `UPDATE platform_billing_settings SET billing_tenant_id = NULL WHERE id = 1;`;
/** Decides every open finding, so one case's findings never show in the next. */
const decideAll = `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption';
  UPDATE partner_fraud_findings SET status = 'cleared', decided_by = 'o', decided_at = now(), decision_note = 'test' WHERE status = 'open'; COMMIT;`;
let ref = '';
let lastFinding = '';

detector('CG-R12', [
  {
    name: 'accepts a payout after a finding was cleared, and an adjustment approved by a second operator',
    plant: async (h, c) => {
      await plant(h, closeRuns + billingIs(c.tenant));
      const w = await payoutWorld(h, c, '3000.00');
      const tenant = randomUUID();
      const hold = randomUUID();
      await plant(
        h,
        `INSERT INTO tenants(id,name,status) VALUES ('${tenant}','Other','active');
         INSERT INTO partner_payout_holds(id,partner_id,source,reason,created_by,released_by,released_at,release_note)
         VALUES ('${hold}','${w.partner}','fraud','Review','fraud-scan','operator-1',now() - interval '1 hour','Cleared');
         INSERT INTO partner_fraud_findings(partner_id,rule,tenant_id,detail,hold_id,status,decided_by,decided_at,decision_note,created_by,created_at)
         VALUES ('${w.partner}','shared_member','${tenant}','x','${hold}','cleared','operator-1',now() - interval '1 hour','Checked','fraud-scan',now() - interval '2 hours');`,
      );
      const r = await approvedRun(h, c, w, 3000);
      await payLine(h, c, w, r, 3000);
      const entry = randomUUID();
      await plant(
        h,
        `INSERT INTO partner_commission_entries(id,partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${entry}','${w.partner}','adjust',-100,'Fix','operator-1','operator-2');
         INSERT INTO partner_commission_adjustments(partner_id,amount,reason,proposed_by,status,decided_by,decided_at,entry_id)
         VALUES ('${w.partner}',-100,'Fix','operator-1','approved','operator-2',now(),'${entry}');`,
      );
    },
    expect: () => [],
    restore: (h) => plant(h, noBilling),
  },
  {
    name: 'finds a line paid while a fraud finding held the partner, and the finding left without a hold',
    plant: async (h, c) => {
      await plant(h, closeRuns + billingIs(c.tenant));
      const w = await payoutWorld(h, c, '3000.00');
      const r = await approvedRun(h, c, w, 3000);
      ref = r.line;
      const tenant = randomUUID();
      const finding = randomUUID();
      await plant(
        h,
        `INSERT INTO tenants(id,name,status) VALUES ('${tenant}','Other','active');
         INSERT INTO partner_fraud_findings(id,partner_id,rule,tenant_id,detail,created_by,created_at)
         VALUES ('${finding}','${w.partner}','email_domain','${tenant}','x','fraud-scan',now() - interval '1 hour');`,
      );
      await payLine(h, c, w, r, 3000);
      lastFinding = finding;
    },
    expect: () => [
      { subject: { kind: 'paid_while_held', ref }, difference: '300000' },
      { subject: { kind: 'unheld', ref: lastFinding }, difference: null },
    ],
    restore: async (h) => {
      await h.exec('admin', decideAll);
      await plant(h, noBilling);
    },
  },
  {
    name: 'finds an approved adjustment whose ledger entry differs',
    plant: async (h, c) => {
      await plant(h, billingIs(c.tenant));
      const p = await liveReferrer(h);
      const entry = randomUUID();
      ref = randomUUID();
      await plant(
        h,
        `INSERT INTO partner_commission_entries(id,partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${entry}','${p.id}','adjust',400,'Fix','operator-1','operator-2');
         INSERT INTO partner_commission_adjustments(id,partner_id,amount,reason,proposed_by,status,decided_by,decided_at,entry_id)
         VALUES ('${ref}','${p.id}',500,'Fix','operator-1','approved','operator-2',now(),'${entry}');`,
      );
    },
    expect: () => [{ subject: { kind: 'adjustment', ref }, difference: '10000' }],
    restore: async (h) => {
      await plant(h, `UPDATE partner_commission_adjustments SET status = 'rejected', entry_id = NULL, decision_note = 'test' WHERE id = '${ref}';`);
      await plant(h, noBilling);
    },
  },
]);
