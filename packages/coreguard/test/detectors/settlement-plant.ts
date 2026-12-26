/** Plants a payout channel, a paid sale and its payout in a clean company (migration 123; CG-A18, CG-A19, CG-T02 revision 3, guard G23). */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company, type Posting } from '../clean-company';
import type { Harness } from '../pg-harness';

/** The app's connection sees only the rows of the company it works in. */
export const as = (c: { tenant: string }, sql: string) => `SELECT set_config('app.current_tenant_id','${c.tenant}',false); ${sql}`;

export type Shop = Company & { channel: string };

export async function payoutChannel(h: Harness, c: Company, kind: 'gateway' | 'courier' = 'gateway'): Promise<Shop> {
  const [clearing, fee, vat, channel] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await must(
    h,
    'admin',
    `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES
       ('${clearing}','${c.tenant}','1210','Gateway clearing','asset','debit',NULL),('${fee}','${c.tenant}','6600','Gateway fees','expense','debit',NULL),
       ('${vat}','${c.tenant}','2300','Input VAT','liability','credit','vat_input');
     INSERT INTO settlement_channels(id,tenant_id,kind,name,clearing_account_id,fee_account_id,overdue_days,starts_on)
       VALUES ('${channel}','${c.tenant}','${kind}','PayHere','${clearing}','${fee}',7,'2026-02-01');`,
  );
  return { ...c, accounts: { ...c.accounts, 1210: clearing, 6600: fee, 2300: vat }, channel };
}

/** A sale the gateway was paid for: Dr 1210, Cr 4000. */
export async function paidSale(h: Harness, c: Shop, amount: string, date = '2026-03-04'): Promise<Posting> {
  const p = postingSql(c, date, [['1210', 'debit', amount], ['4000', 'credit', amount]]);
  await must(h, 'app', `BEGIN; ${p.sql} COMMIT;`);
  return p.posting;
}

export type Payout = { id: string; entry: Posting };

/** A payout written as a draft with one line. */
export function draftSql(c: Shop, id: string, p: { source: string; charge: string; fee: string; vat?: string; net: string; reference?: string }): string {
  return `INSERT INTO settlement_batches(id,tenant_id,channel_id,reference,settled_on,bank_account_id,charges_amount,fee_net,fee_vat,fee_invoice_number,net_amount)
      VALUES ('${id}','${c.tenant}','${c.channel}','${p.reference ?? id.slice(0, 8)}','2026-03-10','${c.accounts['1100']}',${p.charge},${p.fee},${p.vat ?? '0'},${p.vat ? `'FEE-1'` : 'NULL'},${p.net});
    INSERT INTO settlement_batch_lines(tenant_id,batch_id,kind,source_transaction_id,reference,amount) VALUES ('${c.tenant}','${id}','charge','${p.source}','WEB-1',${p.charge});`;
}

export const postSql = (id: string, tx: string) => `UPDATE settlement_batches SET status = 'posted', transaction_id = '${tx}', posted_at = now() WHERE id = '${id}';`;

/** A posted payout: the bank gets `net`, the fee and its VAT are booked, the clearing account is emptied. `booked` plants a wrong entry. */
export async function payout(h: Harness, c: Shop, p: { source: string; charge: string; fee: string; vat?: string; net: string }, booked: { fee?: string; vat?: string } = {}): Promise<Payout> {
  const id = randomUUID();
  const fee = booked.fee ?? p.fee;
  const vat = booked.vat ?? p.vat;
  const clearing = (Number(p.net) + Number(fee) + Number(vat ?? 0)).toFixed(2);
  const e = postingSql(c, '2026-03-10', [['1100', 'debit', p.net], ['6600', 'debit', fee], ...(vat ? ([['2300', 'debit', vat]] as [string, 'debit', string][]) : []), ['1210', 'credit', clearing]]);
  await must(h, 'app', as(c, `BEGIN; ${e.sql} ${draftSql(c, id, p)} ${postSql(id, e.posting.tx)} COMMIT;`));
  return { id, entry: e.posting };
}
