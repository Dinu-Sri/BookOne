/**
 * Partner payouts (migration 104, docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7, 13.1, 15.2). Guard G26 part 4: the partner's
 * supplier party, holds, the monthly booking, payout runs and lines follow their states; a line never pays more than the
 * partner's payable balance, only to its verified account and never while on hold; a run over the limit needs a second
 * operator; a paid line has its supplier payments; a returned one reverses them first; a paid run never changes.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, seedCleanCompany, type Company } from './clean-company';
import { approvedRun, liveReferrer, payLine, payoutWorld, plant, referralWorld, accrueSql, supplierPayment, type PayoutWorld } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const colomboToday = `(now() AT TIME ZONE 'Asia/Colombo')::date`;

describe.skipIf(!runPostgres)('partner payouts (104)', () => {
  let h: Harness;
  let b: Company;

  beforeAll(async () => {
    h = await createHarness('payouts104', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
    await must(h, 'admin', `UPDATE platform_billing_settings SET billing_tenant_id = '${b.tenant}' WHERE id = 1`);
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });

  /** Cancels any open run so each case can make its own (one open run at a time). */
  const closeOpenRuns = () =>
    must(h, 'admin', `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'operator-1', cancelled_at = now(), cancel_reason = 'test' WHERE status IN ('draft', 'checked', 'approved')`);
  const draft = async (limit = 1000000) => {
    await closeOpenRuns();
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO partner_payout_runs(id,billing_tenant_id,pay_date,second_approval_above,created_by) VALUES ('${id}','${b.tenant}',${colomboToday},${limit},'operator-1')`,
    );
    return id;
  };
  const lineSql = (run: string, w: PayoutWorld, gross: number, withheld = 0, o: { account?: string; party?: string; id?: string } = {}) =>
    `INSERT INTO partner_payout_lines(id,run_id,partner_id,payout_account_id,party_id,gross,withholding,net)
     VALUES ('${o.id ?? randomUUID()}','${run}','${w.partner}','${o.account ?? w.account}','${o.party ?? w.party}',${gross},${withheld},${gross - withheld})`;
  const totals = (run: string) =>
    `UPDATE partner_payout_runs r SET total_gross = s.g, total_withholding = s.w, total_net = s.n
       FROM (SELECT coalesce(sum(gross), 0) g, coalesce(sum(withholding), 0) w, coalesce(sum(net), 0) n FROM partner_payout_lines WHERE run_id = '${run}' AND status <> 'removed') s
      WHERE r.id = '${run}'`;
  const approve = (run: string, by = 'operator-1', status = 'approved') =>
    h.exec('admin', `UPDATE partner_payout_runs SET status = '${status}', approved_by = '${by}', approved_at = now() WHERE id = '${run}'`);
  const balance = (partner: string) => h.scalar('admin', `SELECT public.partner_payable_balance('${partner}')::text`);

  describe('the payable balance', () => {
    it('takes a clawback first from what is not yet released, then from what was', async () => {
      const w = await referralWorld(h, b);
      await plant(h, accrueSql(w, '150.00'));
      const acc = await h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE payment_id = '${w.payment}' AND kind = 'accrue'`);
      const refund = randomUUID();
      await plant(
        h,
        `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on)
         VALUES ('${refund}','${w.invoice}','${b.tenant}','${b.tenant}','refund','bank_transfer',800,${colomboToday});
         INSERT INTO partner_commission_entries(partner_id,kind,accrue_id,attribution_id,amount,created_by) VALUES ('${w.partner}','release','${acc}','${w.attribution}',50,'job');
         INSERT INTO partner_commission_entries(partner_id,kind,accrue_id,attribution_id,payment_id,amount,created_by) VALUES ('${w.partner}','clawback','${acc}','${w.attribution}','${refund}',120,'job');`,
      );
      // 150 accrued, 50 released, 120 clawed back: 100 came off what was held, 20 off what was released.
      expect(await balance(w.partner)).toBe('30.00');
      expect(await h.scalar('admin', `SELECT public.partner_held_balance('${w.partner}')::text`)).toBe('0.00');
      expect(await h.scalar('admin', `SELECT public.partner_payable_balance_at('${w.partner}', now() - interval '1 day')::text`)).toBe('0.00');
    });
  });

  describe('G26 part 4: the partner as a supplier, holds and the monthly booking', () => {
    it('keeps the supplier party in the billing company and never changes it', async () => {
      const r = await liveReferrer(h);
      const other = await seedCleanCompany(h);
      expect(
        await h.exec('admin', `INSERT INTO partner_billing_parties(partner_id,billing_tenant_id,party_id,created_by) VALUES ('${r.id}','${b.tenant}','${other.supplier}','o')`),
      ).toMatch(/belongs to the billing company/);
      expect(await h.exec('admin', `INSERT INTO partner_billing_parties(partner_id,billing_tenant_id,party_id,created_by) VALUES ('${r.id}','${b.tenant}','${b.supplier}','o')`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_billing_parties SET created_by = 'x' WHERE partner_id = '${r.id}'`)).toMatch(/never changed or removed/);
      expect(await h.exec('admin', `DELETE FROM partner_billing_parties WHERE partner_id = '${r.id}'`)).toMatch(/never changed or removed/);
    });

    it('releases a hold once, with a note; never deletes it', async () => {
      const w = await payoutWorld(h, b);
      const id = randomUUID();
      expect(await h.exec('admin', `INSERT INTO partner_payout_holds(id,partner_id,source,reason,created_by) VALUES ('${id}','${w.partner}','operator','Checking a lead','operator-1')`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET released_by = 'operator-2', released_at = now() WHERE id = '${id}'`)).toMatch(/with a note/);
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET reason = 'other' WHERE id = '${id}'`)).toMatch(/with a note/);
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET released_by = 'operator-2', released_at = now(), release_note = 'Cleared' WHERE id = '${id}'`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET release_note = 'again' WHERE id = '${id}'`)).toMatch(/only released, once/);
      expect(await h.exec('admin', `DELETE FROM partner_payout_holds WHERE id = '${id}'`)).toMatch(/never deleted/);
    });

    it('books an ended month once, for its net commission, on a posted bill of the partner', async () => {
      const w = await payoutWorld(h, b, '700.00');
      // Last month: 1,000 accrued less 200 clawed back (planted with their dates) = a bill of 800.
      const month = await h.scalar('admin', `SELECT to_char(date_trunc('month', ${colomboToday} - interval '1 month'), 'YYYY-MM-DD')`);
      await plant(
        h,
        `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by,created_at)
         VALUES ('${w.partner}','adjust',1000,'Last month','operator-1','operator-2','${month} 10:00+05:30'),
                ('${w.partner}','adjust',-200,'Last month','operator-1','operator-2','${month} 11:00+05:30');`,
      );
      const doc = (total: number, type = 'purchase', party = w.party, posted = true) => {
        const id = randomUUID();
        return {
          id,
          sql: `INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${id}','${b.tenant}','${party}','${type}','PCB-${id.slice(0, 6)}','open',${posted ? 'now()' : 'NULL'},${total})`,
        };
      };
      const book = (docId: string, amount: number, kind = 'bill', m = month) =>
        h.exec('admin', `INSERT INTO partner_commission_bookings(partner_id,billing_tenant_id,month,kind,amount,document_id,created_by) VALUES ('${w.partner}','${b.tenant}','${m}','${kind}',${amount},'${docId}','job')`);
      const good = doc(800);
      const unposted = doc(800, 'purchase', w.party, false);
      const wrongParty = doc(800, 'purchase', b.supplier);
      const ret = doc(800, 'purchase_return');
      await must(h, 'admin', `${good.sql}; ${unposted.sql}; ${wrongParty.sql}; ${ret.sql}`);
      const thisMonth = await h.scalar('admin', `SELECT to_char(date_trunc('month', ${colomboToday}), 'YYYY-MM-DD')`);
      expect(await book(good.id, 700, 'bill', thisMonth)).toMatch(/once it has ended/);
      expect(await book(good.id, 1000)).toMatch(/net commission \(800/);
      expect(await book(good.id, 800, 'debit_note')).toMatch(/net commission/);
      expect(await book(unposted.id, 800)).toMatch(/posted bill/);
      expect(await book(wrongParty.id, 800)).toMatch(/posted bill/);
      expect(await book(ret.id, 800)).toMatch(/posted bill/);
      expect(await book(good.id, 800)).toBeNull();
      expect(await book(good.id, 800)).toMatch(/partner_commission_bookings_uq/);
      expect(await h.exec('admin', `UPDATE partner_commission_bookings SET amount = 1 WHERE partner_id = '${w.partner}'`)).toMatch(/never changed or deleted/);
      expect(await h.exec('admin', `DELETE FROM partner_commission_bookings WHERE partner_id = '${w.partner}'`)).toMatch(/never changed or deleted/);
    });

    it('books a negative month as a debit note', async () => {
      const w = await payoutWorld(h, b, '50.00');
      const month = await h.scalar('admin', `SELECT to_char(date_trunc('month', ${colomboToday} - interval '2 months'), 'YYYY-MM-DD')`);
      await plant(
        h,
        `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by,created_at)
         VALUES ('${w.partner}','adjust',-300,'Correction','operator-1','operator-2','${month} 10:00+05:30');`,
      );
      const id = randomUUID();
      await must(h, 'admin', `INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${id}','${b.tenant}','${w.party}','purchase_return','PDN-1','open',now(),300)`);
      expect(
        await h.exec('admin', `INSERT INTO partner_commission_bookings(partner_id,billing_tenant_id,month,kind,amount,document_id,created_by) VALUES ('${w.partner}','${b.tenant}','${month}','debit_note',300,'${id}','job')`),
      ).toBeNull();
    });
  });

  describe('G26 part 4: payout runs and lines', () => {
    it('starts a run as an empty draft and adds lines only to a draft', async () => {
      await closeOpenRuns();
      expect(
        await h.exec('admin', `INSERT INTO partner_payout_runs(billing_tenant_id,pay_date,second_approval_above,created_by,status) VALUES ('${b.tenant}',${colomboToday},1000000,'o','approved')`),
      ).toMatch(/empty draft/);
      const run = await draft();
      expect(await h.exec('admin', `INSERT INTO partner_payout_runs(billing_tenant_id,pay_date,second_approval_above,created_by) VALUES ('${b.tenant}',${colomboToday},1000000,'o')`)).toMatch(
        /partner_payout_runs_open_uq/,
      );
      const w = await payoutWorld(h, b);
      expect(await h.exec('admin', lineSql(run, w, 20000))).toBeNull();
      expect(await h.exec('admin', `DELETE FROM partner_payout_runs WHERE id = '${run}'`)).toMatch(/never deleted/);
      expect(await h.exec('admin', `DELETE FROM partner_payout_lines WHERE run_id = '${run}'`)).toMatch(/never deleted/);
    });

    it('pays only to the verified account, the partner supplier party, within the balance, never on hold', async () => {
      const run = await draft();
      const w = await payoutWorld(h, b);
      const other = await payoutWorld(h, b);
      expect(await h.exec('admin', lineSql(run, w, 20000.01))).toMatch(/never more than the partner's payable balance/);
      expect(await h.exec('admin', lineSql(run, w, 100, 0, { account: other.account }))).toMatch(/verified account/);
      expect(await h.exec('admin', lineSql(run, w, 100, 0, { party: other.party }))).toMatch(/supplier party/);
      expect(await h.exec('admin', lineSql(run, w, 100, 30))).toBeNull();
      expect(await h.exec('admin', lineSql(run, w, 100))).toMatch(/partner_payout_lines_uq/);
      expect(
        await h.exec('admin', `INSERT INTO partner_payout_lines(run_id,partner_id,payout_account_id,party_id,gross,withholding,net) VALUES ('${run}','${other.partner}','${other.account}','${other.party}',100,10,80)`),
      ).toMatch(/partner_payout_lines_net_ck/);
      await must(h, 'admin', `INSERT INTO partner_payout_holds(partner_id,source,reason,created_by) VALUES ('${other.partner}','operator','Looking into it','operator-1')`);
      expect(await h.exec('admin', lineSql(run, other, 100))).toMatch(/on hold/);
      // A changed account waits: the new one is not usable until the waiting days pass.
      const proof = randomUUID();
      const next = randomUUID();
      await must(
        h,
        'admin',
        `INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
         VALUES ('${proof}','${w.partner}','bank_proof','partners/${w.partner}/documents/${proof}.pdf','b.pdf','application/pdf',1000,'${w.owner}');
         UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${proof}';
         INSERT INTO partner_payout_accounts(id,partner_id,bank_name,branch,account_name,account_no_enc,account_no_hash,account_last4,proof_document_id,created_by)
         VALUES ('${next}','${w.partner}','HNB','Kandy','Kasun Perera','v1.a.b.c','${'b'.repeat(64)}','9876','${proof}','${w.owner}');
         UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${next}';`,
      );
      const third = await draft();
      expect(await h.exec('admin', lineSql(third, w, 100, 0, { account: next }))).toMatch(/waiting time/);
      expect(await h.exec('admin', lineSql(third, w, 100))).toMatch(/verified account/);
    });

    it('approves a run whose totals are its lines, with a second operator above the limit', async () => {
      const run = await draft(15000);
      const w = await payoutWorld(h, b);
      expect(await approve(run)).toMatch(/without lines/);
      await must(h, 'admin', lineSql(run, w, 20000, 1000));
      expect(await approve(run)).toMatch(/total equals its lines/);
      await must(h, 'admin', totals(run));
      expect(await approve(run)).toMatch(/needs a second approver/);
      expect(await approve(run, 'operator-1', 'checked')).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'approved', second_approver = 'operator-1', second_approved_at = now() WHERE id = '${run}'`)).toMatch(
        /another operator/,
      );
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'approved', second_approver = 'operator-2', second_approved_at = now() WHERE id = '${run}'`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET pay_date = pay_date + 1 WHERE id = '${run}'`)).toMatch(/only by being paid or cancelled/);
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET bank_file_by = 'operator-1', bank_file_at = now() WHERE id = '${run}'`)).toBeNull();
      expect(await h.exec('admin', `INSERT INTO partner_payout_lines(run_id,partner_id,payout_account_id,party_id,gross,net) VALUES ('${run}','${w.partner}','${w.account}','${w.party}',1,1)`)).toMatch(
        /added to a draft run/,
      );
    });

    it('refuses an approval when the balance fell below a line after it was drafted', async () => {
      const run = await draft();
      const w = await payoutWorld(h, b, '500.00');
      await must(h, 'admin', `${lineSql(run, w, 500)}; ${totals(run)}`);
      await must(h, 'admin', `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${w.partner}','adjust',-100,'Correction','operator-1','operator-2')`);
      expect(await approve(run)).toMatch(/more than the partner's payable balance now/);
    });

    it('removes a line from a draft with a reason; line amounts never change', async () => {
      const run = await draft();
      const w = await payoutWorld(h, b);
      const line = randomUUID();
      await must(h, 'admin', lineSql(run, w, 300, 0, { id: line }));
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET gross = 200, net = 200 WHERE id = '${line}'`)).toMatch(/never change/);
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'removed' WHERE id = '${line}'`)).toMatch(/with a reason/);
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'removed', removed_reason = 'Account query' WHERE id = '${line}'`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'paid' WHERE id = '${line}'`)).toMatch(/does not go from removed to paid/);
    });

    it('pays a line only with its supplier payments; a paid run has the bank reference and never changes', async () => {
      await closeOpenRuns();
      const w = await payoutWorld(h, b);
      const r = await approvedRun(h, b, w, 20000, 1000);
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'paid' WHERE id = '${r.line}'`)).toMatch(/supplier payments/);
      const otherBill = randomUUID();
      await must(h, 'admin', `INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${otherBill}','${b.tenant}','${b.supplier}','purchase','X-1','open',now(),20000)`);
      const tx = await supplierPayment(h, b, w, 20000, 1000);
      expect(
        await h.exec('admin', `INSERT INTO partner_payout_line_payments(line_id,document_id,payment_transaction_id,gross,withholding) VALUES ('${r.line}','${otherBill}','${tx}',20000,1000)`),
      ).toMatch(/same partner/);
      expect(
        await h.exec('admin', `INSERT INTO partner_payout_line_payments(line_id,document_id,payment_transaction_id,gross,withholding) VALUES ('${r.line}','${w.bill}','${tx}',20000,900)`),
      ).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'paid' WHERE id = '${r.line}'`)).toMatch(/for its gross and withholding/);
      expect(await h.exec('admin', `UPDATE partner_payout_line_payments SET withholding = 1000 WHERE line_id = '${r.line}'`)).toMatch(/never changes/);
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'paid', bank_reference = 'X', paid_on = ${colomboToday}, paid_by = 'o' WHERE id = '${r.run}'`)).toMatch(
        /every line of a paid run is paid/,
      );
      expect(await h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w.partner}','payout','${r.line}',20000,'o')`)).toMatch(
        /names a paid line/,
      );
      // The real path: a second run pays a fresh partner in full.
      await closeOpenRuns();
      const w2 = await payoutWorld(h, b);
      const r2 = await approvedRun(h, b, w2, 20000, 1000);
      await payLine(h, b, w2, r2, 20000, 1000);
      expect(await balance(w2.partner)).toBe('0.00');
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET bank_reference = 'other' WHERE id = '${r2.run}'`)).toMatch(/paid or cancelled payout run never changes/);
      expect(await h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w2.partner}','payout','${r2.line}',20000,'o')`)).toMatch(
        /partner_commission_payout_uq/,
      );
    });

    it('records a returned transfer only after its supplier payments are reversed; the balance comes back', async () => {
      await closeOpenRuns();
      const w = await payoutWorld(h, b, '6000.00');
      const r = await approvedRun(h, b, w, 6000);
      const tx = await payLine(h, b, w, r, 6000);
      expect(await balance(w.partner)).toBe('0.00');
      expect(
        await h.exec('admin', `UPDATE partner_payout_lines SET status = 'returned', return_reason = 'Account closed', returned_by = 'operator-1', returned_at = now() WHERE id = '${r.line}'`),
      ).toMatch(/reverses its supplier payments first/);
      expect(await h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w.partner}','payout_return','${r.line}',6000,'o')`)).toMatch(
        /returned line/,
      );
      await supplierPayment(h, b, w, 6000, 0, { reverses: tx });
      expect(await h.exec('admin', `UPDATE partner_payout_lines SET status = 'returned' WHERE id = '${r.line}'`)).toMatch(/has a reason/);
      expect(
        await h.exec('admin', `UPDATE partner_payout_lines SET status = 'returned', return_reason = 'Account closed', returned_by = 'operator-1', returned_at = now() WHERE id = '${r.line}'`),
      ).toBeNull();
      expect(await h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w.partner}','payout_return','${r.line}',5000,'o')`)).toMatch(
        /gross of a payout line/,
      );
      expect(await h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w.partner}','payout_return','${r.line}',6000,'o')`)).toBeNull();
      expect(await balance(w.partner)).toBe('6000.00');
    });

    it('cancels an unpaid run with a reason', async () => {
      const run = await draft();
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now() WHERE id = '${run}'`)).toMatch(/has a reason/);
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now(), cancel_reason = 'Not this week' WHERE id = '${run}'`)).toBeNull();
      expect(await h.exec('admin', `UPDATE partner_payout_runs SET status = 'draft' WHERE id = '${run}'`)).toMatch(/never changes/);
    });
  });

  it('shows a Hub its own payout lines and runs only; the app login sees none without a partner', async () => {
    await closeOpenRuns();
    const w = await payoutWorld(h, b, '700.00');
    const r = await approvedRun(h, b, w, 700);
    const other = await payoutWorld(h, b, '50.00');
    for (const t of ['partner_payout_runs', 'partner_payout_lines', 'partner_payout_line_payments', 'partner_commission_bookings', 'partner_payout_holds', 'partner_billing_parties']) {
      expect(await h.scalar('app', `SELECT count(*) FROM ${t}`), t).toBe('0');
    }
    const sql = h.connect('app');
    try {
      const seen = await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.current_partner_id', ${other.partner}, true)`;
        const theirs = await tx`SELECT id FROM partner_payout_lines`;
        const theirRuns = await tx`SELECT id FROM partner_payout_runs`;
        await tx`SELECT set_config('app.current_partner_id', ${w.partner}, true)`;
        const own = await tx`SELECT id FROM partner_payout_lines`;
        const ownRuns = await tx`SELECT id FROM partner_payout_runs`;
        return { theirs: theirs.length + theirRuns.length, own: own.map((x) => String(x.id)), runs: ownRuns.map((x) => String(x.id)) };
      });
      expect(seen).toEqual({ theirs: 0, own: [r.line], runs: [r.run] });
    } finally {
      await sql.end();
    }
  });
});
