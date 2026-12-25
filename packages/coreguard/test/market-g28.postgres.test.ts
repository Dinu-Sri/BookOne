/**
 * The services marketplace (migration 120, docs/PARTNER_PROGRAMME_DESIGN.md section 12 and 12.13). Guard G28: listings, orders,
 * quotes, charges, payments to the provider only, refunds, reviews, disputes and BookOne's fees; and the daily job.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany, type Company } from './clean-company';
import { chargeOf, draftListing, liveListing, liveProvider, openMarket, orderSql, paidOrder, placeOrder, refundSql, transferSql, type Provider } from './market-fixtures';
import { hex64, liveReferrer, plant } from './partner-fixtures';
import { createHarness, runPostgres, type Harness } from './pg-harness';
import { clientCompany, operator, type ClientCompany } from './support-fixtures';

const G28 = /COREGUARD G28/;

describe.skipIf(!runPostgres)('marketplace (120)', () => {
  let h: Harness;
  let b: Company;
  let p: Provider;
  let c: ClientCompany;
  const run = (sql: string) => must(h, 'admin', sql);
  const no = async (sql: string, why: RegExp = G28) => expect(await h.exec('admin', sql)).toMatch(why);
  const status = (id: string) => h.scalar('admin', `SELECT status FROM service_orders WHERE id = '${id}'`);
  const move = (id: string, to: string, more = '') => `UPDATE service_orders SET status = '${to}'${more} WHERE id = '${id}'`;
  const charge = (id: string) => h.scalar('admin', `SELECT subtotal || ':' || vat || ':' || total || ':' || fee || ':' || status FROM service_charges WHERE id = '${id}'`);
  const events = (id: string) => h.scalar('admin', `SELECT string_agg(what, ',' ORDER BY id) FROM service_order_events WHERE order_id = '${id}'`);
  const sweep = () => h.scalar('admin', `SELECT service_sweep()`);
  const quoteSql = (order: string, amount: number, o: { kind?: string; lines?: number; until?: string; version?: number } = {}) =>
    `INSERT INTO service_quotes(order_id,version,kind,lines,subtotal,valid_until,created_by)
     VALUES ('${order}',${o.version ?? 1},'${o.kind ?? 'main'}','[{"description":"Work","amount":"${o.lines ?? amount}"}]',${amount},${o.until ?? 'colombo_today() + 14'},'${p.agentAuth}')`;
  const answer = (order: string, to = 'accepted', by = c.owner) => `UPDATE service_quotes SET status = '${to}', decided_by = '${by}' WHERE order_id = '${order}' AND status = 'sent'`;

  beforeAll(async () => {
    h = await createHarness('market120', ['sentinel_tables.sql']);
    b = await seedCleanCompany(h);
    await run(`ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS vat_registered varchar(1), ADD COLUMN IF NOT EXISTS vat_rate_percent numeric(8,2);`);
    await openMarket(h);
    p = await liveProvider(h);
    c = await clientCompany(h);
  }, 180_000);
  afterAll(() => h?.drop());

  describe('1 listings and fee terms', () => {
    it('need a live provider with its own company and an account of its own to be paid on', async () => {
      const r = await liveReferrer(h);
      await no(`INSERT INTO service_listings(partner_id,category,created_by) VALUES ('${r.id}','it','${r.owner}')`);
      await no(`INSERT INTO service_listings(partner_id,category,created_by) VALUES ('${p.id}','it','${p.financeAuth}')`);
      await no(`UPDATE partner_orgs SET own_tenant_id = '${c.tenant}' WHERE id = '${p.id}'`);
      const q = await liveProvider(h);
      const l = await draftListing(h, q);
      await plant(h, `UPDATE partner_payout_accounts SET status = 'replaced' WHERE id = '${q.account}';`);
      await no(`UPDATE service_listing_versions SET status = 'in_review', submitted_by = '${q.owner}' WHERE id = '${l.version}'`, /verified bank account/);
    });
    it('need the documents of the category, and a warranty for goods', async () => {
      const a = await draftListing(h, p, { category: 'accounting' });
      const send = (v: string) => `UPDATE service_listing_versions SET status = 'in_review', submitted_by = '${p.owner}' WHERE id = '${v}'`;
      await no(send(a.version), /verified document: licence/);
      await no(send((await draftListing(h, p, { category: 'hardware' })).version), /warranty/);
      await no(send((await draftListing(h, p, { category: 'legal' })).version), /not open/);
      await run(send((await draftListing(h, p, { category: 'hardware', warranty: 'One year' })).version));
    });
    it('are approved by an operator who is not one of the provider’s people, and never change after', async () => {
      const l = await draftListing(h, p);
      const op = await operator(h);
      const v = (set: string) => `UPDATE service_listing_versions SET ${set} WHERE id = '${l.version}'`;
      await no(v(`status = 'approved', reviewed_by = '${op.auth}'`));
      await no(v(`status = 'in_review', submitted_by = '${p.agentAuth}'`));
      await run(v(`status = 'in_review', submitted_by = '${p.owner}'`));
      await no(v(`price = 1`));
      await no(v(`status = 'approved', reviewed_by = '${p.owner}'`));
      await no(v(`status = 'changes_requested', reviewed_by = '${op.auth}'`));
      await run(v(`status = 'changes_requested', reviewed_by = '${op.auth}', review_note = 'Say what is included'`));
      await run(v(`included = 'Router', status = 'in_review'`));
      await run(v(`status = 'approved', reviewed_by = '${op.auth}'`));
      expect(await h.scalar('admin', `SELECT status || ':' || (current_version_id = '${l.version}') FROM service_listings WHERE id = '${l.listing}'`)).toBe('live:true');
      await no(v(`price = 1`));
      await no(`DELETE FROM service_listing_versions WHERE id = '${l.version}'`);
    });
    it('keep fee terms: a new version instead, from today on', async () => {
      await no(`UPDATE service_category_terms SET rate_bp = 1 WHERE category = 'it'`);
      await no(`INSERT INTO service_category_terms(category,version,fee_model,rate_bp,effective_from,created_by) VALUES ('it',2,'percent',900,colombo_today() - 1,'x')`);
      await no(`INSERT INTO service_category_terms(category,version,fee_model,rate_bp,effective_from,created_by) VALUES ('it',3,'percent',900,colombo_today(),'x')`);
    });
  });

  describe('2 placing an order', () => {
    it('names the live version, by the company’s own person, in an open marketplace', async () => {
      const l = await liveListing(h, p);
      const id = randomUUID();
      await no(orderSql(id, { tenant: c.tenant, owner: p.agent }, l), /own people/);
      await run(`UPDATE marketplace_settings SET is_open = false`);
      await no(orderSql(id, c, l), /not open/);
      await run(`UPDATE marketplace_settings SET is_open = true`);
      await plant(h, `UPDATE tenants SET status = 'read_only' WHERE id = '${c.tenant}';`);
      await no(orderSql(id, c, l), /read-only/);
      await plant(h, `UPDATE tenants SET status = 'active' WHERE id = '${c.tenant}';`);
      const v2 = randomUUID();
      await run(`INSERT INTO service_listing_versions(id,listing_id,version,kind,title,summary,description,price,delivery_days,cancellation,created_by) VALUES ('${v2}','${l.listing}',2,'fixed','T','S','D',12000,5,'strict','${p.owner}');
        UPDATE service_listing_versions SET status = 'in_review', submitted_by = '${p.owner}' WHERE id = '${v2}';`);
      // A change in review leaves the live version as it is.
      await run(orderSql(id, c, l));
      await run(`UPDATE service_listing_versions SET status = 'approved', reviewed_by = '${l.operator.auth}' WHERE id = '${v2}'`);
      await no(orderSql(randomUUID(), c, l), /has changed/);
      await run(`UPDATE service_listings SET status = 'paused', paused_by = 'provider' WHERE id = '${l.listing}'`);
      await no(orderSql(randomUUID(), c, { ...l, version: v2 }), /cannot be ordered/);
      expect(await charge(await chargeOf(h, id))).toBe('10000.00:0.00:10000.00:1000.00:due');
      await no(`UPDATE service_orders SET rate_bp = 1 WHERE id = '${id}'`);
      await no(`DELETE FROM service_orders WHERE id = '${id}'`);
    });
    it('adds the provider’s own VAT, and stops when that changed', async () => {
      const q = await liveProvider(h);
      await run(`INSERT INTO sales_settings(tenant_id,vat_registered,vat_rate_percent) VALUES ('${q.tenant}','1',18)`);
      const l = await liveListing(h, q, { price: '99.99' });
      const id = await placeOrder(h, c, l);
      expect(await charge(await chargeOf(h, id))).toBe('99.99:18.00:117.99:10.00:due');
      await run(`UPDATE sales_settings SET vat_registered = '0' WHERE tenant_id = '${q.tenant}'`);
      await no(orderSql(randomUUID(), c, l), /VAT has changed/);
    });
    it('marks an order of the provider’s own company, and stops a new provider at its limit', async () => {
      const q = await liveProvider(h);
      const l = await liveListing(h, q, { price: '600000' });
      const owner = (await h.scalar('admin', `SELECT u.id FROM users u JOIN auth_users a ON a.email = u.email WHERE a.id::text = '${q.owner}'`))!;
      const own = await placeOrder(h, { tenant: q.tenant, owner }, l);
      expect(await h.scalar('admin', `SELECT self_order FROM service_orders WHERE id = '${own}'`)).toBe('true');
      await paidOrder(h, c, q, l);
      expect(await h.scalar('admin', `SELECT service_fee_debt('${q.id}')`)).toBe('60000.00');
      await no(orderSql(randomUUID(), c, l), /no new orders/);
    });
  });

  describe('3 quotes', () => {
    it('are written once, answered by the company, and become the charge', async () => {
      const id = await placeOrder(h, c, await liveListing(h, p, { kind: 'from', price: '4000' }));
      expect(await status(id)).toBe('requested');
      await no(quoteSql(id, 5000, { lines: 4999 }), /add up/);
      await no(quoteSql(id, 3000), /not less/);
      await no(move(id, 'quoted'));
      await run(quoteSql(id, 5000));
      expect(await status(id)).toBe('quoted');
      await run(quoteSql(id, 6000, { version: 2 }));
      await no(`UPDATE service_quotes SET subtotal = 1 WHERE order_id = '${id}' AND version = 2`);
      await no(answer(id, 'accepted', p.agent));
      await no(move(id, 'awaiting_payment'));
      await run(answer(id));
      expect(await status(id)).toBe('awaiting_payment');
      expect(await charge(await chargeOf(h, id))).toBe('6000.00:0.00:6000.00:600.00:due');
      await no(`UPDATE service_quotes SET status = 'declined', decided_by = '${c.owner}' WHERE order_id = '${id}' AND version = 2`);
      await no(quoteSql(id, 100, { version: 3, kind: 'extra' }));
      await run(transferSql(await chargeOf(h, id), p, 6000));
      await run(quoteSql(id, 1000, { version: 3, kind: 'extra' }));
      await run(answer(id));
      expect(await charge(await chargeOf(h, id, 2))).toBe('1000.00:0.00:1000.00:100.00:due');
      await no(`UPDATE service_charges SET subtotal = 1, total = 1 WHERE order_id = '${id}' AND seq = 2`);
      await no(`INSERT INTO service_charges(order_id,seq,kind,subtotal,vat,total,due_on) VALUES ('${id}',3,'main',1,0,1,colombo_today())`);
    });
    it('that were declined or ran out wait for a new one', async () => {
      const id = await placeOrder(h, c, await liveListing(h, p, { kind: 'quote' }));
      await run(quoteSql(id, 5000));
      await run(answer(id, 'declined'));
      expect(await status(id)).toBe('requested');
      await run(quoteSql(id, 5000, { version: 2 }));
      await plant(h, `UPDATE service_quotes SET valid_until = colombo_today() - 1 WHERE order_id = '${id}' AND version = 2;`);
      await no(answer(id), /no longer valid/);
      await sweep();
      expect(await status(id)).toBe('requested');
      expect(await events(id)).toBe('placed,quoted,requested,quote_declined,quoted,requested,quote_expired');
    });
  });

  describe('4 the steps', () => {
    it('go only forward as the design says', async () => {
      const l = await liveListing(h, p, { revisions: 1 });
      const id = await placeOrder(h, c, l);
      await no(move(id, 'paid'), /whole price/);
      await no(move(id, 'in_progress'));
      await run(transferSql(await chargeOf(h, id), p, 10000));
      expect(await status(id)).toBe('paid');
      expect(await h.scalar('admin', `SELECT due_on - colombo_today() FROM service_orders WHERE id = '${id}'`)).toBe('5');
      await no(move(id, 'cancelled'));
      await no(move(id, 'delivered'));
      await run(move(id, 'in_progress'));
      await run(move(id, 'delivered'));
      await no(move(id, 'accepted'), /by itself/);
      await no(move(id, 'accepted', `, accepted_by = '${p.agent}'`));
      await no(move(id, 'in_progress'));
      await run(move(id, 'in_progress', ', changes_used = 1'));
      await run(move(id, 'delivered'));
      await no(move(id, 'in_progress', ', changes_used = 2'), /used up/);
      await run(move(id, 'accepted', `, accepted_by = '${c.owner}'`));
      await no(`UPDATE service_orders SET close_reason = 'x' WHERE id = '${id}'`);
      expect(await events(id)).toBe('placed,paid,in_progress,delivered,in_progress,delivered,accepted');
      await no(`UPDATE service_order_events SET what = 'x' WHERE order_id = '${id}'`);
      await run(`UPDATE service_order_events SET told_at = now() WHERE order_id = '${id}'`);
    });
  });

  describe('5 payments', () => {
    it('go to the provider’s own verified account, confirmed by its money people', async () => {
      const l = await liveListing(h, p);
      const id = await placeOrder(h, c, l);
      const ch = await chargeOf(h, id);
      const other = await liveProvider(h);
      await no(transferSql(ch, p, 10000, { account: other.account }), /own verified bank account/);
      await no(transferSql(ch, p, 10000, { by: p.agentAuth }), /confirmed by/);
      await no(transferSql(ch, p, 10000, { by: c.owner }), /confirmed by/);
      await no(transferSql(ch, p, 10000, { on: 'colombo_today() + 1' }), /dated/);
      await run(transferSql(ch, p, 4000));
      expect(await status(id)).toBe('awaiting_payment');
      await no(move(id, 'cancelled'));
      await run(transferSql(ch, p, 7000));
      expect(await status(id)).toBe('paid');
      await no(transferSql(ch, p, 1), /does not wait/);
      await no(`UPDATE service_charges SET paid = 1, status = 'due' WHERE id = '${ch}'; SELECT 1 / (SELECT count(*) FROM service_charges WHERE id = '${ch}' AND paid <> 11000)`, /division/);
      await no(`UPDATE service_payments SET amount = 1 WHERE charge_id = '${ch}'`);
      await no(`DELETE FROM service_payments WHERE charge_id = '${ch}'`);
      // 1,000 was too much: it goes back without a credit note, and the price itself stays paid.
      await no(refundSql(ch, p, 1001).replace('charge_id,amount', 'charge_id,kind,amount').replace(`'${ch}',`, `'${ch}','overpaid',`), /not more/);
      await run(refundSql(ch, p, 1000).replace('charge_id,amount', 'charge_id,kind,amount').replace(`'${ch}',`, `'${ch}','overpaid',`));
      expect(await status(id)).toBe('paid');
      expect(await events(id)).toBe('placed,part_paid,paid,paid_too_much,refund');
    });
    it('by gateway name its payment once, and count even when they come late', async () => {
      const op = await operator(h);
      const g = randomUUID();
      await no(`INSERT INTO partner_gateway_accounts(partner_id,merchant_id,secret_enc,secret_last4,created_by) VALUES ('${p.id}','121','v1.x','1234','${p.financeAuth}')`);
      await run(`INSERT INTO partner_gateway_accounts(id,partner_id,merchant_id,secret_enc,secret_last4,created_by) VALUES ('${g}','${p.id}','121','v1.x','1234','${p.owner}')`);
      await no(`UPDATE partner_gateway_accounts SET status = 'verified', reviewed_by = '${p.owner}' WHERE id = '${g}'`);
      const id = await placeOrder(h, c, await liveListing(h, p));
      const ch = await chargeOf(h, id);
      const pay = (ref: string, amount = 10000) =>
        `INSERT INTO service_payments(charge_id,method,amount,gateway_account_id,gateway_payment_id,paid_on,verified_by_gateway,notice_hash) VALUES ('${ch}','gateway',${amount},'${g}','${ref}',colombo_today(),true,'${hex64()}')`;
      await no(pay('P1'), /own payment gateway/);
      await run(`UPDATE partner_gateway_accounts SET status = 'verified', reviewed_by = '${op.auth}' WHERE id = '${g}'`);
      await no(`UPDATE partner_gateway_accounts SET merchant_id = '999' WHERE id = '${g}'`);
      await no(pay('P1').replace('true', 'false'), G28);
      await run(move(id, 'cancelled', `, close_reason = 'x'`));
      await run(pay('P1'));
      await no(pay('P1'), /service_payments_gateway_uq/);
      expect(await status(id)).toBe('cancelled');
      expect(await charge(ch)).toContain(':paid');
      await run(refundSql(ch, p, 10000));
      expect(await charge(ch)).toContain(':refunded');
    });
  });

  describe('refunds', () => {
    it('give the price, its VAT and its fee back in exact shares, and close the order', async () => {
      const q = await liveProvider(h);
      await run(`INSERT INTO sales_settings(tenant_id,vat_registered,vat_rate_percent) VALUES ('${q.tenant}','1',18)`);
      const { order, charge: ch } = await paidOrder(h, c, q, await liveListing(h, q, { price: '100.01' }));
      await no(refundSql(ch, q, 118.02), /not more/);
      await no(refundSql(ch, q, 1, q.agentAuth), /recorded by/);
      for (const amount of ['39.33', '39.34', '39.34']) await run(refundSql(ch, q, amount));
      expect(await h.scalar('admin', `SELECT sum(amount) || ':' || sum(subtotal) || ':' || sum(vat) || ':' || sum(fee_credit) FROM service_refunds WHERE charge_id = '${ch}'`)).toBe('118.01:100.01:18.00:10.00');
      expect(await status(order)).toBe('refunded');
      await no(`UPDATE service_refunds SET amount = 1 WHERE charge_id = '${ch}'`);
    });
  });

  describe('7 reviews and disputes', () => {
    it('one review for an accepted order, by the company that ordered', async () => {
      const { order } = await paidOrder(h, c, p, await liveListing(h, p));
      const review = (by: string) => `INSERT INTO service_reviews(order_id,tenant_id,partner_id,rating,created_by) VALUES ('${order}','${b.tenant}','${p.id}',5,'${by}')`;
      await no(review(c.owner), /accepted order/);
      await run(`${move(order, 'in_progress')}; ${move(order, 'delivered')}; ${move(order, 'accepted', `, accepted_by = '${c.owner}'`)}`);
      await no(review(p.agent));
      await run(review(c.viewer));
      await no(review(c.owner), /service_reviews_order_id_key/);
      const upd = (set: string) => `UPDATE service_reviews SET ${set} WHERE order_id = '${order}'`;
      await no(upd('rating = 1'));
      await no(upd(`reply = 'Thanks', replied_by = '${c.owner}'`));
      await run(upd(`reply = 'Thanks', replied_by = '${p.owner}'`));
      await no(upd(`reply = 'More', replied_by = '${p.owner}'`));
      await no(upd(`status = 'removed', removed_by = '${p.owner}', removed_reason = 'x'`));
    });
    it('a dispute stops acceptance until an operator decides it', async () => {
      const { order } = await paidOrder(h, c, p, await liveListing(h, p, { revisions: 0 }));
      await run(`${move(order, 'in_progress')}; ${move(order, 'delivered')}`);
      const open = `INSERT INTO service_disputes(order_id,reason,detail,opened_by) VALUES ('${order}','late','Too late','${c.owner}')`;
      await no(open.replace(c.owner, p.agent));
      await run(open);
      await no(open, /service_disputes_open_uq/);
      await no(move(order, 'accepted', `, accepted_by = '${c.owner}'`), /in dispute/);
      const upd = (set: string) => `UPDATE service_disputes SET ${set} WHERE order_id = '${order}'`;
      await no(upd(`status = 'in_mediation'`), /still has time/);
      await no(upd(`provider_reply = 'x', replied_by = '${c.owner}'`));
      await run(upd(`provider_reply = 'We will do it again', replied_by = '${p.agentAuth}', status = 'replied'`));
      await run(upd(`status = 'in_mediation'`));
      await no(upd(`status = 'decided', outcome = 'redo', outcome_note = 'Again', decided_by = '${p.owner}'`));
      await run(upd(`status = 'decided', outcome = 'redo', outcome_note = 'Again', decided_by = '${(await operator(h)).auth}'`));
      expect(await status(order)).toBe('in_progress');
    });
    it('confidential messages are stored encrypted', async () => {
      await run(`UPDATE service_categories SET confidential = true WHERE code = 'marketing'`);
      const { order } = await paidOrder(h, c, p, await liveListing(h, p, { category: 'marketing' }));
      const say = (side: string, by: string, enc: boolean) => `INSERT INTO service_messages(order_id,side,author_id,author_name,body,encrypted) VALUES ('${order}','${side}','${by}','X','hello',${enc})`;
      await no(say('customer', c.owner, false), /encrypted/);
      await no(say('customer', p.agent, true), /only the company/);
      await run(say('customer', c.owner, true));
      await run(say('provider', p.agentAuth, true));
      await no(`DELETE FROM service_messages WHERE order_id = '${order}'`);
    });
  });

  describe('access for an order', () => {
    it('needs a paid order for a service that said it needs the books, and ends after acceptance', async () => {
      const grant = (order: string) =>
        `INSERT INTO access_grants(tenant_id,partner_id,purpose,purpose_id,role_id,note,ends_at,status,requested_by_kind,requested_by) VALUES ('${c.tenant}','${p.id}','order','${order}','${c.roles.viewer}','n',now() + interval '10 days','requested','partner','${p.agentAuth}')`;
      const none = await paidOrder(h, c, p, await liveListing(h, p));
      await no(grant(none.order), /COREGUARD G27/);
      const l = await liveListing(h, p, { access: 'viewer' });
      await no(grant(await placeOrder(h, c, l)), /COREGUARD G27/);
      const { order } = await paidOrder(h, c, p, l);
      await run(grant(order));
      const gap = () => h.scalar('admin', `SELECT coalesce(access_grant_purpose_gap(g), 'ok') FROM access_grants g WHERE purpose_id = '${order}'`);
      expect(await gap()).toBe('ok');
      await run(`${move(order, 'in_progress')}; ${move(order, 'delivered')}; ${move(order, 'accepted', `, accepted_by = '${c.owner}'`)}`);
      expect(await gap()).toBe('ok');
      await plant(h, `UPDATE service_orders SET accepted_at = now() - interval '8 days' WHERE id = '${order}';`);
      expect(await gap()).toMatch(/order access/);
      await sweep();
      expect(await h.scalar('admin', `SELECT status || ':' || (ended_at IS NOT NULL) || ':' || ended_by FROM access_grants WHERE purpose_id = '${order}'`)).toBe('lapsed:true:system');
    });
    it('ends at once when the order is cancelled or paid back', async () => {
      const { order, charge: ch } = await paidOrder(h, c, p, await liveListing(h, p, { access: 'viewer' }));
      await run(`INSERT INTO access_grants(tenant_id,partner_id,purpose,purpose_id,role_id,note,ends_at,status,requested_by_kind,requested_by) VALUES ('${c.tenant}','${p.id}','order','${order}','${c.roles.viewer}','n',now() + interval '10 days','requested','partner','${p.agentAuth}')`);
      await run(refundSql(ch, p, 10000));
      expect(await status(order)).toBe('refunded');
      expect(await h.scalar('admin', `SELECT status || ':' || end_reason FROM access_grants WHERE purpose_id = '${order}'`)).toBe('lapsed:The order was refunded.');
    });
  });

  describe('the daily job', () => {
    it('reminds, then cancels what nobody pays, and leaves a part payment alone', async () => {
      const l = await liveListing(h, p);
      const id = await placeOrder(h, c, l);
      const half = await placeOrder(h, c, l);
      await run(transferSql(await chargeOf(h, half), p, 1));
      const age = (d: number, order: string) => plant(h, `UPDATE service_charges SET created_at = now() - interval '${d} days', due_on = colombo_today() + 7 - ${d} WHERE order_id = '${order}';`);
      await age(5, id);
      await sweep();
      await sweep();
      expect(await events(id)).toBe('placed,unpaid');
      await age(8, id);
      await age(8, half);
      await sweep();
      expect(await status(id)).toBe('cancelled');
      expect(await status(half)).toBe('awaiting_payment');
    });
    it('accepts what nobody answers after its days, unless it is in dispute', async () => {
      const l = await liveListing(h, p);
      const make = async () => {
        const { order } = await paidOrder(h, c, p, l);
        await run(`${move(order, 'in_progress')}; ${move(order, 'delivered')}`);
        return order;
      };
      const [a, d] = [await make(), await make()];
      await run(`INSERT INTO service_disputes(order_id,reason,detail,opened_by) VALUES ('${d}','late','x','${c.owner}')`);
      await plant(h, `UPDATE service_orders SET delivered_at = now() - interval '3 days' WHERE id IN ('${a}','${d}');`);
      await sweep();
      expect(await events(a)).toContain('answer_delivery');
      await plant(h, `UPDATE service_orders SET delivered_at = now() - interval '8 days' WHERE id IN ('${a}','${d}');`);
      await sweep();
      expect(await status(a)).toBe('accepted');
      expect(await status(d)).toBe('delivered');
    });
    it('makes each month of a monthly service, and delivers it when it ends', async () => {
      const { order } = await paidOrder(h, c, p, await liveListing(h, p, { kind: 'subscription', price: '15000' }));
      await run(move(order, 'in_progress'));
      await sweep();
      expect(await h.scalar('admin', `SELECT count(*) FROM service_charges WHERE order_id = '${order}'`)).toBe('1');
      await plant(h, `UPDATE service_charges SET covers_from = (colombo_today() - interval '2 months')::date, covers_to = (colombo_today() - interval '1 month')::date - 1 WHERE order_id = '${order}';`);
      await sweep();
      expect(await h.scalar('admin', `SELECT count(*) || ':' || bool_and(fee = 1500) || ':' || max(covers_from) - colombo_today() FROM service_charges WHERE order_id = '${order}'`)).toMatch(/^3:true:-?[0-3]$/);
      await no(`UPDATE service_orders SET ends_on = colombo_today() - 1 WHERE id = '${order}'`);
      await plant(h, `UPDATE service_orders SET ends_on = colombo_today() - 1 WHERE id = '${order}';`);
      await sweep();
      expect(await status(order)).toBe('delivered');
      expect(await h.scalar('admin', `SELECT string_agg(status, ',' ORDER BY seq) FROM service_charges WHERE order_id = '${order}'`)).toBe('paid,cancelled,cancelled');
    });
  });

  describe('6 fees', () => {
    const last = `(date_trunc('month', colombo_today()::timestamp) - interval '1 month')::date`;
    const doc = async (net: number, o: { type?: string; tenant?: Company; total?: number } = {}) => {
      const t = o.tenant ?? b;
      const x = postingSql(t, '2026-10-01', [['1300', 'debit', String(net)], ['4000', 'credit', String(net)]]);
      const id = randomUUID();
      await must(h, 'app', `BEGIN; ${x.sql}
        INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,tax_total,total,paid_amount,balance_due)
        VALUES ('${id}','${t.tenant}','${t.customer}','${x.posting.tx}','${o.type ?? 'sales_invoice'}','MF-${id.slice(0, 8)}','open',now(),${net},${((o.total ?? net) - net).toFixed(2)},${o.total ?? net},0,${o.total ?? net}); COMMIT;`);
      return { id, tx: x.posting.tx };
    };
    const statement = (id: string, q: Provider, d: string, total: number, lines = 'amount', due = `colombo_today() + 14`) =>
      `BEGIN; INSERT INTO platform_fee_statements(id,partner_id,billing_tenant_id,month,document_id,document_number,issue_date,due_date,subtotal,tax_total,total,created_by)
        VALUES ('${id}','${q.id}','${b.tenant}',${last},'${d}','MF',colombo_today(),${due},${total},0,${total},'job');
       INSERT INTO platform_fee_lines(statement_id,kind,charge_id,refund_id,listing_id,month,amount,description) SELECT '${id}',kind,charge_id,refund_id,listing_id,month,${lines},'x' FROM service_fees_due('${q.id}', ${last}); COMMIT;`;
    const lastMonth = (ch: string) => plant(h, `UPDATE service_charges SET paid_on = ${last} WHERE id = '${ch}'; UPDATE service_refunds SET refunded_on = ${last} WHERE charge_id = '${ch}';`);

    it('a statement has every fee and credit of the month, once, and adds up to its invoice', async () => {
      const q = await liveProvider(h);
      const l = await liveListing(h, q);
      const x = await paidOrder(h, c, q, l);
      const y = await paidOrder(h, c, q, l);
      await run(refundSql(y.charge, q, 5000));
      await lastMonth(x.charge);
      await lastMonth(y.charge);
      expect(await h.scalar('admin', `SELECT amount FROM service_statements_due() WHERE partner_id = '${q.id}'`)).toBe('1500.00');
      const id = randomUUID();
      const d = await doc(1500);
      await no(statement(id, q, d.id, 1500, 'amount / 2'), /fee line/);
      await no(statement(id, q, (await doc(1400)).id, 1400), /add up/);
      await no(statement(id, q, (await doc(1500, { type: 'sales_return' })).id, 1500), /posted sales invoice/);
      await run(statement(id, q, d.id, 1500));
      expect(await h.scalar('admin', `SELECT count(*) FROM service_statements_due() WHERE partner_id = '${q.id}'`)).toBe('0');
      await no(`UPDATE platform_fee_lines SET amount = 1 WHERE statement_id = '${id}'`);
      await no(`UPDATE platform_fee_statements SET total = 1 WHERE id = '${id}'`);
      const op = await operator(h);
      await no(`UPDATE service_charges SET fee = 0, fee_waived_by = '${op.auth}', fee_waive_reason = 'x' WHERE id = '${x.charge}'`, /before it is on a statement/);
      const z = await paidOrder(h, c, q, l);
      await no(`UPDATE service_charges SET fee = 1 WHERE id = '${z.charge}'`);
      await no(`UPDATE service_charges SET fee = 0, fee_waived_by = '${q.owner}', fee_waive_reason = 'x' WHERE id = '${z.charge}'`);
      await run(`UPDATE service_charges SET fee = 0, fee_waived_by = '${op.auth}', fee_waive_reason = 'Own company' WHERE id = '${z.charge}'`);
    });
    it('a flat category charges each live listing a month, and nothing on orders', async () => {
      await run(`UPDATE service_categories SET active = true, required_documents = '{}' WHERE code = 'legal'`);
      const q = await liveProvider(h);
      const l = await liveListing(h, q, { category: 'legal' });
      const id = await placeOrder(h, c, l);
      expect(await charge(await chargeOf(h, id))).toBe('10000.00:0.00:10000.00:0.00:due');
      await plant(h, `UPDATE service_listings SET first_live_at = first_live_at - interval '40 days' WHERE id = '${l.listing}';`);
      await run(`INSERT INTO service_categories(code,name,summary) VALUES ('t','T','T') ON CONFLICT DO NOTHING`);
      expect(await h.scalar('admin', `SELECT kind || ':' || amount FROM service_fees_due('${q.id}', date_trunc('month', colombo_today()::timestamp)::date)`)).toBe('listing:5000.00');
    });
    it('overdue pauses the listings, then the provider; paying puts them back', async () => {
      const q = await liveProvider(h);
      const l = await liveListing(h, q);
      const { charge: ch } = await paidOrder(h, c, q, l);
      await lastMonth(ch);
      const id = randomUUID();
      const d = await doc(1000);
      await run(statement(id, q, d.id, 1000, 'amount', 'colombo_today() - 31'));
      await sweep();
      const state = () => h.scalar('admin', `SELECT l.status || ':' || coalesce(l.paused_by, '-') || ':' || r.status FROM service_listings l JOIN partner_roles r ON r.partner_id = l.partner_id AND r.role = 'provider' WHERE l.id = '${l.listing}'`);
      expect(await state()).toBe('paused:fees:active');
      const pay = (tx: string, amount: number) => `INSERT INTO platform_fee_payments(statement_id,method,amount,received_on,transaction_id,created_by) VALUES ('${id}','bank_transfer',${amount},colombo_today(),'${tx}','x')`;
      await no(pay(randomUUID(), 1000), /names its receipt/);
      const r = postingSql(b, '2026-10-02', [['1100', 'debit', '1000'], ['1300', 'credit', '1000']]);
      await must(h, 'app', `BEGIN; ${r.sql} INSERT INTO settlement_allocations(tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id) VALUES ('${b.tenant}','${r.posting.tx}','${d.tx}',1000,'mf-${id}','${b.customer}','${b.customer}'); UPDATE business_documents SET paid_amount = 1000, balance_due = 0, status = 'paid' WHERE id = '${d.id}'; COMMIT;`);
      await no(pay(r.posting.tx, 999), /names its receipt/);
      await run(pay(r.posting.tx, 1000));
      expect(await h.scalar('admin', `SELECT status || ':' || paid FROM platform_fee_statements WHERE id = '${id}'`)).toBe('paid:1000.00');
      expect(await state()).toBe('live:-:active');
      await plant(h, `UPDATE platform_fee_statements SET status = 'open', due_date = colombo_today() - 61 WHERE id = '${id}';`);
      await sweep();
      expect(await state()).toMatch(/^paused:fees:suspended$/);
    });
    it('the invoice of a charge is the provider’s own, for the same amounts', async () => {
      const seller = await seedCleanCompany(h);
      const q = await liveProvider(h, seller);
      const { charge: ch } = await paidOrder(h, c, q, await liveListing(h, q, { price: '500' }));
      const link = (d: string) => `UPDATE service_charges SET invoice_document_id = '${d}' WHERE id = '${ch}'`;
      await no(link((await doc(500)).id), /provider's own company/);
      await no(link((await doc(400, { tenant: seller })).id), /same amounts/);
      const good = await doc(500, { tenant: seller });
      await run(link(good.id));
      await no(link((await doc(500, { tenant: seller })).id));
      await run(refundSql(ch, q, 200));
      const credit = (d: string) => `UPDATE service_refunds SET credit_document_id = '${d}' WHERE charge_id = '${ch}'`;
      await no(credit(good.id), /posted sales return/);
      await no(credit((await doc(200, { type: 'sales_return', tenant: seller, total: 200.03 })).id), /same amounts/);
      // The credit note works its VAT out from its own subtotal: a cent or two of rounding is no difference.
      const note = await doc(200, { type: 'sales_return', tenant: seller, total: 200.02 });
      await run(credit(note.id));
      const again = await doc(200, { type: 'sales_return', tenant: seller });
      await no(credit(again.id), /never changes/);
      // Once the document is void, the one issued instead takes its place. The same for the invoice.
      await plant(h, `UPDATE business_documents SET voided_at = now() WHERE id IN ('${note.id}','${good.id}');`);
      await run(credit(again.id));
      await run(link((await doc(500, { tenant: seller })).id));
    });
  });
});
