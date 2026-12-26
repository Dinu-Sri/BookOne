/** Plants a USD invoice, its payment and a month-end revaluation in a clean company (migration 126; guard G34, CG-A20 to CG-A22). */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company, type Posting } from '../clean-company';
import type { Harness } from '../pg-harness';
import { as } from './settlement-plant';

export type Fx = Company & { doc: string; billed: Posting };

/** USD 1,500.00 at 303.00 on 20 May 2026. */
export async function usdInvoice(h: Harness, base: Company, revalue = 'monthly'): Promise<Fx> {
  const [gain, ar, ap, doc] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await must(
    h,
    'admin',
    `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${gain}','${base.tenant}','4600','Exchange gains and losses','revenue','credit'),
       ('${ar}','${base.tenant}','1305','Receivables - exchange revaluation','asset','debit'),('${ap}','${base.tenant}','2105','Payables - exchange revaluation','liability','credit');
     INSERT INTO fx_settings(tenant_id,is_on,revalue,gain_account_id,receivable_account_id,payable_account_id) VALUES ('${base.tenant}',true,'${revalue}','${gain}','${ar}','${ap}');`,
  );
  const c = { ...base, accounts: { ...base.accounts, 4600: gain, 1305: ar, 2105: ap } };
  const e = postingSql(c, '2026-05-20', [['1300', 'debit', '454500'], ['4000', 'credit', '454500']]);
  await must(h, 'app', as(c, `BEGIN; ${e.sql} ${invoiceSql(c, doc, e.posting.tx)} COMMIT;`));
  return { ...c, doc, billed: e.posting };
}

export const invoiceSql = (c: Company, id: string, tx: string, fx: { currency?: string; rate?: string; total?: string } = {}, type = 'sales_invoice') =>
  `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,issue_date,status,posted_at,subtotal,total,balance_due,currency,fx_rate,fx_total)
     VALUES ('${id}','${c.tenant}','${c.customer}','${tx}','${type}','INV-U','2026-05-20','open',now(),454500,454500,454500,'${fx.currency ?? 'USD'}',${fx.rate ?? '303'},${fx.total ?? '1500'});
   INSERT INTO business_document_lines(tenant_id,document_id,line_total) VALUES ('${c.tenant}','${id}',454500);`;

type Pay = { fx: string; rate: string; carrying: string; cash: string; gain: string; booked?: string; left?: string; date?: string };

/** A payment at its own rate: Dr bank and Dr/Cr 4600, Cr 1300; its allocation, its exchange record and the balance left. */
export function paySql(d: Fx, p: Pay, record = true): { sql: string; posting: Posting } {
  const gain = Number(p.booked ?? p.gain);
  const cash = (Number(p.carrying) + gain).toFixed(2);
  const e = postingSql(d, p.date ?? '2026-06-25', [
    ['1100', 'debit', cash],
    ['1300', 'credit', p.carrying],
    ...(gain ? ([['4600', gain > 0 ? 'credit' : 'debit', Math.abs(gain).toFixed(2)]] as [string, string, string][]) : []),
  ]);
  const key = randomUUID();
  return {
    posting: e.posting,
    sql: `${e.sql}
      INSERT INTO settlement_allocations(tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
        VALUES ('${d.tenant}','${e.posting.tx}','${d.billed.tx}',${p.carrying},'${key}','${d.customer}','${d.customer}');
      UPDATE business_documents SET paid_amount = total - ${p.left ?? '0'}, balance_due = ${p.left ?? '0'} WHERE id = '${d.doc}';
      ${record ? recordSql(d, p, e.posting.tx) : ''}`,
  };
}

export const recordSql = (d: Fx, p: Pay, tx: string) =>
  `INSERT INTO fx_settlements(tenant_id,document_id,payment_transaction_id,fx_amount,rate,carrying_amount,cash_amount,difference)
     VALUES ('${d.tenant}','${d.doc}','${tx}',${p.fx},${p.rate},${p.carrying},${p.cash},${p.gain});`;

export const FULL: Pay = { fx: '1500', rate: '301', carrying: '454500', cash: '451500', gain: '-3000' };

export async function pay(h: Harness, d: Fx, p: Pay = FULL): Promise<Posting> {
  const r = paySql(d, p);
  await must(h, 'app', as(d, `BEGIN; ${r.sql} COMMIT;`));
  return r.posting;
}

/** May at 305.00: 3,000.00 gain on the last day, taken back on 1 June. */
export function revalueSql(d: Fx, run: string, opts: { booked?: string; back?: string; day?: string } = {}): { sql: string; posting: Posting; back: Posting } {
  const amount = opts.booked ?? '3000';
  const e = postingSql(d, opts.day ?? '2026-05-31', [['1305', 'debit', amount], ['4600', 'credit', amount]]);
  const back = postingSql(d, opts.back ?? '2026-06-01', [['4600', 'debit', amount], ['1305', 'credit', amount]], { reverses: e.posting.tx });
  return {
    posting: e.posting,
    back: back.posting,
    sql: `${e.sql} ${back.sql} UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${e.posting.tx}';
      INSERT INTO fx_revaluations(id,tenant_id,month,currency,rate,transaction_id,reversal_transaction_id) VALUES ('${run}','${d.tenant}','2026-05','USD',305,'${e.posting.tx}','${back.posting.tx}');
      INSERT INTO fx_revaluation_lines(tenant_id,revaluation_id,document_id,side,fx_open,carrying,value,difference,posted) VALUES ('${d.tenant}','${run}','${d.doc}','receivable',1500,454500,457500,3000,3000);`,
  };
}

export async function revalue(h: Harness, d: Fx, opts: Parameters<typeof revalueSql>[2] = {}): Promise<{ run: string; tx: string }> {
  const run = randomUUID();
  const r = revalueSql(d, run, opts);
  await must(h, 'app', as(d, `BEGIN; ${r.sql} COMMIT;`));
  return { run, tx: r.posting.tx };
}
