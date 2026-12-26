/** Plants an invoice earned over time and its releases in a clean company (migration 125; guard G21, CG-A14, CG-A15). */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company, type Posting } from '../clean-company';
import type { Harness } from '../pg-harness';
import { as } from './settlement-plant';

export type Deferred = Company & { doc: string; line: string; schedule: string; billed: Posting };

/** 1,200.00 for January to December 2027, by an invoice of 5 February 2027. */
export async function deferredInvoice(h: Harness, base: Company, opts: { booked?: string; amount?: string } = {}): Promise<Deferred> {
  const [liability, income, doc, line, schedule] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await must(h, 'admin', `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${liability}','${base.tenant}','2420','Deferred revenue','liability','credit'),('${income}','${base.tenant}','4010','Subscriptions','revenue','credit');`);
  const c = { ...base, accounts: { ...base.accounts, 2420: liability, 4010: income } };
  const booked = opts.booked ?? '1200';
  const e = postingSql(c, '2027-02-05', [['1300', 'debit', booked], ['2420', 'credit', booked]]);
  const d = { ...c, doc, line, schedule, billed: e.posting };
  await must(
    h,
    'app',
    as(c, `BEGIN; ${e.sql}
      INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,issue_date,status,posted_at,subtotal,total,balance_due)
        VALUES ('${doc}','${c.tenant}','${c.customer}','${e.posting.tx}','sales_invoice','INV-D','2027-02-05','open',now(),${booked},${booked},${booked});
      INSERT INTO business_document_lines(id,tenant_id,document_id,line_total) VALUES ('${line}','${c.tenant}','${doc}',${booked});
      ${scheduleSql(d, opts.amount ?? '1200')} COMMIT;`),
  );
  return d;
}

export const scheduleSql = (d: Omit<Deferred, 'billed'>, amount = '1200', over: Partial<Record<'id' | 'party' | 'deferral' | 'line', string>> = {}) =>
  `INSERT INTO deferred_revenue_schedules(id,tenant_id,document_id,document_line_id,party_id,income_account_id,deferral_account_id,first_month,months,amount)
     VALUES ('${over.id ?? d.schedule}','${d.tenant}','${d.doc}','${over.line ?? d.line}','${over.party ?? d.customer}','${d.accounts['4010']}','${over.deferral ?? d.accounts['2420']}','2027-01',12,${amount});`;

export const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

/** The entry of a release and its rows, as the app writes them. */
export function releaseSql(d: Deferred, month: string, run: string, amount: string, booked = amount): { sql: string; posting: Posting } {
  const e = postingSql(d, monthEnd(run), [['2420', 'debit', booked], ['4010', 'credit', booked]]);
  return { sql: `${e.sql} ${releaseRow(d, month, run, amount, e.posting.tx)}`, posting: e.posting };
}

export const releaseRow = (d: Deferred, month: string, run: string, amount: string, tx: string) =>
  `INSERT INTO deferred_revenue_releases(tenant_id,schedule_id,month,run_month,amount,transaction_id) VALUES ('${d.tenant}','${d.schedule}','${month}','${run}',${amount},'${tx}');`;

export async function release(h: Harness, d: Deferred, month: string, run: string, amount: string, booked?: string): Promise<Posting> {
  const r = releaseSql(d, month, run, amount, booked);
  await must(h, 'app', as(d, `BEGIN; ${r.sql} COMMIT;`));
  return r.posting;
}
