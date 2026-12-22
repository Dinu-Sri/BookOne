import { randomUUID } from 'node:crypto';
import type { Company } from '../clean-company';
import { must, postingSql } from '../clean-company';
import { detector } from '../detector';
import { plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';
import { liveReseller } from '../reseller-fixtures';

/**
 * CG-R13: a company's billing follows its reseller link, and a reseller's wholesale invoices hold every charge and credit at
 * the right amount (migration 109; design 11.4, 11.9). The company is the client in the first cases, the billing company after.
 */
const M = `date_trunc('month', public.colombo_today()::timestamp)`;
const month = (back: number) => `(${M} - interval '${back} months')::date`;
let ref = '';

const billingIs = (h: Harness, tenant: string | null) => plant(h, `UPDATE platform_billing_settings SET billing_tenant_id = ${tenant ? `'${tenant}'` : 'NULL'} WHERE id = 1;`);
const restore = (h: Harness) =>
  plant(
    h,
    `DELETE FROM reseller_credits; DELETE FROM reseller_payments; DELETE FROM reseller_invoice_lines; DELETE FROM reseller_invoices;
     DELETE FROM platform_invoices WHERE document_number = 'R13'; UPDATE platform_subscriptions SET billing_owner = 'direct', reseller_partner_id = NULL;
     DELETE FROM reseller_links; UPDATE platform_billing_settings SET billing_tenant_id = NULL WHERE id = 1;`,
  );

/** A client linked from the first of a month, `from` months ago, to the first of another (or still). */
async function link(h: Harness, tenant: string, partner: string, from: number, to: number | null) {
  const id = randomUUID();
  await plant(
    h,
    // The seeded wholesale price starts in December 2026; these months are earlier or later, whenever the test runs.
    `INSERT INTO platform_prices(product_code,audience,period,amount,effective_from)
       SELECT 'licence','wholesale','month',5000,DATE '2020-01-01' WHERE NOT EXISTS (SELECT 1 FROM platform_prices WHERE effective_from = DATE '2020-01-01');
     INSERT INTO platform_subscriptions(tenant_id,status) SELECT '${tenant}','active' WHERE NOT EXISTS (SELECT 1 FROM platform_subscriptions WHERE tenant_id = '${tenant}');
     INSERT INTO reseller_links(id,tenant_id,partner_id,status,proposed_by,starts_on,started_on,ended_on,end_kind,end_reason,ended_by)
     VALUES ('${id}','${tenant}','${partner}','${to === null ? 'active' : 'ended'}','x',${month(from)},${month(from)},${to === null ? 'NULL' : month(to)},${to === null ? 'NULL' : `'left'`},'x','x');
     UPDATE platform_subscriptions SET billing_owner = ${to === null ? `'reseller'` : `'direct'`}, reseller_partner_id = ${to === null ? `'${partner}'` : 'NULL'} WHERE tenant_id = '${tenant}';`,
  );
  return id;
}
async function otherCompany(h: Harness) {
  const id = randomUUID();
  await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${id}','Client','active')`);
  return id;
}
async function doc(h: Harness, c: Company, net: number) {
  const vat = Math.round(net * 18) / 100;
  const p = postingSql(c, '2026-10-01', [['1300', 'debit', String(net + vat)], ['4000', 'credit', String(net)], ['2200', 'credit', String(vat)]]);
  const id = randomUUID();
  await must(
    h,
    'app',
    `BEGIN; ${p.sql}
     INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
     VALUES ('${id}','${c.tenant}','${c.customer}','${p.posting.tx}','sales_invoice','R13-${id.slice(0, 8)}','open',now(),${net},${vat},${net + vat},0,${net + vat}); COMMIT;`,
  );
  return { id, net, vat, total: net + vat };
}
/** Invoices everything the partner is charged up to a month; `amount` in place of each line's. */
async function invoice(h: Harness, c: Company, partner: string, back: number, o: { net?: number; amount?: string } = {}) {
  const d = await doc(h, c, o.net ?? Number(await h.scalar('admin', `SELECT sum(amount) FROM reseller_charges('${partner}', ${month(back)})`)));
  const id = randomUUID();
  await plant(
    h,
    `INSERT INTO reseller_invoices(id,partner_id,billing_tenant_id,document_id,document_number,month,issue_date,due_date,subtotal,tax_total,total,created_by)
       VALUES ('${id}','${partner}','${c.tenant}','${d.id}','R13',${month(back)},${month(back)},${month(back)},${d.net},${d.vat},${d.total},'job');
     INSERT INTO reseller_invoice_lines(invoice_id,link_id,tenant_id,product_code,price_id,covers_from,covers_to,days,month_days,unit_price,amount,description)
       SELECT '${id}',link_id,tenant_id,product_code,price_id,covers_from,covers_to,days,month_days,unit_price,${o.amount ?? 'amount'},'x' FROM reseller_charges('${partner}', ${month(back)});`,
  );
  return id;
}

detector('CG-R13', [
  {
    name: 'accepts a client billed through its reseller, and a reseller invoiced for every month',
    plant: async (h, c) => {
      await billingIs(h, c.tenant);
      const r = await liveReseller(h);
      await link(h, await otherCompany(h), r.id, 4, 2);
      await invoice(h, c, r.id, 4);
      await invoice(h, c, r.id, 3);
    },
    expect: () => [],
    restore,
  },
  {
    name: 'finds billing that does not follow the link, and a client held for an unpaid bill',
    plant: async (h, c) => {
      const r = await liveReseller(h);
      await link(h, c.tenant, r.id, 1, null);
      ref = (await h.scalar('admin', `SELECT id FROM platform_subscriptions WHERE tenant_id = '${c.tenant}'`))!;
      await plant(
        h,
        `UPDATE platform_subscriptions SET status = 'read_only', status_reason = 'billing' WHERE id = '${ref}';
         UPDATE reseller_links SET status = 'ended', ended_on = public.colombo_today() WHERE tenant_id = '${c.tenant}';`,
      );
    },
    expect: () => [
      { subject: { kind: 'owner', ref }, difference: null, severity: 'high' },
      { subject: { kind: 'held', ref }, difference: null },
    ],
    restore,
  },
  {
    name: 'finds a period billed to the company as well as to its reseller',
    plant: async (h, c) => {
      const r = await liveReseller(h);
      await link(h, c.tenant, r.id, 2, null);
      const d = await doc(h, c, 7500);
      ref = randomUUID();
      await plant(
        h,
        `INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
         SELECT '${ref}',id,tenant_id,'${c.tenant}','${d.id}','R13','subscription','month',${month(1)},${month(0)},${month(1)},${month(1)},7500,1350,8850 FROM platform_subscriptions WHERE tenant_id = '${c.tenant}';`,
      );
    },
    expect: () => [{ subject: { kind: 'twice', ref }, difference: '885000' }],
    restore,
  },
  {
    name: 'finds a month no invoice has, with what it comes to',
    plant: async (h, c) => {
      await billingIs(h, c.tenant);
      const r = await liveReseller(h);
      ref = r.id;
      await link(h, await otherCompany(h), r.id, 3, 2);
    },
    expect: () => [{ subject: { kind: 'uninvoiced', ref }, difference: '500000' }],
    restore,
  },
  {
    name: 'finds a line at the wrong amount, and an invoice that differs from its lines',
    plant: async (h, c) => {
      await billingIs(h, c.tenant);
      const r = await liveReseller(h);
      await link(h, await otherCompany(h), r.id, 3, 2);
      const id = await invoice(h, c, r.id, 3, { net: 4900, amount: '4800' });
      ref = `${id},${await h.scalar('admin', `SELECT id FROM reseller_invoice_lines WHERE invoice_id = '${id}'`)}`;
    },
    expect: () => [
      { subject: { kind: 'line', ref: ref.split(',')[1]! }, difference: '-20000' },
      { subject: { kind: 'sum', ref: ref.split(',')[0]! }, difference: '10000' },
    ],
    restore,
  },
  {
    name: 'finds a settled amount no payment explains, and a credit not given',
    plant: async (h, c) => {
      await billingIs(h, c.tenant);
      const r = await liveReseller(h);
      const l = await link(h, await otherCompany(h), r.id, 3, 2);
      const id = await invoice(h, c, r.id, 3);
      // Moved on the first of the month it was invoiced for: the whole month comes back.
      await plant(h, `UPDATE reseller_invoices SET settled = 100 WHERE id = '${id}'; UPDATE reseller_links SET ended_on = ${month(3)} WHERE id = '${l}';`);
      ref = `${id}:${l}`;
    },
    expect: () => [
      { subject: { kind: 'settled', ref: ref.split(':')[0]! }, difference: '10000' },
      { subject: { kind: 'credit', ref }, difference: '500000' },
    ],
    restore,
  },
]);
