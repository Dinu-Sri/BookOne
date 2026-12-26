import { randomUUID } from 'node:crypto';
import { must, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';
import { brands, siteOrder } from './commerce-plant';

/** CG-C04: card payments of BookOne websites agree with the books (migration 124). The planted order's total is 2,710.00. */
type Pay = { outcome?: string; amount?: string; sandbox?: boolean; age?: string; kind?: string; resolved?: boolean };

async function plant(h: Harness, c: Company, p: { method?: string; pay?: Pay; posted?: boolean; status?: string } = {}) {
  const b = await brands(h, c);
  const { order } = await siteOrder(h, b);
  const site = randomUUID();
  const y = p.pay;
  await must(
    h,
    'admin',
    `INSERT INTO storefront_sites(id,tenant_id,brand_id,connection_id,site_name,display_name)
       SELECT '${site}','${c.tenant}','${b.brandA}',connection_id,'shop-${site.slice(0, 8)}','Shop A' FROM commerce_orders WHERE id = '${order}';
     UPDATE commerce_orders SET snapshot_json = '{"payment":{"method":"${p.method ?? 'payhere'}"}}'::jsonb${p.posted === false ? `, document_id = NULL, status = '${p.status ?? 'needs_review'}'` : ''} WHERE id = '${order}';
     ${
       y
         ? `INSERT INTO storefront_payments(tenant_id,site_id,order_id,kind,payment_ref,amount,currency,sandbox,outcome,received_at,resolved_at)
              VALUES ('${c.tenant}','${site}','${order}','${y.kind ?? 'payment'}','PH-1',${y.amount ?? '2710.00'},'LKR',${y.sandbox ?? false},${y.outcome ? `'${y.outcome}'` : 'NULL'},now() - interval '${y.age ?? '2 days'}',${y.resolved ? 'now()' : 'NULL'});`
         : ''
     }`,
  );
}
const at = (problem: string, payment = 'PH-1', difference = '271000') => ({ subject: { order: 'SHOP-261214-0001', payment, problem }, difference });

detector('CG-C04', [
  { name: 'accepts a card order paid and posted', plant: (h, c) => plant(h, c, { pay: { outcome: 'booked' } }), expect: () => [] },
  { name: 'leaves cash on delivery alone', plant: (h, c) => plant(h, c, { method: 'cod' }), expect: () => [] },
  { name: 'finds a posted card order nobody paid', plant: (h, c) => plant(h, c), expect: () => [at('no_payment', '')] },
  { name: 'finds a posted card order paid only in test mode', plant: (h, c) => plant(h, c, { pay: { outcome: 'test', sandbox: true } }), expect: () => [at('no_payment', '')] },
  { name: 'finds money for an order that did not post', plant: (h, c) => plant(h, c, { posted: false, pay: { outcome: 'held', age: '2 hours' } }), expect: () => [at('not_posted')] },
  { name: 'finds a payment that was recorded but never handled', plant: (h, c) => plant(h, c, { posted: false, pay: { age: '2 hours' } }), expect: () => [at('not_posted')] },
  { name: 'gives an order an hour to post', plant: (h, c) => plant(h, c, { posted: false, pay: { outcome: 'held', age: '5 minutes' } }), expect: () => [] },
  { name: 'finds money of an order cancelled afterwards', plant: (h, c) => plant(h, c, { posted: false, status: 'cancelled', pay: { outcome: 'held' } }), expect: () => [at('give_back')] },
  { name: 'finds a wrong amount left a day', plant: (h, c) => plant(h, c, { posted: false, pay: { outcome: 'wrong_amount', amount: '100.00' } }), expect: () => [at('give_back', 'PH-1', '10000')] },
  { name: 'leaves money marked as given back', plant: (h, c) => plant(h, c, { posted: false, pay: { outcome: 'wrong_amount', amount: '100.00', resolved: true } }), expect: () => [] },
  { name: 'leaves test payments out', plant: (h, c) => plant(h, c, { posted: false, pay: { outcome: 'test', sandbox: true } }), expect: () => [] },
]);
