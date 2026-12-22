/**
 * Resellers (migration 109, docs/PARTNER_PROGRAMME_DESIGN.md section 11 and 11.9). Guard G26 part 6: the link a company
 * accepts itself, the billing owner that follows it, the wholesale charges the database works out, and the protection of
 * a reseller's clients.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { liveReferrer, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { liveReseller } from './reseller-fixtures';
import { clientCompany, liveSupportPartner, link as supportLink, paidInvoice, plantAttribution, plantLink, today, type ClientCompany } from './support-fixtures';

const G26 = /COREGUARD G26/;

describe.skipIf(!runPostgres)('resellers (109)', () => {
  let h: Harness;
  let b: Company;
  const month = `date_trunc('month', ${today}::timestamp)::date`;

  const client = async (sub = `'active',NULL`) => {
    const c = await clientCompany(h);
    await must(h, 'admin', `INSERT INTO platform_subscriptions(tenant_id,status,trial_ends_at) VALUES ('${c.tenant}',${sub})`);
    return c;
  };
  const invite = async (c: ClientCompany, r: { id: string; owner: string }) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO reseller_links(id,tenant_id,partner_id,proposed_by) VALUES ('${id}','${c.tenant}','${r.id}','${r.owner}')`);
    return id;
  };
  const accept = (id: string, user: string) => h.scalar('admin', `SELECT reseller_link_accept('${id}','${user}')`);
  const linked = async (c: ClientCompany, r: { id: string; owner: string }) => {
    const id = await invite(c, r);
    expect(await accept(id, c.owner)).toBe('active');
    return id;
  };
  /** Moves the start (and an end) of a link into the past, to judge months that have begun. */
  const since = (id: string, from: string) => plant(h, `UPDATE reseller_links SET started_on = ${from}, starts_on = ${from} WHERE id = '${id}';`);
  const owner = (c: ClientCompany) =>
    h.scalar('admin', `SELECT status || ':' || billing_owner || ':' || coalesce(reseller_partner_id::text, '-') FROM platform_subscriptions WHERE tenant_id = '${c.tenant}'`);
  const charges = (r: { id: string }, m = month) =>
    h.scalar('admin', `SELECT coalesce(string_agg(product_code || ':' || days || '/' || month_days || ':' || amount::numeric(14,2), ',' ORDER BY covers_from, product_code), '') FROM reseller_charges('${r.id}', ${m})`);

  /** A posted document in the billing company. */
  const doc = async (net: number, type = 'sales_invoice') => {
    const vat = Math.round(net * 18) / 100;
    const total = Math.round((net + vat) * 100) / 100;
    const p = postingSql(b, '2026-10-01', [['1300', 'debit', String(total)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
    const id = randomUUID();
    await must(
      h,
      'app',
      `BEGIN; ${p.sql}
       INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
       VALUES ('${id}','${b.tenant}','${b.customer}','${p.posting.tx}','${type}','RS-${id.slice(0, 8)}','open',now(),${net},${vat},${total},0,${total}); COMMIT;`,
    );
    return { id, tx: p.posting.tx, net, vat, total };
  };
  const invoiceSql = (id: string, r: { id: string }, d: Awaited<ReturnType<typeof doc>>, o: { month?: string; due?: string; lines?: string } = {}) =>
    `INSERT INTO reseller_invoices(id,partner_id,billing_tenant_id,document_id,document_number,month,issue_date,due_date,subtotal,tax_total,total,created_by)
       VALUES ('${id}','${r.id}','${b.tenant}','${d.id}','RS',${o.month ?? month},${o.due ?? today},${o.due ?? today},${d.net},${d.vat},${d.total},'job');
     INSERT INTO reseller_invoice_lines(invoice_id,link_id,tenant_id,item_id,product_code,price_id,covers_from,covers_to,days,month_days,unit_price,amount,description)
       SELECT '${id}',link_id,tenant_id,item_id,product_code,price_id,covers_from,covers_to,days,month_days,unit_price,${o.lines ?? 'amount'},'x' FROM reseller_charges('${r.id}', ${o.month ?? month});`;
  const issue = async (r: { id: string }, o: { due?: string } = {}) => {
    const d = await doc(Number(await h.scalar('admin', `SELECT sum(amount) FROM reseller_charges('${r.id}', ${month})`)));
    const id = randomUUID();
    await must(h, 'admin', `BEGIN; ${invoiceSql(id, r, d, o)} COMMIT;`);
    return { id, d };
  };
  const settled = (id: string) => h.scalar('admin', `SELECT status || ':' || settled FROM reseller_invoices WHERE id = '${id}'`);
  const sweep = () => h.scalar('admin', `SELECT reseller_sweep()`);

  beforeAll(async () => {
    h = await createHarness('reseller109', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
  }, 180_000);
  afterAll(() => h?.drop());

  describe('the link and the billing owner', () => {
    it('is accepted by the company, never by the reseller, and moves the billing', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const id = await invite(c, r);
      expect(await h.exec('admin', `SELECT reseller_link_accept('${id}','${c.viewer}')`)).toMatch(G26);
      expect(await h.exec('admin', `SELECT reseller_link_accept('${id}','${randomUUID()}')`)).not.toBeNull();
      expect(await accept(id, c.owner)).toBe('active');
      expect(await owner(c)).toBe(`active:reseller:${r.id}`);
    });
    it('needs a live reseller, a company with its own subscription, and not its own company', async () => {
      const r = await liveReferrer(h);
      const c = await client();
      const sql = (tenant: string, p: { id: string; owner: string }) =>
        `INSERT INTO reseller_links(tenant_id,partner_id,proposed_by) VALUES ('${tenant}','${p.id}','${p.owner}')`;
      expect(await h.exec('admin', sql(c.tenant, r))).toMatch(G26);
      const live = await liveReseller(h);
      expect(await h.exec('admin', sql((await clientCompany(h)).tenant, live))).toMatch(G26);
      await plant(h, `INSERT INTO users(id,email) SELECT gen_random_uuid(), email FROM auth_users WHERE id::text = '${live.owner}';
        INSERT INTO tenant_memberships(tenant_id,user_id,role,primary_role_id) SELECT '${c.tenant}', u.id, 'owner', '${c.roles.owner}' FROM users u JOIN auth_users a ON a.email = u.email WHERE a.id::text = '${live.owner}';`);
      expect(await h.exec('admin', sql(c.tenant, live))).toMatch(G26);
    });
    it('never has a billing owner without its link, or a link without its billing owner', async () => {
      const r = await liveReseller(h);
      const c = await client();
      expect(await h.exec('admin', `UPDATE platform_subscriptions SET billing_owner = 'reseller', reseller_partner_id = '${r.id}' WHERE tenant_id = '${c.tenant}'`)).toMatch(G26);
      const id = await invite(c, r);
      expect(await h.exec('admin', `UPDATE reseller_links SET status = 'active', accepted_by = '${c.owner}', accepted_at = now() WHERE id = '${id}'`)).toMatch(G26);
      expect(await accept(id, c.owner)).toBe('active');
      expect(await h.exec('admin', `UPDATE platform_subscriptions SET billing_owner = 'direct', reseller_partner_id = NULL WHERE tenant_id = '${c.tenant}'`)).toMatch(G26);
    });
    it('waits until the period already paid for ends, and until nothing is unpaid', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await must(h, 'admin', `UPDATE platform_subscriptions SET current_period_start = ${today} - 10, current_period_end = ${today} + 20 WHERE tenant_id = '${c.tenant}'`);
      const id = await invite(c, r);
      expect(await accept(id, c.owner)).toBe('scheduled');
      expect(await owner(c)).toBe('active:direct:-');
      // It is not billed for another period on the day it moves.
      expect(await h.scalar('admin', `SELECT count(*) FROM platform_due_renewals(${today} + 30) WHERE tenant_id = '${c.tenant}'`)).toBe('0');
      await plant(h, `UPDATE reseller_links SET starts_on = ${today} WHERE id = '${id}'; UPDATE platform_subscriptions SET current_period_end = ${today} WHERE tenant_id = '${c.tenant}';`);
      await sweep();
      expect(await owner(c)).toBe(`active:reseller:${r.id}`);
    });
    it('ends the support link and the referral, and earns nobody commission', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const s = await liveSupportPartner(h);
      await supportLink(h, c, s);
      await plantAttribution(h, c.tenant, (await liveReferrer(h)).id);
      await linked(c, r);
      expect(await h.scalar('admin', `SELECT status FROM support_links WHERE tenant_id = '${c.tenant}'`)).toBe('ended');
      expect(await h.scalar('admin', `SELECT status || ':' || end_reason FROM referral_attributions WHERE tenant_id = '${c.tenant}'`)).toBe('ended:moved_to_reseller');
    });
    it('keeps a support partner that is the reseller itself, and is not for a complimentary company', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'complimentary', status_reason = 'promotion' WHERE tenant_id = '${c.tenant}'`);
      expect(await h.exec('admin', `INSERT INTO reseller_links(tenant_id,partner_id,proposed_by) VALUES ('${c.tenant}','${r.id}','${r.owner}')`)).toMatch(/complimentary/);
      await must(h, 'admin', `UPDATE platform_subscriptions SET status = 'active', status_reason = NULL WHERE tenant_id = '${c.tenant}'`);
      await plantLink(h, c.tenant, r.id, `${today} - 10`);
      await linked(c, r);
      expect(await h.scalar('admin', `SELECT status FROM support_links WHERE tenant_id = '${c.tenant}'`)).toBe('active');
    });
    it('is not invoiced by BookOne too', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await linked(c, r);
      const d = await doc(7500);
      expect(
        await h.exec('admin', `INSERT INTO platform_invoices(subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
          SELECT id,tenant_id,'${b.tenant}','${d.id}','X','subscription','month',${today},${today} + 30,${today},${today} + 7,${d.net},${d.vat},${d.total} FROM platform_subscriptions WHERE tenant_id = '${c.tenant}'`),
      ).toMatch(/billed through its reseller/);
      expect(await h.scalar('admin', `SELECT count(*) FROM platform_due_renewals(${today} + 400) WHERE tenant_id = '${c.tenant}'`)).toBe('0');
    });
    it('keeps a client working when its trial ends', async () => {
      const r = await liveReseller(h);
      const c = await client(`'trial',now() + interval '5 days'`);
      await linked(c, r);
      expect(await owner(c)).toBe(`trial:reseller:${r.id}`);
      await plant(h, `UPDATE platform_subscriptions SET trial_ends_at = now() - interval '1 hour' WHERE tenant_id = '${c.tenant}';`);
      await h.scalar('admin', `SELECT platform_expire_trials()`);
      expect(await owner(c)).toBe(`active:reseller:${r.id}`);
    });
  });

  describe('wholesale charges', () => {
    it('charges a whole month at LKR 5,000, and a part month by its days', async () => {
      const r = await liveReseller(h);
      await since(await linked(await client(), r), month);
      expect(await charges(r)).toMatch(/^licence:(28|29|30|31)\/\1:5000\.00$/);
      const q = await liveReseller(h);
      await since(await linked(await client(), q), `DATE '2026-12-22'`);
      expect(await charges(q, `DATE '2026-12-01'`)).toBe('licence:10/31:1612.90');
      expect(await charges(q, `DATE '2027-01-01'`)).toBe('licence:10/31:1612.90,licence:31/31:5000.00');
    });
    it('starts the day after the free trial', async () => {
      const r = await liveReseller(h);
      const c = await client(`'trial',TIMESTAMPTZ '2027-01-10 12:00+05:30'`);
      await since(await linked(c, r), `DATE '2026-12-28'`);
      expect(await charges(r, `DATE '2026-12-01'`)).toBe('');
      expect(await charges(r, `DATE '2027-01-01'`)).toBe('licence:21/31:3387.10');
    });
    it('counts a trial that ends at midnight to the day before', async () => {
      const r = await liveReseller(h);
      await since(await linked(await client(`'trial',TIMESTAMPTZ '2027-01-11 00:00+05:30'`), r), `DATE '2026-12-28'`);
      expect(await charges(r, `DATE '2027-01-01'`)).toBe('licence:21/31:3387.10');
    });
    it('charges nothing for a month that began while the client was paused, and never charges it later', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await since(await linked(c, r), `(${month} - interval '2 months')::date`);
      const event = (at: string, status: string) =>
        `INSERT INTO platform_subscription_events(subscription_id,tenant_id,to_status,reason,created_at) SELECT id,tenant_id,'${status}','operator',${at} FROM platform_subscriptions WHERE tenant_id = '${c.tenant}';`;
      await plant(h, event(`${month}::timestamptz - interval '50 days'`, 'paused') + event(`${month}::timestamptz - interval '10 days'`, 'active'));
      expect(await h.scalar('admin', `SELECT count(*) FROM reseller_charges('${r.id}', ${month})`)).toBe('2');
    });
    it('waits with a client that starts during a month, and is due once someone is charged from the first', async () => {
      const r = await liveReseller(h);
      const due = () => h.scalar('admin', `SELECT count(*) FROM reseller_invoices_due() WHERE partner_id = '${r.id}'`);
      await since(await linked(await client(), r), `${month} + 1`);
      expect(await due()).toBe('0');
      expect(await h.scalar('admin', `SELECT count(*) FROM reseller_invoices_due((${month} + interval '1 month')::date) WHERE partner_id = '${r.id}'`)).toBe('1');
      await since(await linked(await client(), r), month);
      expect(await due()).toBe('1');
      await issue(r);
      expect(await due()).toBe('0');
    });
    it('charges add-ons at their wholesale price, and stops at a planned end', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const id = await linked(c, r);
      await since(id, `DATE '2026-12-01'`);
      await plant(h, `INSERT INTO platform_subscription_items(subscription_id,product_code,starts_at) SELECT id,'extra_website',TIMESTAMPTZ '2026-12-22 09:00+05:30' FROM platform_subscriptions WHERE tenant_id = '${c.tenant}';
        UPDATE reseller_links SET ends_on = DATE '2027-01-01' WHERE id = '${id}';`);
      expect(await charges(r, `DATE '2027-02-01'`)).toBe('licence:31/31:5000.00,extra_website:10/31:532.26');
    });
    it('is invoiced once, whole, and only with the amounts the database works out', async () => {
      const r = await liveReseller(h);
      await since(await linked(await client(), r), month);
      await since(await linked(await client(), r), month);
      const wrong = await doc(9000);
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(randomUUID(), r, wrong, { lines: '4500' })} COMMIT;`)).toMatch(G26);
      await h.exec('admin', 'ROLLBACK');
      const part = await doc(5000);
      const id = randomUUID();
      expect(await h.exec('admin', `BEGIN; ${invoiceSql(id, r, part).replace(/;$/, ' LIMIT 1;')} COMMIT;`)).toMatch(/every client/);
      await h.exec('admin', 'ROLLBACK');
      const inv = await issue(r);
      expect(inv.d.net).toBe(10000);
      expect(await charges(r)).toBe('');
      expect(await h.exec('admin', `UPDATE reseller_invoices SET total = 1 WHERE id = '${inv.id}'`)).not.toBeNull();
      expect(await h.exec('admin', `DELETE FROM reseller_invoice_lines WHERE invoice_id = '${inv.id}'`)).toMatch(G26);
    });
    it('takes a payment that is a receipt in the billing company, and no more than is due', async () => {
      const r = await liveReseller(h);
      await since(await linked(await client(), r), month);
      const inv = await issue(r);
      const p = postingSql(b, '2026-12-05', [['1100', 'debit', String(inv.d.total)], ['1300', 'credit', String(inv.d.total)]]);
      await must(h, 'app', `BEGIN; ${p.sql} INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
        VALUES ('${randomUUID()}','${b.tenant}','${p.posting.tx}','${inv.d.tx}',${inv.d.total},'rs-${randomUUID().slice(0, 20)}','${b.customer}','${b.customer}'); COMMIT;`);
      const pay = (amount: number, tx: string | null) =>
        `INSERT INTO reseller_payments(invoice_id,method,amount,received_on,transaction_id,created_by) VALUES ('${inv.id}','bank_transfer',${amount},${today},${tx ? `'${tx}'` : 'NULL'},'op')`;
      expect(await h.exec('admin', pay(inv.d.total, null))).toMatch(G26);
      expect(await h.exec('admin', pay(inv.d.total + 1, p.posting.tx))).toMatch(G26);
      await must(h, 'admin', pay(inv.d.total, p.posting.tx));
      expect(await settled(inv.id)).toBe('paid:5900.00');
    });
  });

  describe('protecting the clients', () => {
    it('leaves from the first of next month, and the reseller cannot leave for the company', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const id = await linked(c, r);
      expect(await h.exec('admin', `SELECT reseller_link_leave('${id}','${c.viewer}','No')`)).not.toBeNull();
      expect(await h.scalar('admin', `SELECT reseller_link_leave('${id}','${c.owner}','Going direct') = (${month} + interval '1 month')::date`)).toMatch(/^t/);
      expect(await owner(c)).toBe(`active:reseller:${r.id}`);
      await h.scalar('admin', `SELECT reseller_link_keep('${c.tenant}','${c.owner}')`);
      expect(await h.scalar('admin', `SELECT coalesce(ends_on::text, '-') FROM reseller_links WHERE id = '${id}'`)).toBe('-');
      // The reseller stops: also from the first, and the company cannot undo it.
      expect(await h.exec('admin', `SELECT reseller_link_leave('${id}','${r.owner}','Not paid')`)).toBeNull();
      await h.scalar('admin', `SELECT reseller_link_keep('${c.tenant}','${c.owner}')`);
      expect(await h.scalar('admin', `SELECT end_kind || ':' || (ends_on > ${today}) FROM reseller_links WHERE id = '${id}'`)).toBe('reseller:true');
    });
    it('moves from one reseller to another in one step', async () => {
      const a = await liveReseller(h);
      const z = await liveReseller(h);
      const c = await client();
      const first = await linked(c, a);
      const next = await invite(c, z);
      expect(await accept(next, c.owner)).toBe('scheduled');
      await plant(h, `UPDATE reseller_links SET ends_on = ${today} WHERE id = '${first}'; UPDATE reseller_links SET starts_on = ${today} WHERE id = '${next}';`);
      await sweep();
      expect(await owner(c)).toBe(`active:reseller:${z.id}`);
    });
    it('lets clients go at once at 30 days overdue, with the unused days credited to the reseller', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const id = await linked(c, r);
      await since(id, month);
      const inv = await issue(r, { due: `${today} - 30` });
      await sweep();
      expect(await h.scalar('admin', `SELECT string_agg(step, ',' ORDER BY step) FROM reseller_overdue_events WHERE invoice_id = '${inv.id}'`)).toBe('direct_open,reminder_14');
      expect(await owner(c)).toBe(`active:reseller:${r.id}`);
      expect(await h.scalar('admin', `SELECT tenant_access_state('${c.tenant}')`)).toBe('full');
      expect(await h.scalar('admin', `SELECT reseller_link_leave('${id}','${c.owner}','Overdue') = ${today}`)).toMatch(/^t/);
      expect(await owner(c)).toBe('active:direct:-');
      const due = Number(await h.scalar('admin', `SELECT reseller_credit_due('${inv.id}','${id}')`));
      const expected = Number(await h.scalar('admin', `SELECT round(5000.0 * ((${month} + interval '1 month')::date - ${today}) / ((${month} + interval '1 month')::date - ${month}), 2)`));
      expect(due).toBe(expected);
      const credit = (d: Awaited<ReturnType<typeof doc>>) =>
        `INSERT INTO reseller_credits(invoice_id,link_id,document_id,subtotal,tax_total,total,created_by) VALUES ('${inv.id}','${id}','${d.id}',${d.net},${d.vat},${d.total},'job')`;
      expect(await h.exec('admin', credit(await doc(due + 1, 'sales_return')))).toMatch(G26);
      const owed = () => h.scalar('admin', `SELECT count(*) FROM reseller_credits_due() WHERE link_id = '${id}'`);
      expect(await owed()).toBe('1');
      const good = await doc(due, 'sales_return');
      await must(h, 'admin', credit(good));
      expect(await owed()).toBe('0');
      expect(await settled(inv.id)).toBe(`${good.total >= inv.d.total ? 'paid' : 'open'}:${good.total.toFixed(2)}`);
    });
    it('moves every client at 60 days, with 30 days before BookOne bills them and full access', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await since(await linked(c, r), month);
      await issue(r, { due: `${today} - 60` });
      await sweep();
      await sweep();
      expect(await owner(c)).toBe('active:direct:-');
      expect(await h.scalar('admin', `SELECT current_period_end - ${today} FROM platform_subscriptions WHERE tenant_id = '${c.tenant}'`)).toBe('30');
      expect(await h.scalar('admin', `SELECT end_kind FROM reseller_links WHERE tenant_id = '${c.tenant}'`)).toBe('overdue');
      expect(await h.scalar('admin', `SELECT tenant_access_state('${c.tenant}')`)).toBe('full');
    });
    it('moves every client when the partnership ends', async () => {
      const r = await liveReseller(h);
      const c = await client();
      await linked(c, r);
      await must(h, 'admin', `UPDATE partner_roles SET status = 'terminated', decision_reason = 'Ended' WHERE partner_id = '${r.id}' AND role = 'reseller'`);
      await sweep();
      expect(await owner(c)).toBe('active:direct:-');
      expect(await h.scalar('admin', `SELECT end_kind FROM reseller_links WHERE tenant_id = '${c.tenant}'`)).toBe('partnership');
    });
    it('waits with a planned start while the company owes BookOne', async () => {
      const r = await liveReseller(h);
      const c = await client();
      const inv = await paidInvoice(h, c.tenant, b.tenant, { start: `${today} - 30` });
      await plant(h, `UPDATE platform_invoices SET status = 'open' WHERE id = '${inv.invoice}';`);
      const id = await invite(c, r);
      expect(await h.exec('admin', `SELECT reseller_link_accept('${id}','${c.owner}')`)).toMatch(/unpaid BookOne invoice/);
    });
  });
});
