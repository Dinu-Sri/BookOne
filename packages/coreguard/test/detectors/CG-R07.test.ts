import { randomUUID } from 'node:crypto';
import type { Company } from '../clean-company';
import { must, postingSql } from '../clean-company';
import { detector } from '../detector';
import { liveListing, liveProvider, openMarket, paidOrder, placeOrder, chargeOf, refundSql, type Provider } from '../market-fixtures';
import { plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';

/**
 * CG-R07: marketplace orders, the provider's invoices and BookOne's fees agree (migration 120; design 12.5 to 12.8). The company is
 * the customer in the first cases, then the provider's own company, then the platform billing company.
 */
let ref = '';
const last = `(date_trunc('month', colombo_today()::timestamp) - interval '1 month')::date`;
const restore = (h: Harness) =>
  plant(
    h,
    `DELETE FROM platform_fee_payments; DELETE FROM platform_fee_lines; DELETE FROM platform_fee_statements; DELETE FROM service_order_events; DELETE FROM service_refunds;
     DELETE FROM service_payments; DELETE FROM service_charges; DELETE FROM service_quotes; DELETE FROM service_orders; UPDATE service_listings SET status = 'removed';
     UPDATE platform_billing_settings SET billing_tenant_id = NULL WHERE id = 1;`,
  );
/** An owner of the company, so it can order. */
async function customer(h: Harness, c: Company) {
  const owner = randomUUID();
  await must(h, 'admin', `INSERT INTO users(id,email) VALUES ('${owner}','${owner}@c.test'); INSERT INTO tenant_memberships(tenant_id,user_id,role) VALUES ('${c.tenant}','${owner}','owner')`);
  return { tenant: c.tenant, owner };
}
async function doc(h: Harness, c: Company, net: number, type = 'sales_invoice') {
  const x = postingSql(c, '2026-10-01', [['1300', 'debit', String(net)], ['4000', 'credit', String(net)]]);
  const id = randomUUID();
  await must(
    h,
    'app',
    `BEGIN; ${x.sql} INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
     VALUES ('${id}','${c.tenant}','${c.customer}','${x.posting.tx}','${type}','R7-${id.slice(0, 8)}','open',now(),${net},0,${net},0,${net}); COMMIT;`,
  );
  return id;
}
const billingIs = (h: Harness, tenant: string) => plant(h, `UPDATE platform_billing_settings SET billing_tenant_id = '${tenant}' WHERE id = 1;`);
async function statement(h: Harness, c: Company, p: Provider, d: string, total: number) {
  const id = randomUUID();
  await must(
    h,
    'admin',
    `BEGIN; INSERT INTO platform_fee_statements(id,partner_id,billing_tenant_id,month,document_id,document_number,issue_date,due_date,subtotal,tax_total,total,created_by)
       VALUES ('${id}','${p.id}','${c.tenant}',${last},'${d}','R7',colombo_today(),colombo_today(),${total},0,${total},'job');
     INSERT INTO platform_fee_lines(statement_id,kind,charge_id,refund_id,listing_id,month,amount,description) SELECT '${id}',kind,charge_id,refund_id,listing_id,month,amount,'x' FROM service_fees_due('${p.id}', ${last}); COMMIT;`,
  );
  return id;
}

detector('CG-R07', [
  {
    name: 'accepts an order that was paid, refunded in part and given its credit note',
    plant: async (h, c) => {
      await openMarket(h);
      const p = await liveProvider(h, c);
      const l = await liveListing(h, p);
      const buyer = await customer(h, c);
      const { charge } = await paidOrder(h, buyer, p, l);
      await must(h, 'admin', refundSql(charge, p, 1000));
      await must(h, 'admin', `UPDATE service_charges SET invoice_document_id = '${await doc(h, c, 10000)}' WHERE id = '${charge}'; UPDATE service_refunds SET credit_document_id = '${await doc(h, c, 1000, 'sales_return')}' WHERE charge_id = '${charge}'`);
      await placeOrder(h, buyer, l);
    },
    expect: () => [],
    restore,
  },
  {
    name: 'finds a charge and a fee that are not what was ordered',
    plant: async (h, c) => {
      const p = await liveProvider(h);
      ref = await chargeOf(h, await placeOrder(h, await customer(h, c), await liveListing(h, p)));
      await plant(h, `UPDATE service_charges SET subtotal = 9000, total = 9000, fee = 800 WHERE id = '${ref}';`);
    },
    expect: () => [
      { subject: { kind: 'amount', ref }, difference: '-100000', severity: 'high' },
      { subject: { kind: 'fee', ref }, difference: '-10000' },
    ],
    restore,
  },
  {
    name: 'finds an order that counts as paid with no payment, and one paid to someone else',
    plant: async (h, c) => {
      const p = await liveProvider(h);
      const other = await liveProvider(h);
      const l = await liveListing(h, p);
      const buyer = await customer(h, c);
      const a = await paidOrder(h, buyer, p, l);
      const b = await paidOrder(h, buyer, p, l);
      await plant(h, `DELETE FROM service_payments WHERE charge_id = '${a.charge}'; UPDATE service_payments SET payout_account_id = '${other.account}' WHERE charge_id = '${b.charge}';`);
      ref = `${a.charge},${await h.scalar('admin', `SELECT id FROM service_payments WHERE charge_id = '${b.charge}'`)}`;
    },
    expect: () => [
      { subject: { kind: 'evidence', ref: ref.split(',')[0]! }, difference: '1000000' },
      { subject: { kind: 'payee', ref: ref.split(',')[1]! }, difference: '1000000' },
    ],
    restore,
  },
  {
    name: 'finds a provider invoice and a credit note that differ from the order',
    plant: async (h, c) => {
      const p = await liveProvider(h, c);
      const buyer = randomUUID();
      const other = randomUUID();
      await must(h, 'admin', `INSERT INTO tenants(id,name,status) VALUES ('${other}','Buyer','active'); INSERT INTO users(id,email) VALUES ('${buyer}','${buyer}@c.test'); INSERT INTO tenant_memberships(tenant_id,user_id,role) VALUES ('${other}','${buyer}','owner')`);
      const { charge } = await paidOrder(h, { tenant: other, owner: buyer }, p, await liveListing(h, p));
      await must(h, 'admin', refundSql(charge, p, 2000));
      await plant(h, `UPDATE service_charges SET invoice_document_id = '${await doc(h, c, 9500)}' WHERE id = '${charge}'; UPDATE service_refunds SET credit_document_id = '${await doc(h, c, 1500, 'sales_return')}' WHERE charge_id = '${charge}';`);
      ref = `${charge},${await h.scalar('admin', `SELECT id FROM service_refunds WHERE charge_id = '${charge}'`)}`;
    },
    expect: () => [
      { subject: { kind: 'invoice', ref: ref.split(',')[0]! }, difference: '-50000' },
      { subject: { kind: 'credit_note', ref: ref.split(',')[1]! }, difference: '-50000' },
    ],
    restore,
  },
  {
    name: 'finds a wrong line, a statement that does not add up, and a payment nobody recorded',
    plant: async (h, c) => {
      const p = await liveProvider(h);
      const { charge } = await paidOrder(h, await customer(h, c), p, await liveListing(h, p));
      await plant(h, `UPDATE service_charges SET paid_on = ${last} WHERE id = '${charge}';`);
      const id = await statement(h, c, p, await doc(h, c, 1000), 1000);
      await plant(h, `UPDATE platform_fee_lines SET amount = 900 WHERE statement_id = '${id}'; UPDATE platform_fee_statements SET paid = 50 WHERE id = '${id}';`);
      ref = `${id},${await h.scalar('admin', `SELECT id FROM platform_fee_lines WHERE statement_id = '${id}'`)}`;
    },
    expect: () => [
      { subject: { kind: 'statement', ref: ref.split(',')[0]! }, difference: '10000' },
      { subject: { kind: 'line', ref: ref.split(',')[1]! }, difference: '-10000' },
      { subject: { kind: 'settled', ref: ref.split(',')[0]! }, difference: '5000' },
    ],
    restore,
  },
  {
    name: 'finds a refund whose fee was never given back',
    plant: async (h, c) => {
      await billingIs(h, c.tenant);
      const p = await liveProvider(h);
      const { charge } = await paidOrder(h, await customer(h, c), p, await liveListing(h, p));
      await plant(h, `UPDATE service_charges SET paid_on = ${last} WHERE id = '${charge}';`);
      await must(h, 'admin', refundSql(charge, p, 5000));
      const id = await statement(h, c, p, await doc(h, c, 1000), 1000);
      // Dated in the month of the statement, but not on it.
      await plant(h, `UPDATE service_refunds SET refunded_on = ${last} WHERE charge_id = '${charge}'; UPDATE platform_fee_statements SET created_at = now() + interval '1 minute' WHERE id = '${id}';`);
      ref = (await h.scalar('admin', `SELECT id FROM service_refunds WHERE charge_id = '${charge}'`))!;
    },
    expect: () => [{ subject: { kind: 'credit', ref }, difference: '50000' }],
    restore,
  },
]);
