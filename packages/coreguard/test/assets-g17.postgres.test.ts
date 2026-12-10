/** Guard G17 (migration 078): the fixed asset register (docs/ASSETS_MODULE_DESIGN.md sections 9 and 10). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/078_fixed_assets.sql');
const T = 'e0000000-0000-0000-0000-000000000001';
const U = 'e0000000-0000-0000-0000-000000000003';
const COST = 'e0000000-0000-0000-0000-000000000004';
const ACC = 'e0000000-0000-0000-0000-000000000005';
const DEP = 'e0000000-0000-0000-0000-000000000006';
const LOSS = 'e0000000-0000-0000-0000-000000000007';
const BANK = 'e0000000-0000-0000-0000-000000000008';
const CAT = 'e0000000-0000-0000-0000-000000000009';
const TX = (n: number) => `e1000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

let n = 0;
async function tx(h: Harness): Promise<string> {
  n += 1;
  await corrupt(h, `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${TX(n)}','${T}','${U}',1000,'${BANK}','2026-04-02');`);
  return TX(n);
}

/** A new asset bought on its own purchase entry; returns its id. */
async function asset(h: Harness, values: Partial<Record<string, string>> = {}): Promise<string> {
  n += 1;
  const id = `e2000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const source = await tx(h);
  const row = {
    tag: `AST-${String(n).padStart(6, '0')}`, name: 'Banquet chairs', quantity: '200', acquired_on: '2026-04-02', start_month: '2026-05',
    cost: '720000.00', residual: '0', life_months: '48', method: 'straight_line', source: 'purchase', source_transaction_id: source, ...values,
  };
  const cols = Object.keys(row).filter((c) => row[c as keyof typeof row] !== 'NULL');
  await must(
    h,
    'admin',
    `INSERT INTO assets(id,tenant_id,category_id,${cols.join(',')}) VALUES ('${id}','${T}','${CAT}',${cols.map((c) => `'${row[c as keyof typeof row]}'`).join(',')})`,
  );
  return id;
}

async function depreciate(h: Harness, assetId: string, month: string, amount = '15000.00'): Promise<string | null> {
  const run = await tx(h);
  const runId = run.replace('e1', 'e3');
  await must(h, 'admin', `INSERT INTO asset_depreciation_runs(id,tenant_id,month,transaction_id,amount) VALUES ('${runId}','${T}','${month}','${run}',${amount})`);
  return h.exec('admin', `INSERT INTO asset_depreciation_lines(tenant_id,run_id,asset_id,month,amount) VALUES ('${T}','${runId}','${assetId}','${month}',${amount})`);
}

async function dispose(h: Harness, assetId: string, units: number, cost: string): Promise<string | null> {
  const entry = await tx(h);
  return h.exec(
    'admin',
    `INSERT INTO asset_disposals(tenant_id,asset_id,disposed_on,kind,units,cost_removed,accumulated_removed,proceeds,gain,transaction_id)
     VALUES ('${T}','${assetId}','2026-04-22','write_off',${units},${cost},0,0,-${cost},'${entry}')`,
  );
}

describe.skipIf(!runPostgres)('G17 the fixed asset register', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('assets078'); // runs 078 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Event Hire');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES
         ('${COST}','${T}','1500','Event furniture (cost)','asset','debit'),
         ('${ACC}','${T}','1510','Accumulated depreciation','asset','credit'),
         ('${DEP}','${T}','6950','Depreciation','expense','debit'),
         ('${LOSS}','${T}','5150','Write-off','expense','debit'),
         ('${BANK}','${T}','1100','Bank','asset','debit');
       INSERT INTO asset_categories(id,tenant_id,name,kind,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id,method,life_months)
         VALUES ('${CAT}','${T}','Event furniture','equipment','${COST}','${ACC}','${DEP}','${LOSS}','straight_line',48);`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('a category that depreciates names its accounts and its life or rate', async () => {
    expect(
      await h.exec('admin', `INSERT INTO asset_categories(tenant_id,name,kind,cost_account_id,disposal_account_id,method,life_months) VALUES ('${T}','No accounts','equipment','${COST}','${LOSS}','straight_line',48)`),
    ).toMatch(/asset_categories_method_ck/);
    expect(
      await h.exec(
        'admin',
        `INSERT INTO asset_categories(tenant_id,name,kind,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id,method) VALUES ('${T}','No life','equipment','${COST}','${ACC}','${DEP}','${LOSS}','straight_line')`,
      ),
    ).toMatch(/asset_categories_method_ck/);
    expect(
      await h.exec('admin', `INSERT INTO asset_categories(tenant_id,name,kind,cost_account_id,disposal_account_id,method) VALUES ('${T}','Land','land','${COST}','${LOSS}','none')`),
    ).toBeNull();
  });

  it('an asset has a cost, a residual below it, and a purchase or opening entry unless it was already in the books', async () => {
    await expect(asset(h, { cost: '0' })).rejects.toThrow(/assets_money_ck/);
    await expect(asset(h, { residual: '720000.00' })).rejects.toThrow(/assets_money_ck/);
    await expect(asset(h, { source_transaction_id: 'NULL' })).rejects.toThrow(/assets_source_ck/);
    expect(await asset(h, { source: 'in_books', source_transaction_id: 'NULL', opening_accumulated: '100000.00' })).toMatch(/^e2/);
    await expect(asset(h, { opening_accumulated: '100.00' })).rejects.toThrow(/assets_source_ck/);
  });

  it('depreciates an asset once a month, from its first month, while it is in use', async () => {
    const id = await asset(h);
    expect(await depreciate(h, id, '2026-04')).toMatch(/COREGUARD G17/);
    expect(await depreciate(h, id, '2026-05')).toBeNull();
    expect(await depreciate(h, id, '2026-05')).toMatch(/asset_depreciation_once/);
  });

  it('never changes or deletes depreciation, disposals or runs', async () => {
    const id = await asset(h);
    expect(await depreciate(h, id, '2026-05')).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_depreciation_lines SET amount = 1 WHERE asset_id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await h.exec('admin', `DELETE FROM asset_depreciation_lines WHERE asset_id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await h.exec('admin', `DELETE FROM asset_depreciation_runs WHERE tenant_id = '${T}'`)).toMatch(/COREGUARD G17/);
    expect(await dispose(h, id, 3, '10800.00')).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_disposals SET units = 2 WHERE asset_id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await h.exec('admin', `DELETE FROM asset_disposals WHERE asset_id = '${id}'`)).toMatch(/COREGUARD G17/);
  });

  it('keeps the money facts once the asset is depreciated or partly disposed, and is not deleted then', async () => {
    const fresh = await asset(h);
    expect(await h.exec('admin', `UPDATE assets SET cost = 700000, name = 'Chairs' WHERE id = '${fresh}'`)).toBeNull();
    const used = await asset(h);
    expect(await dispose(h, used, 3, '10800.00')).toBeNull();
    expect(await h.exec('admin', `UPDATE assets SET name = 'Gold chairs', note = 'Hall A' WHERE id = '${used}'`)).toBeNull();
    for (const set of ["cost = 1", 'quantity = 10', 'life_months = 60', "method = 'none'", "start_month = '2026-06'", 'residual = 5'])
      expect(await h.exec('admin', `UPDATE assets SET ${set} WHERE id = '${used}'`)).toMatch(/COREGUARD G17/);
    expect(await h.exec('admin', `DELETE FROM assets WHERE id = '${used}'`)).toMatch(/COREGUARD G17/);
    expect(await h.exec('admin', `DELETE FROM assets WHERE id = '${fresh}'`)).toBeNull();
  });

  it('an opening asset posted an entry and is never deleted; BookOne depreciates only after its opening depreciation', async () => {
    const id = await asset(h, { source: 'opening', opening_accumulated: '50000.00', depreciated_through: '2026-06' });
    expect(await h.exec('admin', `DELETE FROM assets WHERE id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await depreciate(h, id, '2026-06')).toMatch(/COREGUARD G17/);
    expect(await depreciate(h, id, '2026-07')).toBeNull();
    await expect(asset(h, { depreciated_through: '2026-06' })).rejects.toThrow(/assets_through_ck/);
  });

  it('disposes no more units than are left, and is disposed only when none are left; then it stays disposed', async () => {
    const id = await asset(h, { quantity: '2', cost: '7200.00' });
    expect(await dispose(h, id, 3, '7200.00')).toMatch(/COREGUARD G17/);
    expect(await dispose(h, id, 1, '3600.00')).toBeNull();
    expect(await h.exec('admin', `UPDATE assets SET status = 'disposed', disposed_on = '2026-04-22' WHERE id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await dispose(h, id, 1, '3600.00')).toBeNull();
    expect(await h.exec('admin', `UPDATE assets SET status = 'disposed', disposed_on = '2026-04-22' WHERE id = '${id}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE assets SET status = 'active', disposed_on = NULL WHERE id = '${id}'`)).toMatch(/COREGUARD G17/);
    expect(await depreciate(h, id, '2026-05')).toMatch(/COREGUARD G17/);
    expect(await dispose(h, id, 1, '1.00')).toMatch(/COREGUARD G17/);
  });
});
