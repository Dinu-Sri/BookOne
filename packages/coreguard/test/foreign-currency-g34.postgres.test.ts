/** Guard G34 (migration 126): invoices and bills in another currency (docs/FOREIGN_CURRENCY_DESIGN.md section 6). */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postingSql, seedCleanCompany } from './clean-company';
import { FULL, invoiceSql, pay, paySql, recordSql, revalueSql, usdInvoice, type Fx } from './detectors/fx-plant';
import { as } from './detectors/settlement-plant';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const G34 = /COREGUARD G34/;

describe.skipIf(!runPostgres)('G34 foreign currency', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('fx126', ['sentinel_tables.sql']);
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });
  const fresh = async () => usdInvoice(h, await seedCleanCompany(h));
  const run = (d: Fx, sql: string) => h.exec('app', as(d, `BEGIN; ${sql} COMMIT;`));
  const open = (d: Fx, day: string) => h.scalar('admin', `SELECT coalesce(string_agg(fx_open || '/' || carrying, ','), '') FROM bookone_fx_open('${d.tenant}','${day}')`);

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(path.resolve(__dirname, '../../db/migrations/126_foreign_currency.sql'), 'utf8'))).toBeNull();
  });

  it('a document in another currency has its rate and total, an LKR one has none, and a posted one keeps them', async () => {
    const d = await fresh();
    const make = (fx: Parameters<typeof invoiceSql>[3], type?: string) => {
      const e = postingSql(d, '2026-05-20', [['1300', 'debit', '454500'], ['4000', 'credit', '454500']]);
      return run(d, `${e.sql} ${invoiceSql(d, randomUUID(), e.posting.tx, fx, type)}`);
    };
    expect(await make({ rate: 'NULL' })).toMatch(G34);
    expect(await make({ total: 'NULL' })).toMatch(G34);
    expect(await make({ currency: 'LKR' })).toMatch(G34);
    expect(await make({}, 'pos_sale')).toMatch(G34);
    expect(await make({ currency: 'LKR', rate: 'NULL', total: 'NULL' })).toBeNull();
    for (const change of ['fx_rate = 304', 'fx_total = 1400', "currency = 'EUR'"]) expect(await run(d, `UPDATE business_documents SET ${change} WHERE id = '${d.doc}';`)).toMatch(G34);
  });

  it('is cleared only with a foreign amount and a rate', async () => {
    const d = await fresh();
    expect(await run(d, paySql(d, FULL, false).sql)).toMatch(/paid in its own currency/);
    expect(await run(d, paySql(d, FULL).sql)).toBeNull();
    expect(await open(d, '2026-06-24')).toBe('1500.00/454500.00');
    expect(await open(d, '2026-06-25')).toBe('');
    expect(await open(d, '2026-05-19')).toBe('');
  });

  it('clears what was allocated, books the right difference, and ends in both currencies at once', async () => {
    const d = await fresh();
    expect(await run(d, paySql(d, { ...FULL, gain: '3000', booked: '-3000' }).sql)).toMatch(/difference/);
    expect(await run(d, paySql(d, { ...FULL, fx: '1501' }).sql)).toMatch(/is open on/);
    expect(await run(d, paySql(d, { ...FULL, fx: '1499' }).sql)).toMatch(/both currencies/);
    const part = paySql(d, { fx: '500', rate: '304', carrying: '151500', cash: '152000', gain: '500', left: '303000' }, false);
    expect(await run(d, `${part.sql} ${recordSql(d, { fx: '500', rate: '304', carrying: '151400', cash: '152000', gain: '600' }, part.posting.tx)}`)).toMatch(/was allocated/);
    await pay(h, d, { fx: '500', rate: '304', carrying: '151500', cash: '152000', gain: '500', left: '303000' });
    expect(await open(d, '2026-06-30')).toBe('1000.00/303000.00');
    expect(await run(d, paySql(d, { fx: '1001', rate: '304', carrying: '303000', cash: '304304', gain: '1304' }).sql)).toMatch(G34);
    await pay(h, d, { fx: '1000', rate: '300', carrying: '303000', cash: '300000', gain: '-3000' });
  });

  it('the exchange record never changes', async () => {
    const d = await fresh();
    await pay(h, d);
    expect(await run(d, `UPDATE fx_settlements SET difference = 0 WHERE document_id = '${d.doc}';`)).toMatch(G34);
    expect(await run(d, `DELETE FROM fx_settlements WHERE document_id = '${d.doc}';`)).toMatch(G34);
  });

  it('a revaluation is dated the month end, taken back on the next day, and never changes', async () => {
    const d = await fresh();
    expect(await run(d, revalueSql(d, randomUUID(), { back: '2026-06-02' }).sql)).toMatch(/next day/);
    expect(await run(d, revalueSql(d, randomUUID(), { day: '2026-05-30' }).sql)).toMatch(/last day/);
    const id = randomUUID();
    expect(await run(d, revalueSql(d, id).sql)).toBeNull();
    expect(await run(d, `UPDATE fx_revaluations SET rate = 306 WHERE id = '${id}';`)).toMatch(G34);
    expect(await run(d, `DELETE FROM fx_revaluation_lines WHERE revaluation_id = '${id}';`)).toMatch(G34);
  });

  it('values only documents of its own currency', async () => {
    const d = await fresh();
    const sql = revalueSql(d, randomUUID()).sql.replace("'2026-05','USD'", "'2026-05','EUR'");
    expect(await run(d, sql)).toMatch(/own currency/);
  });
});
