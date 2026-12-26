/** Guard G21 (migration 125): income earned over time (docs/DEFERRED_REVENUE_DESIGN.md section 7). */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must, postingSql, seedCleanCompany } from './clean-company';
import { deferredInvoice, release, releaseRow, releaseSql, scheduleSql, type Deferred } from './detectors/deferred-plant';
import { as } from './detectors/settlement-plant';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G21 = /COREGUARD G21/;

describe.skipIf(!runPostgres)('G21 deferred revenue', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('deferred125', ['sentinel_tables.sql']);
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });
  const fresh = async () => deferredInvoice(h, await seedCleanCompany(h));
  const attempt = (d: Deferred, month: string, run: string, amount: string) => h.exec('app', as(d, `BEGIN; ${releaseSql(d, month, run, amount).sql} COMMIT;`));
  const undo = (d: Deferred, tx: string, date: string) => {
    const back = postingSql(d, date, [['4010', 'debit', '100'], ['2420', 'credit', '100']], { reverses: tx });
    return `BEGIN; ${back.sql} UPDATE transactions SET reversed_by_transaction_id = '${back.posting.tx}' WHERE id = '${tx}';
      UPDATE deferred_revenue_releases SET is_live = false, reversal_transaction_id = '${back.posting.tx}' WHERE transaction_id = '${tx}'; COMMIT;`;
  };

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(path.resolve(__dirname, '../../db/migrations/125_deferred_revenue.sql'), 'utf8'))).toBeNull();
  });

  it('a schedule needs a posted invoice line of its company, a liability and an income account, and never changes', async () => {
    const d = await fresh();
    const other = await fresh();
    expect(await h.exec('app', as(d, scheduleSql(d, '1200', { id: randomUUID() })))).toMatch(/deferred_revenue_schedules_line_uq/);
    expect(await h.exec('app', as(d, scheduleSql(d, '1200', { id: randomUUID(), line: other.line })))).toMatch(G21);
    expect(await h.exec('app', as(d, scheduleSql(d, '1200', { id: randomUUID(), party: d.supplier })))).toMatch(G21);
    expect(await h.exec('app', as(d, scheduleSql(d, '1200', { id: randomUUID(), deferral: d.accounts['4000']! })))).toMatch(G21);
    expect(await h.exec('app', as(d, `UPDATE deferred_revenue_schedules SET months = 6 WHERE id = '${d.schedule}'`))).toMatch(G21);
    expect(await h.exec('app', as(d, `UPDATE deferred_revenue_schedules SET amount = 1000 WHERE id = '${d.schedule}'`))).toMatch(G21);
    expect(await h.exec('app', as(d, `DELETE FROM deferred_revenue_schedules WHERE id = '${d.schedule}'`))).toMatch(G21);
  });

  it('months are released in order, once, in their own month or the month of the invoice', async () => {
    const d = await fresh();
    expect(await attempt(d, '2027-02', '2027-02', '100')).toMatch(/in order/);
    expect(await attempt(d, '2026-12', '2027-02', '100')).toMatch(/not in the schedule/);
    expect(await attempt(d, '2027-01', '2027-01', '100')).toMatch(/month of the invoice/);
    await release(h, d, '2027-01', '2027-02', '100');
    expect(await attempt(d, '2027-01', '2027-02', '100')).toMatch(G21);
    expect(await attempt(d, '2027-02', '2027-03', '100')).toMatch(G21);
    await release(h, d, '2027-02', '2027-02', '100');
  });

  it('never releases more than the line, and the last month releases all that is left', async () => {
    const d = await fresh();
    expect(await attempt(d, '2027-01', '2027-02', '1201')).toMatch(/left to earn/);
    for (let m = 1; m <= 11; m += 1) await release(h, d, `2027-${String(m).padStart(2, '0')}`, `2027-${String(Math.max(2, m)).padStart(2, '0')}`, '100');
    expect(await attempt(d, '2027-12', '2027-12', '99')).toMatch(/all that is left/);
    await release(h, d, '2027-12', '2027-12', '100');
  });

  it('needs its own live entry in the month of the release', async () => {
    const d = await fresh();
    expect(await h.exec('app', as(d, releaseRow(d, '2027-01', '2027-02', '100', randomUUID())))).toMatch(G21);
    const e = postingSql(d, '2027-03-31', [['2420', 'debit', '100'], ['4010', 'credit', '100']]);
    expect(await h.exec('app', as(d, `BEGIN; ${e.sql} ${releaseRow(d, '2027-01', '2027-02', '100', e.posting.tx)} COMMIT;`))).toMatch(G21);
  });

  it('the newest release is undone first, with its reversal, and can then be run again', async () => {
    const d = await fresh();
    const first = await release(h, d, '2027-01', '2027-02', '100');
    const second = await release(h, d, '2027-02', '2027-02', '100');
    expect(await h.exec('app', as(d, `UPDATE deferred_revenue_releases SET is_live = false WHERE transaction_id = '${second.tx}'`))).toMatch(/entry that reversed/);
    expect(await h.exec('app', as(d, `UPDATE deferred_revenue_releases SET amount = 90 WHERE transaction_id = '${second.tx}'`))).toMatch(G21);
    expect(await h.exec('app', as(d, `DELETE FROM deferred_revenue_releases WHERE transaction_id = '${second.tx}'`))).toMatch(G21);
    expect(await h.exec('app', as(d, undo(d, first.tx, '2027-02-28')))).toMatch(/newest/);
    expect(await h.exec('app', as(d, undo(d, second.tx, '2027-02-28')))).toBeNull();
    await release(h, d, '2027-02', '2027-02', '100');
  });

  it('only a credit note of the same invoice takes unearned revenue back', async () => {
    const d = await fresh();
    await release(h, d, '2027-01', '2027-02', '100');
    const credit = (source: string, amount: string) => {
      const doc = randomUUID();
      const e = postingSql(d, '2027-03-10', [['2420', 'debit', amount], ['1300', 'credit', amount]]);
      return `BEGIN; ${e.sql}
        INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,issue_date,status,posted_at,subtotal,total,balance_due,source_document_id)
          VALUES ('${doc}','${d.tenant}','${d.customer}','${e.posting.tx}','sales_return','CN-${doc.slice(0, 4)}','2027-03-10','open',now(),${amount},${amount},${amount},${source});
        INSERT INTO business_document_lines(tenant_id,document_id,line_total) VALUES ('${d.tenant}','${doc}',${amount});
        INSERT INTO deferred_revenue_releases(tenant_id,schedule_id,kind,month,run_month,amount,transaction_id,credit_document_id) VALUES ('${d.tenant}','${d.schedule}','credit','2027-03','2027-03',${amount},'${e.posting.tx}','${doc}'); COMMIT;`;
    };
    expect(await h.exec('app', as(d, credit('NULL', '500')))).toMatch(/credit note of the same invoice/);
    expect(await h.exec('app', as(d, credit(`'${d.doc}'`, '1101')))).toMatch(/left to earn/);
    expect(await h.exec('app', as(d, credit(`'${d.doc}'`, '1100')))).toBeNull();
    expect(await attempt(d, '2027-02', '2027-02', '10')).toMatch(/left to earn/);
  });

  it('a schedule ends only with the undo of its invoice, and only before the first release', async () => {
    const back = (d: Deferred) => {
      const e = postingSql(d, '2027-02-06', [['2420', 'debit', '1200'], ['1300', 'credit', '1200']], { reverses: d.billed.tx });
      return `BEGIN; ${e.sql} UPDATE transactions SET reversed_by_transaction_id = '${e.posting.tx}' WHERE id = '${d.billed.tx}';
        UPDATE deferred_revenue_schedules SET reversal_transaction_id = '${e.posting.tx}' WHERE id = '${d.schedule}'; COMMIT;`;
    };
    const d = await fresh();
    expect(await h.exec('app', as(d, `UPDATE deferred_revenue_schedules SET reversal_transaction_id = '${d.billed.tx}' WHERE id = '${d.schedule}'`))).toMatch(G21);
    const earned = await fresh();
    await release(h, earned, '2027-01', '2027-02', '100');
    expect(await h.exec('app', as(earned, back(earned)))).toMatch(/released revenue/);
    expect(await h.exec('app', as(d, back(d)))).toBeNull();
    expect(await attempt(d, '2027-01', '2027-02', '100')).toMatch(/live schedule/);
  });
});
