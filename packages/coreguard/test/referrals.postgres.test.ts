/**
 * Referrals and commission (migration 103, docs/PARTNER_PROGRAMME_DESIGN.md 9.1-9.4, 9.7, 9.10, 15.2). Guard G26 part 2
 * (the commission ledger never changes and every row follows from a payment) and part 3 (one live attribution per
 * company, a locked rate and terms, never to the company's own people), and the rules for codes, leads and disputes.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G26 = /COREGUARD G26/;
const ENC = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';
const hex = () => (randomUUID() + randomUUID()).replace(/-/g, '').slice(0, 64);

describe.skipIf(!runPostgres)('referrals and commission (103)', () => {
  let h: Harness;
  let b: Company;
  let terms: string;
  let agreement: string;

  // ---------- People and partners ----------
  const person = async (email = `${randomUUID()}@bookone.test`) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_users(id,name,email) VALUES ('${id}','P','${email}')`);
    const m = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${m}','${id}','${ENC}')`);
    await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = '${m}'`);
    return id;
  };
  /** A partner whose referrer role is live, as Control Room approves it. */
  const referrer = async (o: { owner?: string; nic?: string; live?: boolean } = {}) => {
    const owner = o.owner ?? (await person());
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO partner_orgs(id,kind,legal_name,nic_enc,nic_hash,email,phone,address,created_by)
       VALUES ('${id}','individual','Kasun Perera','${ENC}','${o.nic ?? hex()}','k@bookone.test','0771234567','Colombo','${owner}');
       INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${id}','${owner}','o@bookone.test','owner','${owner}');
       UPDATE partner_orgs SET status = 'active' WHERE id = '${id}';
       INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by) SELECT '${id}', id, text_hash, '${owner}' FROM programme_terms WHERE id IN ('${terms}','${agreement}');`,
    );
    const doc = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
       VALUES ('${doc}','${id}','nic','partners/${id}/documents/${doc}.pdf','x.pdf','application/pdf',1000,'${owner}');
       UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${doc}';`,
    );
    const role = randomUUID();
    await must(h, 'admin', `INSERT INTO partner_roles(id,partner_id,role) VALUES ('${role}','${id}','referrer')`);
    if (o.live !== false) {
      await must(h, 'admin', `UPDATE partner_roles SET status = 'active', terms_id = '${terms}', decided_by = 'operator-1' WHERE id = '${role}'`);
    }
    return { id, owner, role };
  };
  type Ref = Awaited<ReturnType<typeof referrer>>;
  const code = async (p: string, text = `K${randomUUID().slice(0, 8).toUpperCase()}`) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO referral_codes(id,partner_id,code,created_by) VALUES ('${id}','${p}','${text}','u')`);
    return id;
  };

  // ---------- Companies, invoices and payments (as in the billing tests) ----------
  const newTenant = async () => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${id}','Customer','active')`);
    const sub = randomUUID();
    await must(h, 'admin', `INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${sub}','${id}','active')`);
    return { id, sub };
  };
  type Tenant = Awaited<ReturnType<typeof newTenant>>;
  /** A BookOne invoice: lines [product, amount] before VAT at 18%, posted in the billing company. */
  const issue = async (t: Tenant, lines: Array<[string, number]> = [['licence', 7500]], period = 'month') => {
    const net = lines.reduce((a, [, n]) => a + n, 0);
    const vat = Math.round(net * 18) / 100;
    const total = net + vat;
    const p = postingSql(b, '2026-10-01', [['1300', 'debit', String(total)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
    const doc = randomUUID();
    const number = `BO-${doc.slice(0, 6)}`;
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
       VALUES ('${doc}','${b.tenant}','${b.customer}','${p.posting.tx}','sales_invoice','${number}','open',now(),${net},${vat},${total},0,${total});
       COMMIT;`,
    );
    const id = randomUUID();
    await must(
      h,
      'admin',
      `BEGIN;
       INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
       VALUES ('${id}','${t.sub}','${t.id}','${b.tenant}','${doc}','${number}','subscription','${period}','2026-10-01','${period === 'year' ? '2027-10-01' : '2026-11-01'}','2026-10-01','2026-10-08',${net},${vat},${total});
       ${lines
         .map(([c, n], i) => `INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order)
                              VALUES ('${id}','${c}','${t.id}','${c}',1,${n},${n},${i});`)
         .join('\n')}
       COMMIT;`,
    );
    return { id, tx: p.posting.tx, total };
  };
  type Inv = Awaited<ReturnType<typeof issue>>;
  /** Pays an invoice through a receipt in the billing company; returns the payment id. */
  const pay = async (t: Tenant, inv: Inv, amount: number, cleared: string | null = 'today') => {
    const p = postingSql(b, '2026-12-05', [['1100', 'debit', String(amount)], ['1300', 'credit', String(amount)]]);
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
       VALUES ('${randomUUID()}','${b.tenant}','${p.posting.tx}','${inv.tx}',${amount},'p1-${randomUUID().slice(0, 20)}','${b.customer}','${b.customer}');
       COMMIT;`,
    );
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,transaction_id)
       VALUES ('${id}','${inv.id}','${t.id}','${b.tenant}','payment','bank_transfer',${amount},'2026-12-05','${p.posting.tx}')`,
    );
    if (cleared) await must(h, 'admin', `UPDATE platform_payments SET cleared_on = ${cleared === 'today' ? "(now() AT TIME ZONE 'Asia/Colombo')::date" : `'${cleared}'`} WHERE id = '${id}'`);
    return id;
  };
  const refund = async (t: Tenant, inv: Inv, amount: number, kind = 'refund') => {
    const id = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on)
       VALUES ('${id}','${inv.id}','${t.id}','${b.tenant}','${kind}','bank_transfer',${amount},'2026-12-10')`,
    );
    return id;
  };

  // ---------- Attributions and ledger ----------
  const attributeSql = (t: string, r: Ref, codeId: string, extra = '') =>
    `INSERT INTO referral_attributions(id,tenant_id,partner_id,source,source_id,terms_id,rate_bp,status,created_by${extra ? ',company_reg_hash' : ''})
     VALUES ('${randomUUID()}','${t}','${r.id}','code','${codeId}','${terms}',1500,'pending','signup'${extra ? `,'${extra}'` : ''})`;
  const attribute = async (t: string, r: Ref) => {
    const c = await code(r.id);
    await must(h, 'admin', attributeSql(t, r, c));
    return h.scalar('admin', `SELECT id FROM referral_attributions WHERE tenant_id = '${t}' AND status = 'pending'`);
  };
  const lock = (a: string) => h.exec('admin', `UPDATE referral_attributions SET status = 'active', locked_at = now() WHERE id = '${a}'`);
  const accrueSql = (r: Ref, a: string, payment: string, o: { basis?: string; rate?: number; amount?: string; release?: string } = {}) =>
    `INSERT INTO partner_commission_entries(partner_id,kind,attribution_id,payment_id,basis,rate_bp,amount,release_on,created_by)
     VALUES ('${r.id}','accrue','${a}','${payment}',${o.basis ?? `public.platform_payment_commissionable('${payment}')`},${o.rate ?? 1500},
             ${o.amount ?? `coreguard.half_up_share(round(public.platform_payment_commissionable('${payment}') * 100), 1500, 10000) / 100`},
             ${o.release ? `'${o.release}'` : `(SELECT cleared_on + 45 FROM platform_payments WHERE id = '${payment}')`},'job')`;
  const accrual = (payment: string) => h.scalar('admin', `SELECT id FROM partner_commission_entries WHERE kind = 'accrue' AND payment_id = '${payment}'`);

  beforeAll(async () => {
    h = await createHarness('referrals103', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
    await must(h, 'admin', `UPDATE platform_billing_settings SET billing_tenant_id = '${b.tenant}' WHERE id = 1`);
    terms = await h.scalar('admin', `SELECT id FROM programme_terms WHERE role = 'referrer' AND version = 1`);
    agreement = await h.scalar('admin', `SELECT id FROM programme_terms WHERE role = 'partner' AND version = 1`);
    // The CoreGuard databases have no company members; the self-referral rule reads them (as the real schema has them).
    await must(
      h,
      'admin',
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS email varchar(320);
       CREATE TABLE IF NOT EXISTS tenant_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
         user_id uuid NOT NULL REFERENCES users(id), role varchar(50) NOT NULL DEFAULT 'owner', status varchar(20) NOT NULL DEFAULT 'active', voided_at timestamptz);`,
    );
  }, 180_000);
  afterAll(async () => {
    await h?.drop();
  });

  describe('the commissionable amount (6.2)', () => {
    it('is the licence and add-on share of the payment before VAT, never AI credits', async () => {
      const t = await newTenant();
      const inv = await issue(t, [['licence', 7500], ['extra_company', 2500]]);
      const p = await pay(t, inv, inv.total);
      expect(await h.scalar('admin', `SELECT public.platform_payment_commissionable('${p}')::text`)).toBe('10000.00');
      const t2 = await newTenant();
      const inv2 = await issue(t2, [['licence', 7500]]);
      const part = await pay(t2, inv2, 1000);
      expect(await h.scalar('admin', `SELECT public.platform_payment_commissionable('${part}')::text`)).toBe('847.46');
    });
  });

  describe('codes and leads', () => {
    it('gives codes only to live referrers; a code never changes and is never deleted', async () => {
      const waiting = await referrer({ live: false });
      expect(await h.exec('admin', `INSERT INTO referral_codes(partner_id,code,created_by) VALUES ('${waiting.id}','WAITING1','u')`)).toMatch(/live referrers/);
      const r = await referrer();
      const c = await code(r.id, 'KASUN-2027');
      expect(await h.exec('admin', `INSERT INTO referral_codes(partner_id,code,created_by) VALUES ('${r.id}','KASUN-2027','u')`)).toMatch(/referral_codes_code_uq/);
      expect(await h.exec('admin', `INSERT INTO referral_codes(partner_id,code,created_by) VALUES ('${r.id}','kasun','u')`)).toMatch(/check constraint/);
      expect(await h.exec('admin', `UPDATE referral_codes SET code = 'OTHER123' WHERE id = '${c}'`)).toMatch(/never changes/);
      await must(h, 'admin', `UPDATE referral_codes SET active = false, campaign = 'Spring' WHERE id = '${c}'`);
      expect(await h.exec('admin', `DELETE FROM referral_codes WHERE id = '${c}'`)).toMatch(/never deleted/);
    });

    it('keeps the first valid lead for a business; renews once; converted is final', async () => {
      const a = await referrer();
      const other = await referrer();
      const reg = hex();
      const lead = randomUUID();
      const sql = (id: string, p: string) =>
        `INSERT INTO referral_leads(id,partner_id,business_name,reg_no_enc,reg_no_hash,registered_by,expires_at)
         VALUES ('${id}','${p}','Lanka Traders','${ENC}','${reg}','u',now() + interval '90 days')`;
      expect(await h.exec('admin', `INSERT INTO referral_leads(partner_id,business_name,registered_by,expires_at) VALUES ('${a.id}','No id','u',now() + interval '90 days')`)).toMatch(
        /identity_ck/,
      );
      await must(h, 'admin', sql(lead, a.id));
      expect(await h.exec('admin', sql(randomUUID(), other.id))).toMatch(/referral_leads_reg_uq/);
      expect(await h.exec('admin', `UPDATE referral_leads SET business_name = 'X' WHERE id = '${lead}'`)).toMatch(/keeps the business/);
      expect(await h.exec('admin', `UPDATE referral_leads SET expires_at = expires_at + interval '30 days' WHERE id = '${lead}'`)).toMatch(/renewed once/);
      await must(h, 'admin', `UPDATE referral_leads SET expires_at = expires_at + interval '30 days', renewed = true WHERE id = '${lead}'`);
      expect(await h.exec('admin', `UPDATE referral_leads SET expires_at = expires_at + interval '30 days' WHERE id = '${lead}'`)).toMatch(/renewed once/);
      const t = await newTenant();
      await must(h, 'admin', `UPDATE referral_leads SET status = 'converted', tenant_id = '${t.id}' WHERE id = '${lead}'`);
      expect(await h.exec('admin', `UPDATE referral_leads SET status = 'active', tenant_id = NULL WHERE id = '${lead}'`)).toMatch(/final/);
      expect(await h.exec('admin', `DELETE FROM referral_leads WHERE id = '${lead}'`)).toMatch(/never deleted/);
      // Once the first lead is closed, another partner may register the business.
      await must(h, 'admin', sql(randomUUID(), other.id));
    });
  });

  describe('G26 part 3: attributions', () => {
    it('attributes a company once, to a live referrer, with the referral terms and their rate', async () => {
      const r = await referrer();
      const c = await code(r.id);
      const t = await newTenant();
      expect(
        await h.exec('admin', attributeSql(t.id, r, c).replace(`'${terms}',1500`, `'${terms}',2000`)),
      ).toMatch(G26);
      expect(await h.exec('admin', attributeSql(t.id, r, c).replace(`'${terms}'`, `'${agreement}'`))).toMatch(G26);
      expect(await h.exec('admin', attributeSql(t.id, r, c).replace("'pending'", "'active'"))).toMatch(G26);
      await must(h, 'admin', attributeSql(t.id, r, c));
      const other = await referrer();
      expect(await h.exec('admin', attributeSql(t.id, other, await code(other.id)))).toMatch(/referral_attributions_live_uq/);
      // Someone else's code, a waiting referrer, or the billing company: refused.
      const t2 = await newTenant();
      expect(await h.exec('admin', attributeSql(t2.id, other, c))).toMatch(G26);
      const waiting = await referrer({ live: false });
      expect(await h.exec('admin', attributeSql(t2.id, waiting, c))).toMatch(G26);
      expect(await h.exec('admin', attributeSql(b.tenant, r, c))).toMatch(/billing company/);
    });

    it('never attributes a company to a partner its own people belong to, or with its own registration number', async () => {
      const email = `${randomUUID()}@bookone.test`;
      const owner = await person(email);
      const nic = hex();
      const r = await referrer({ owner, nic });
      const c = await code(r.id);
      const t = await newTenant();
      const u = randomUUID();
      await must(h, 'admin', `INSERT INTO users(id,email) VALUES ('${u}','${email.toUpperCase()}'); INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${t.id}','${u}')`);
      expect(await h.exec('admin', attributeSql(t.id, r, c))).toMatch(/own people/);
      const t2 = await newTenant();
      expect(await h.exec('admin', attributeSql(t2.id, r, c, nic))).toMatch(/own registration number/);
      await must(h, 'admin', attributeSql(t2.id, r, c, hex()));
      // A partner member who joins the company before the first payment stops the lock.
      const a = await h.scalar('admin', `SELECT id FROM referral_attributions WHERE tenant_id = '${t2.id}'`);
      await must(h, 'admin', `INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${t2.id}','${u}')`);
      await pay(t2, await issue(t2), 8850);
      expect(await lock(a)).toMatch(/own people/);
    });

    it('locks at the first cleared payment and keeps its rate, terms and source; ended or void is final', async () => {
      const r = await referrer();
      const t = await newTenant();
      const a = await attribute(t.id, r);
      expect(await lock(a)).toMatch(/first cleared payment/);
      const inv = await issue(t);
      await pay(t, inv, 8850, null);
      expect(await lock(a)).toMatch(/first cleared payment/);
      await must(h, 'admin', `UPDATE platform_payments SET cleared_on = (now() AT TIME ZONE 'Asia/Colombo')::date WHERE invoice_id = '${inv.id}'`);
      expect(await lock(a)).toBeNull();
      expect(await h.exec('admin', `UPDATE referral_attributions SET rate_bp = 2000 WHERE id = '${a}'`)).toMatch(/keeps its company/);
      expect(await h.exec('admin', `UPDATE referral_attributions SET locked_at = now() WHERE id = '${a}'`)).toMatch(/moving its status/);
      await must(h, 'admin', `UPDATE referral_attributions SET hide_name = true WHERE id = '${a}'`);
      expect(await h.exec('admin', `UPDATE referral_attributions SET status = 'void', end_reason = 'x' WHERE id = '${a}'`)).toMatch(/cannot move/);
      expect(await h.exec('admin', `UPDATE referral_attributions SET status = 'ended' WHERE id = '${a}'`)).toMatch(/says why/);
      await must(h, 'admin', `UPDATE referral_attributions SET status = 'ended', end_reason = 'company_closed' WHERE id = '${a}'`);
      expect(await h.exec('admin', `UPDATE referral_attributions SET status = 'active' WHERE id = '${a}'`)).toMatch(/final/);
      expect(await h.exec('admin', `DELETE FROM referral_attributions WHERE id = '${a}'`)).toMatch(/never deleted/);
    });

    it('needs a reason, evidence and a second operator for a manual attribution', async () => {
      const r = await referrer();
      const t = await newTenant();
      const id = randomUUID();
      const sql = (reason: string) =>
        `INSERT INTO referral_attributions(id,tenant_id,partner_id,source,terms_id,rate_bp,status,reason,evidence,created_by)
         VALUES ('${id}','${t.id}','${r.id}','manual','${terms}',1500,'proposed',${reason},'Email of 3 March','operator-1')`;
      expect(await h.exec('admin', sql('NULL'))).toMatch(/reason and evidence/);
      await must(h, 'admin', sql(`'Customer says Kasun brought them'`));
      expect(await h.exec('admin', `UPDATE referral_attributions SET status = 'pending', approved_by = 'operator-1' WHERE id = '${id}'`)).toMatch(/second operator/);
      await must(h, 'admin', `UPDATE referral_attributions SET status = 'pending', approved_by = 'operator-2' WHERE id = '${id}'`);
    });

    it('decides a dispute once, with a reason, by someone other than who raised it', async () => {
      const r = await referrer();
      const t = await newTenant();
      const a = await attribute(t.id, r);
      const d = randomUUID();
      await must(h, 'admin', `INSERT INTO referral_disputes(id,attribution_id,raised_by_kind,raised_by,statement) VALUES ('${d}','${a}','customer','owner-1','We found BookOne ourselves.')`);
      expect(await h.exec('admin', `INSERT INTO referral_disputes(attribution_id,raised_by_kind,raised_by,statement) VALUES ('${a}','customer','owner-1','Again please.')`)).toMatch(
        /referral_disputes_open_uq/,
      );
      expect(await h.exec('admin', `UPDATE referral_disputes SET status = 'upheld', decided_by = 'owner-1', decision = 'ok' WHERE id = '${d}'`)).toMatch(/someone other/);
      await must(h, 'admin', `UPDATE referral_disputes SET status = 'upheld', decided_by = 'operator-1', decision = 'No sign of the referral' WHERE id = '${d}'`);
      expect(await h.exec('admin', `UPDATE referral_disputes SET status = 'rejected' WHERE id = '${d}'`)).toMatch(/final/);
    });
  });

  describe('G26 part 2: the commission ledger', () => {
    const locked = async () => {
      const r = await referrer();
      const t = await newTenant();
      const a = await attribute(t.id, r);
      const inv = await issue(t, [['licence', 7500], ['extra_company', 2500]]);
      const p = await pay(t, inv, inv.total);
      expect(await lock(a)).toBeNull();
      return { r, t, a, inv, p };
    };

    it('accrues the locked rate on the commissionable amount, half a cent up, released after the hold', async () => {
      const { r, a, p } = await locked();
      expect(await h.exec('admin', accrueSql(r, a, p, { basis: '11800' }))).toMatch(/commissionable amount/);
      expect(await h.exec('admin', accrueSql(r, a, p, { rate: 2000, amount: '2000' }))).toMatch(/locked rate/);
      expect(await h.exec('admin', accrueSql(r, a, p, { amount: '1500.01' }))).toMatch(/half a cent up/);
      expect(await h.exec('admin', accrueSql(r, a, p, { release: '2026-01-20' }))).toMatch(/hold/);
      expect(await h.exec('admin', accrueSql(r, a, p))).toBeNull();
      expect(
        await h.scalar('admin', `SELECT basis::text || '/' || amount::text || '/' || (release_on - (now() AT TIME ZONE 'Asia/Colombo')::date)::text FROM partner_commission_entries WHERE payment_id = '${p}'`),
      ).toBe('10000.00/1500.00/45');
      expect(await h.exec('admin', accrueSql(r, a, p))).toMatch(/partner_commission_accrue_uq/);
      const e = await accrual(p);
      expect(await h.exec('admin', `UPDATE partner_commission_entries SET amount = 1 WHERE id = '${e}'`)).toMatch(/never changed or deleted/);
      expect(await h.exec('admin', `DELETE FROM partner_commission_entries WHERE id = '${e}'`)).toMatch(/never changed or deleted/);
    });

    it('accrues only on a cleared payment of the attributed company, to its partner, while the attribution is locked', async () => {
      const r = await referrer();
      const t = await newTenant();
      const a = await attribute(t.id, r);
      const inv = await issue(t);
      const uncleared = await pay(t, inv, 4000, null);
      expect(await h.exec('admin', accrueSql(r, a, uncleared))).toMatch(/locked attribution/);
      const cleared = await pay(t, inv, 4850);
      expect(await lock(a)).toBeNull();
      expect(await h.exec('admin', accrueSql(r, a, uncleared))).toMatch(/cleared payment/);
      const other = await referrer();
      expect(await h.exec('admin', accrueSql(other, a, cleared))).toMatch(/locked attribution/);
      const t2 = await newTenant();
      const someoneElse = await pay(t2, await issue(t2), 8850);
      expect(await h.exec('admin', accrueSql(r, a, someoneElse))).toMatch(/attributed company/);
      expect(await h.exec('admin', accrueSql(r, a, cleared))).toBeNull();
    });

    it('releases no earlier than the release day and never more than is left', async () => {
      const { r, a, p } = await locked();
      await must(h, 'admin', accrueSql(r, a, p));
      const e = await accrual(p);
      const rel = (amount: string) =>
        h.exec('admin', `INSERT INTO partner_commission_entries(partner_id,kind,attribution_id,accrue_id,amount,created_by) VALUES ('${r.id}','release','${a}','${e}',${amount},'job')`);
      expect(await rel('1500')).toMatch(/not released before/);
      // An accrual whose hold has passed (planted by the table owner, as an older payment would be).
      await must(
        h,
        'admin',
        `BEGIN; ALTER TABLE partner_commission_entries DISABLE TRIGGER cg_g26_commission_entries;
         UPDATE partner_commission_entries SET release_on = (now() AT TIME ZONE 'Asia/Colombo')::date - 1 WHERE id = '${e}';
         ALTER TABLE partner_commission_entries ENABLE TRIGGER cg_g26_commission_entries; COMMIT;`,
      );
      expect(await rel('1500.01')).toMatch(/never more than/);
      expect(await rel('1000')).toBeNull();
      expect(await rel('600')).toMatch(/never more than/);
      expect(await rel('500')).toBeNull();
    });

    it('claws back a refund or chargeback of the paid invoice, never more than the payment earned', async () => {
      const { r, t, a, inv, p } = await locked();
      await must(h, 'admin', accrueSql(r, a, p));
      const e = await accrual(p);
      const claw = (payment: string, amount: string) =>
        h.exec(
          'admin',
          `INSERT INTO partner_commission_entries(partner_id,kind,attribution_id,accrue_id,payment_id,amount,created_by) VALUES ('${r.id}','clawback','${a}','${e}','${payment}',${amount},'job')`,
        );
      expect(await claw(p, '100')).toMatch(/refund or chargeback/);
      const rf = await refund(t, inv, 5900);
      expect(await claw(rf, '1500.01')).toMatch(/never takes back more/);
      expect(await claw(rf, '750')).toBeNull();
      expect(await claw(rf, '1')).toMatch(/partner_commission_clawback_uq/);
      const cb = await refund(t, inv, 5900, 'chargeback');
      expect(await claw(cb, '751')).toMatch(/never takes back more/);
      expect(await claw(cb, '750')).toBeNull();
    });

    it('adjusts only with a reason and a second operator', async () => {
      const r = await referrer();
      const adj = (by: string, approved: string | null, reason: string | null) =>
        h.exec(
          'admin',
          `INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by) VALUES ('${r.id}','adjust',-250,${reason ? `'${reason}'` : 'NULL'},'${by}',${approved ? `'${approved}'` : 'NULL'})`,
        );
      expect(await adj('operator-1', null, 'Correction')).toMatch(/second operator/);
      expect(await adj('operator-1', 'operator-1', 'Correction')).toMatch(/second operator/);
      expect(await adj('operator-1', 'operator-2', null)).toMatch(/reason/);
      expect(await adj('operator-1', 'operator-2', 'Double counted in March')).toBeNull();
    });
  });

  describe('attributing a code and the commission job', () => {
    const attributeCode = (t: string, ref: string, reg: string | null = null) =>
      h.scalar('admin', `SELECT public.referral_attribute_code('${t}', '${ref}', 'signup', ${reg ? `'${reg}'` : 'NULL'})`);

    it('attributes a typed code or a link once, before the first payment, never to the company own partner', async () => {
      const nic = hex();
      const r = await referrer({ nic });
      await code(r.id, 'NIMAL-01');
      const t = await newTenant();
      expect(await attributeCode(t.id, 'code:x')).toBe('invalid');
      expect(await attributeCode(t.id, 'code:NOPE-99')).toBe('not_found');
      expect(await attributeCode(t.id, 'code:nimal-01', nic)).toBe('own');
      expect(await attributeCode(t.id, 'link:nimal-01')).toBe('ok');
      expect(await h.scalar('admin', `SELECT source || ':' || status || ':' || rate_bp FROM referral_attributions WHERE tenant_id = '${t.id}'`)).toBe('link:pending:1500');
      expect(await attributeCode(t.id, 'code:NIMAL-01')).toBe('already');
      const paid = await newTenant();
      await pay(paid, await issue(paid), 8850);
      expect(await attributeCode(paid.id, 'code:NIMAL-01')).toBe('paid');
      expect(await attributeCode(b.tenant, 'code:NIMAL-01')).toBe('own');
      await must(h, 'admin', `UPDATE referral_codes SET active = false WHERE code = 'NIMAL-01'`);
      expect(await attributeCode((await newTenant()).id, 'code:NIMAL-01')).toBe('not_found');
      // A company login sees no codes (row-level security), so it can attribute nothing.
      await code(r.id, 'NIMAL-02');
      const other = await newTenant();
      expect(await h.scalar('app', `SELECT public.referral_attribute_code('${other.id}', 'code:NIMAL-02', 'x')`)).not.toBe('ok');
      const before = await h.scalar('admin', `SELECT count(*) FROM referral_attributions`);
      await h.exec('app', `SELECT public.referral_run_once()`);
      expect(await h.scalar('admin', `SELECT count(*) FROM referral_attributions`)).toBe(before);
    });

    it('locks, accrues, releases after the hold and claws back refunds, once each, as CoreGuard expects', async () => {
      const r = await referrer();
      const c = await code(r.id);
      const t = await newTenant();
      expect(await attributeCode(t.id, `code:${await h.scalar('admin', `SELECT code FROM referral_codes WHERE id = '${c}'`)}`)).toBe('ok');
      const run = () => h.scalar('admin', `SELECT public.referral_run_once()::text`);
      const inv = await issue(t, [['licence', 7500], ['extra_company', 2500]]);
      const p = await pay(t, inv, inv.total);
      const ai = await issue(t, [['ai_pack_small', 1000]]).catch(() => null);
      if (ai) await pay(t, ai, ai.total);
      await run();
      expect(await h.scalar('admin', `SELECT status FROM referral_attributions WHERE tenant_id = '${t.id}'`)).toBe('active');
      expect(await h.scalar('admin', `SELECT string_agg(kind || ':' || amount, ',' ORDER BY created_at) FROM partner_commission_entries WHERE partner_id = '${r.id}'`)).toBe(
        'accrue:1500.00',
      );
      await run();
      expect(await h.scalar('admin', `SELECT count(*) FROM partner_commission_entries WHERE partner_id = '${r.id}'`)).toBe('1');
      const e = await accrual(p);
      await must(
        h,
        'admin',
        `BEGIN; ALTER TABLE partner_commission_entries DISABLE TRIGGER cg_g26_commission_entries;
         UPDATE partner_commission_entries SET release_on = (now() AT TIME ZONE 'Asia/Colombo')::date WHERE id = '${e}';
         ALTER TABLE partner_commission_entries ENABLE TRIGGER cg_g26_commission_entries; COMMIT;`,
      );
      await refund(t, inv, 2950);
      await run();
      await run();
      expect(await h.scalar('admin', `SELECT string_agg(kind || ':' || amount, ',' ORDER BY kind) FROM partner_commission_entries WHERE partner_id = '${r.id}'`)).toBe(
        'accrue:1500.00,clawback:375.00,release:1500.00',
      );
    });

    it('releases a yearly payment one twelfth a month from the release day', async () => {
      const r = await referrer();
      const text = `Y${randomUUID().slice(0, 7).toUpperCase()}`;
      await code(r.id, text);
      const t = await newTenant();
      expect(await attributeCode(t.id, `code:${text}`)).toBe('ok');
      const inv = await issue(t, [['licence', 10000]], 'year');
      const p = await pay(t, inv, inv.total);
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      const e = await accrual(p);
      await must(
        h,
        'admin',
        `BEGIN; ALTER TABLE partner_commission_entries DISABLE TRIGGER cg_g26_commission_entries;
         UPDATE partner_commission_entries SET release_on = (now() AT TIME ZONE 'Asia/Colombo')::date - 40 WHERE id = '${e}';
         ALTER TABLE partner_commission_entries ENABLE TRIGGER cg_g26_commission_entries; COMMIT;`,
      );
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      expect(await h.scalar('admin', `SELECT string_agg(amount::text, ',') FROM partner_commission_entries WHERE accrue_id = '${e}' AND kind = 'release'`)).toBe('250.00');
    });

    it('voids a pending attribution at the lock when a partner member has joined the company', async () => {
      const email = `${randomUUID()}@bookone.test`;
      const r = await referrer({ owner: await person(email) });
      const text = `S${randomUUID().slice(0, 7).toUpperCase()}`;
      await code(r.id, text);
      const t = await newTenant();
      expect(await attributeCode(t.id, `code:${text}`)).toBe('ok');
      const u = randomUUID();
      await must(h, 'admin', `INSERT INTO users(id,email) VALUES ('${u}','${email}'); INSERT INTO tenant_memberships(tenant_id,user_id) VALUES ('${t.id}','${u}')`);
      await pay(t, await issue(t), 8850);
      await h.scalar('admin', `SELECT public.referral_run_once()::text`);
      expect(await h.scalar('admin', `SELECT status || ':' || end_reason FROM referral_attributions WHERE tenant_id = '${t.id}'`)).toBe('void:self_referral');
    });
  });

  it('is invisible to other companies and partners: a company sees its own attribution, a Hub its own rows', async () => {
    for (const t of ['referral_codes', 'referral_clicks', 'referral_leads', 'referral_attributions', 'referral_disputes', 'partner_commission_entries']) {
      expect(await h.scalar('app', `SELECT count(*) FROM ${t}`), t).toBe('0');
    }
    const r = await referrer();
    const t = await newTenant();
    const a = await attribute(t.id, r);
    const other = await referrer();
    const sql = h.connect('app');
    try {
      const seen = await sql.begin(async (tx) => {
        await tx`SELECT set_config('app.current_tenant_id', ${t.id}, true)`;
        const mine = await tx`SELECT id FROM referral_attributions`;
        await tx`SELECT set_config('app.current_tenant_id', '', true)`;
        await tx`SELECT set_config('app.current_partner_id', ${other.id}, true)`;
        const theirs = await tx`SELECT id FROM referral_attributions`;
        await tx`SELECT set_config('app.current_partner_id', ${r.id}, true)`;
        const own = await tx`SELECT id FROM referral_attributions`;
        return { mine: mine.map((x) => String(x.id)), theirs: theirs.length, own: own.map((x) => String(x.id)) };
      });
      expect(seen).toEqual({ mine: [a], theirs: 0, own: [a] });
    } finally {
      await sql.end();
    }
  });
});
