/**
 * Partner slice 3b (migration 105, docs/PARTNER_PROGRAMME_DESIGN.md 9.2, 9.8, 9.12). Guard G26 part 4, continued:
 * the welcome discount on a referred company's licence lines follows its terms (rate, months left), and the commission is
 * on what is paid after it; fraud findings hold the partner's payouts until an operator decides them; a commission
 * adjustment is proposed by one operator and approved by another, which writes its ledger entry.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { liveReferrer, payoutWorld, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const terms = `(SELECT id FROM programme_terms WHERE role = 'referrer' AND version = 1)`;

describe.skipIf(!runPostgres)('partner slice 3b (105)', () => {
  let h: Harness;
  let b: Company;

  beforeAll(async () => {
    h = await createHarness('slice3b105', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
    await must(h, 'admin', `UPDATE platform_billing_settings SET billing_tenant_id = '${b.tenant}' WHERE id = 1`);
    // The company tables the fraud scan reads (the CoreGuard base has users without emails and no memberships).
    await must(
      h,
      'admin',
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
       CREATE TABLE IF NOT EXISTS tenant_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL,
         status text NOT NULL DEFAULT 'active', voided_at timestamptz);`,
    );
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });

  /** A customer company with a subscription and a live attribution to a new referrer (planted). */
  const referred = async (o: { status?: string } = {}) => {
    const tenant = randomUUID();
    const sub = randomUUID();
    const attribution = randomUUID();
    const r = await liveReferrer(h);
    await plant(
      h,
      `INSERT INTO tenants(id,name,status) VALUES ('${tenant}','Customer ${tenant.slice(0, 4)}','active');
       INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${sub}','${tenant}','active');
       INSERT INTO referral_attributions(id,tenant_id,partner_id,source,terms_id,rate_bp,status,started_at,reason,evidence,created_by,approved_by)
       SELECT '${attribution}','${tenant}','${r.id}','manual',id,1500,'${o.status ?? 'pending'}',now() - interval '2 days','Planted','Planted','operator-1','operator-2'
         FROM programme_terms WHERE role = 'referrer' AND version = 1;`,
    );
    return { tenant, sub, attribution, partner: r.id, owner: r.owner };
  };
  type Referred = Awaited<ReturnType<typeof referred>>;

  /** A posted sales invoice in the billing company for the net amount, with 18 % VAT. */
  const salesInvoice = async (net: number) => {
    const vat = Math.round(net * 18) / 100;
    const total = net + vat;
    const p = postingSql(b, '2026-12-01', [['1300', 'debit', String(total)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
    const doc = randomUUID();
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
       VALUES ('${doc}','${b.tenant}','${b.customer}','${p.posting.tx}','sales_invoice','BO-${doc.slice(0, 6)}','open',now(),${net},${vat},${total},0,${total});
       COMMIT;`,
    );
    return { doc, number: `BO-${doc.slice(0, 6)}`, net, vat, total };
  };

  let period = 0;
  /** Issues a subscription invoice with one licence line: price, and a welcome discount (amount, months) or none. */
  const issue = async (c: Referred, price: number, discount?: { amount: number; months: number; attribution?: string; product?: string }, billing: 'month' | 'year' = 'month') => {
    const net = price - (discount?.amount ?? 0);
    const d = await salesInvoice(net);
    const id = randomUUID();
    const start = `'2027-01-01'::date + ${period++ * 40}`;
    const disc = discount
      ? `${discount.amount},'referral_welcome',${discount.months},'${discount.attribution ?? c.attribution}'`
      : `0,NULL,NULL,NULL`;
    const error = await h.exec(
      'admin',
      `BEGIN;
       INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
       VALUES ('${id}','${c.sub}','${c.tenant}','${b.tenant}','${d.doc}','${d.number}','subscription','${billing}',${start},${start} + 30,'2026-12-01','2026-12-08',${d.net},${d.vat},${d.total});
       INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order,discount,discount_kind,discount_months,discount_attribution_id)
       VALUES ('${id}','${discount?.product ?? 'licence'}','${c.tenant}','Licence',1,${price},${net},0,${disc});
       COMMIT;`,
    );
    if (error) await h.exec('admin', 'ROLLBACK');
    return { id, error, d };
  };

  describe('the welcome discount', () => {
    it('takes 20 % off the licence of a referred company for its first three months, then stops', async () => {
      const c = await referred();
      expect((await issue(c, 7500, { amount: 1000, months: 1 })).error).toMatch(/20(\.0+)? % of the licence/);
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toBeNull();
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toBeNull();
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toBeNull();
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toMatch(/months its terms have left \(0\)/);
      expect((await issue(c, 7500)).error).toBeNull();
    });

    it('lets a yearly invoice take what is left, and gives back the months of a voided invoice', async () => {
      const c = await referred({ status: 'active' });
      const first = await issue(c, 7500, { amount: 1500, months: 1 });
      expect(first.error).toBeNull();
      // 75,000 a year, 2 months left: 75,000 x 20 % x 2 / 12 = 2,500.
      expect((await issue(c, 75000, { amount: 2500, months: 3 }, 'year')).error).toMatch(/months its terms have left \(2\)/);
      expect((await issue(c, 75000, { amount: 2500, months: 2 }, 'year')).error).toBeNull();
      expect(await h.scalar('admin', `SELECT public.welcome_months_used('${c.tenant}')::text`)).toBe('3');
      await plant(h, `UPDATE platform_invoices SET status = 'void', void_reason = 'Issued in error' WHERE id = '${first.id}';`);
      expect(await h.scalar('admin', `SELECT public.welcome_months_used('${c.tenant}')::text`)).toBe('2');
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toBeNull();
    });

    it('refuses a discount on another line, another company\'s attribution, or a company no longer attributed', async () => {
      const c = await referred();
      const other = await referred();
      expect((await issue(c, 7500, { amount: 1500, months: 1, product: 'extra_company' })).error).toMatch(/licence line of a subscription invoice/);
      expect((await issue(c, 7500, { amount: 1500, months: 1, attribution: other.attribution })).error).toMatch(/live attribution of the invoiced company/);
      await plant(h, `UPDATE referral_attributions SET status = 'void', end_reason = 'replaced' WHERE id = '${c.attribution}';`);
      expect((await issue(c, 7500, { amount: 1500, months: 1 })).error).toMatch(/live attribution of the invoiced company/);
    });

    it('keeps a line at its quantity times its price less its discount', async () => {
      const c = await referred();
      const d = await salesInvoice(7500);
      const id = randomUUID();
      const error = await h.exec(
        'admin',
        `BEGIN;
         INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
         VALUES ('${id}','${c.sub}','${c.tenant}','${b.tenant}','${d.doc}','${d.number}','subscription','month','2028-01-01','2028-02-01','2026-12-01','2026-12-08',${d.net},${d.vat},${d.total});
         INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order,discount,discount_kind,discount_months,discount_attribution_id)
         VALUES ('${id}','licence','${c.tenant}','Licence',1,7500,7500,0,1500,'referral_welcome',1,'${c.attribution}');
         COMMIT;`,
      );
      await h.exec('admin', 'ROLLBACK');
      expect(error).toMatch(/less its discount/);
    });

    it('earns commission on what is paid after the discount', async () => {
      const c = await referred();
      const inv = await issue(c, 7500, { amount: 1500, months: 1 });
      expect(inv.error).toBeNull();
      const pay = randomUUID();
      await plant(
        h,
        `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
         VALUES ('${pay}','${inv.id}','${c.tenant}','${b.tenant}','payment','bank_transfer',${inv.d.total},'2026-12-02','2026-12-03');`,
      );
      expect(await h.scalar('admin', `SELECT public.platform_payment_commissionable('${pay}')::text`)).toBe('6000.00');
    });
  });

  describe('fraud review', () => {
    const scan = () => h.scalar('admin', `SELECT public.partner_fraud_scan()::text`);
    const findings = (partner: string) =>
      h.scalar('admin', `SELECT coalesce(string_agg(rule || ':' || status || ':' || (hold_id IS NOT NULL), ',' ORDER BY rule), '') FROM partner_fraud_findings WHERE partner_id = '${partner}'`);
    const openHold = (partner: string) => h.scalar('admin', `SELECT id FROM partner_payout_holds WHERE partner_id = '${partner}' AND source = 'fraud' AND released_at IS NULL`);

    it('finds a shared member and a shared email domain, holds the partner, and never raises a cleared finding again', async () => {
      const c = await referred();
      const owner = await h.scalar('admin', `SELECT email FROM auth_users WHERE id = '${c.owner}'`);
      const same = randomUUID();
      const colleague = randomUUID();
      const domain = owner.split('@')[1];
      await must(
        h,
        'admin',
        `INSERT INTO users(id,email) VALUES ('${same}','${owner}'), ('${colleague}','accounts@${domain}');
         INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${c.tenant}','${same}'), ('${c.tenant}','${colleague}');`,
      );
      expect(Number(await scan())).toBeGreaterThanOrEqual(2);
      expect(await findings(c.partner)).toBe('email_domain:open:true,shared_member:open:true');
      const hold = await openHold(c.partner);
      expect(hold).toBeTruthy();
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET released_by = 'operator-1', released_at = now(), release_note = 'ok' WHERE id = '${hold}'`)).toMatch(
        /released once its findings are decided/,
      );
      expect(await h.exec('admin', `UPDATE partner_fraud_findings SET status = 'cleared', decided_by = 'operator-1', decided_at = now() WHERE partner_id = '${c.partner}'`)).toMatch(
        /with a note/,
      );
      await must(h, 'admin', `UPDATE partner_fraud_findings SET status = 'cleared', decided_by = 'operator-1', decided_at = now(), decision_note = 'Family business, checked' WHERE partner_id = '${c.partner}'`);
      expect(await h.exec('admin', `UPDATE partner_fraud_findings SET status = 'confirmed', decision_note = 'x' WHERE partner_id = '${c.partner}'`)).toMatch(/once/);
      expect(await h.exec('admin', `DELETE FROM partner_fraud_findings WHERE partner_id = '${c.partner}'`)).toMatch(/never deleted/);
      expect(await h.exec('admin', `UPDATE partner_payout_holds SET released_by = 'operator-1', released_at = now(), release_note = 'Cleared' WHERE id = '${hold}'`)).toBeNull();
      await scan();
      expect(await findings(c.partner)).toBe('email_domain:cleared:true,shared_member:cleared:true');
      expect(await openHold(c.partner)).toBeFalsy();
    });

    it('ignores public email domains', async () => {
      const c = await referred();
      const u = randomUUID();
      await must(h, 'admin', `UPDATE partner_orgs SET email = 'kasun@gmail.com' WHERE id = '${c.partner}'`);
      await must(h, 'admin', `INSERT INTO users(id,email) VALUES ('${u}','someone@gmail.com'); INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${c.tenant}','${u}');`);
      await scan();
      expect(await findings(c.partner)).toBe('');
    });

    it('lists a shell company for review, and holds the partner when it has two', async () => {
      const c = await referred({ status: 'active' });
      const shell = (tenant: string, sub: string, doc: string) => {
        const inv = randomUUID();
        return `INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
                VALUES ('${inv}','${sub}','${tenant}','${b.tenant}','${doc}','BO-S${inv.slice(0, 5)}','subscription','month','2026-01-01','2026-02-01','2026-01-01','2026-01-08',100,0,100);
                INSERT INTO platform_payments(invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
                VALUES ('${inv}','${tenant}','${b.tenant}','payment','bank_transfer',100,public.colombo_today() - 120,public.colombo_today() - 120);`;
      };
      await plant(h, shell(c.tenant, c.sub, (await salesInvoice(100)).doc));
      await scan();
      expect(await findings(c.partner)).toBe('shell_company:open:false');
      expect(await openHold(c.partner)).toBeFalsy();
      const t2 = randomUUID();
      const s2 = randomUUID();
      const d2 = await salesInvoice(100);
      await plant(
        h,
        `INSERT INTO tenants(id,name,status) VALUES ('${t2}','Second shell','active');
         INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${s2}','${t2}','active');
         INSERT INTO referral_attributions(tenant_id,partner_id,source,terms_id,rate_bp,status,started_at,reason,evidence,created_by,approved_by)
         VALUES ('${t2}','${c.partner}','manual',${terms},1500,'active',now() - interval '200 days','Planted','Planted','operator-1','operator-2');
         ${shell(t2, s2, d2.doc)}`,
      );
      await scan();
      expect(await findings(c.partner)).toBe('shell_company:open:false,shell_company:open:false,shell_pattern:open:true');
      expect(await openHold(c.partner)).toBeTruthy();
    });

    it('keeps a holding finding tied to an open fraud hold of its partner', async () => {
      const c = await referred();
      const other = await referred();
      const hold = randomUUID();
      await must(h, 'admin', `INSERT INTO partner_payout_holds(id,partner_id,source,reason,created_by) VALUES ('${hold}','${other.partner}','fraud','Review','fraud-scan')`);
      expect(
        await h.exec('admin', `INSERT INTO partner_fraud_findings(partner_id,rule,tenant_id,detail,created_by) VALUES ('${c.partner}','shared_member','${c.tenant}','x','fraud-scan')`),
      ).toMatch(/open fraud hold of the partner/);
      expect(
        await h.exec('admin', `INSERT INTO partner_fraud_findings(partner_id,rule,tenant_id,detail,hold_id,created_by) VALUES ('${c.partner}','shared_member','${c.tenant}','x','${hold}','fraud-scan')`),
      ).toMatch(/open fraud hold of the partner/);
      expect(
        await h.exec('admin', `INSERT INTO partner_fraud_findings(partner_id,rule,tenant_id,detail,hold_id,created_by) VALUES ('${c.partner}','shell_company','${c.tenant}','x','${hold}','fraud-scan')`),
      ).toMatch(/review only/);
    });

    it('refuses a payout line while a fraud finding holds the partner', async () => {
      const w = await payoutWorld(h, b);
      const tenant = randomUUID();
      await plant(h, `INSERT INTO tenants(id,name,status) VALUES ('${tenant}','Held','active');`);
      const hold = await h.scalar('admin', `SELECT public.partner_fraud_hold('${w.partner}')::text`);
      await must(h, 'admin', `INSERT INTO partner_fraud_findings(partner_id,rule,tenant_id,detail,hold_id,created_by) VALUES ('${w.partner}','shared_member','${tenant}','x','${hold}','fraud-scan')`);
      await must(h, 'admin', `UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'o', cancelled_at = now(), cancel_reason = 't' WHERE status IN ('draft', 'checked', 'approved')`);
      const run = randomUUID();
      await must(h, 'admin', `INSERT INTO partner_payout_runs(id,billing_tenant_id,pay_date,second_approval_above,created_by) VALUES ('${run}','${b.tenant}',public.colombo_today(),1000000,'operator-1')`);
      expect(
        await h.exec(
          'admin',
          `INSERT INTO partner_payout_lines(run_id,partner_id,payout_account_id,party_id,gross,withholding,net) VALUES ('${run}','${w.partner}','${w.account}','${w.party}',100,0,100)`,
        ),
      ).toMatch(/on hold/);
    });
  });

  describe('commission adjustments', () => {
    const propose = async (partner: string, amount: number, by = 'operator-1') => {
      const id = randomUUID();
      await must(h, 'admin', `INSERT INTO partner_commission_adjustments(id,partner_id,amount,reason,proposed_by) VALUES ('${id}','${partner}',${amount},'Missed referral in March','${by}')`);
      return id;
    };

    it('is approved by another operator, with its ledger entry written at the same time', async () => {
      const r = await liveReferrer(h);
      const id = await propose(r.id, -250);
      const entry = randomUUID();
      const approve = (by: string, amount = -250, creator = 'operator-1') =>
        h.exec(
          'admin',
          `BEGIN;
           INSERT INTO partner_commission_entries(id,partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${entry}','${r.id}','adjust',${amount},'Missed referral in March','${creator}','${by}');
           UPDATE partner_commission_adjustments SET status = 'approved', decided_by = '${by}', decided_at = now(), entry_id = '${entry}' WHERE id = '${id}';
           COMMIT;`,
        );
      expect(await approve('operator-1')).toMatch(/G26/);
      await h.exec('admin', 'ROLLBACK');
      expect(await approve('operator-2', -200)).toMatch(/names its ledger entry/);
      await h.exec('admin', 'ROLLBACK');
      expect(await approve('operator-2')).toBeNull();
      expect(await h.scalar('admin', `SELECT status FROM partner_commission_adjustments WHERE id = '${id}'`)).toBe('approved');
      expect(await h.exec('admin', `UPDATE partner_commission_adjustments SET decision_note = 'later' WHERE id = '${id}'`)).toMatch(/once/);
      expect(await h.exec('admin', `DELETE FROM partner_commission_adjustments WHERE id = '${id}'`)).toMatch(/never deleted/);
    });

    it('is rejected by another operator with a note, and starts only as a proposal', async () => {
      const r = await liveReferrer(h);
      const id = await propose(r.id, 500);
      expect(await h.exec('admin', `UPDATE partner_commission_adjustments SET status = 'rejected', decided_by = 'operator-1', decided_at = now(), decision_note = 'No' WHERE id = '${id}'`)).toMatch(
        /another operator/,
      );
      expect(await h.exec('admin', `UPDATE partner_commission_adjustments SET status = 'rejected', decided_by = 'operator-2', decided_at = now() WHERE id = '${id}'`)).toMatch(/has a note/);
      expect(await h.exec('admin', `UPDATE partner_commission_adjustments SET status = 'rejected', decided_by = 'operator-2', decided_at = now(), decision_note = 'No evidence' WHERE id = '${id}'`)).toBeNull();
      expect(
        await h.exec('admin', `INSERT INTO partner_commission_adjustments(partner_id,amount,reason,proposed_by,status,decided_by) VALUES ('${r.id}',10,'Some reason','operator-1','approved','operator-2')`),
      ).toMatch(/starts as a proposal/);
      expect(await h.exec('admin', `INSERT INTO partner_commission_adjustments(partner_id,amount,reason,proposed_by) VALUES ('${r.id}',0,'Some reason','operator-1')`)).toMatch(/check/i);
    });
  });
});
