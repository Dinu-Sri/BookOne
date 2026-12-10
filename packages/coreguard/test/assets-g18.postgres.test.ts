/** Guard G18 (migration 079): where an asset is and who has it, its history, codes and signed acceptances (docs/ASSETS_MODULE_DESIGN.md sections 3, 8, 9, 12). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/079_asset_tracking.sql');
const T = 'f0000000-0000-0000-0000-000000000001';
const OTHER = 'f0000000-0000-0000-0000-000000000002';
const U = 'f0000000-0000-0000-0000-000000000003';
const COST = 'f0000000-0000-0000-0000-000000000004';
const ACC = 'f0000000-0000-0000-0000-000000000005';
const DEP = 'f0000000-0000-0000-0000-000000000006';
const LOSS = 'f0000000-0000-0000-0000-000000000007';
const BANK = 'f0000000-0000-0000-0000-000000000008';
const CAT = 'f0000000-0000-0000-0000-000000000009';
const BRAND_A = 'f0000000-0000-0000-0000-00000000000a';
const BRAND_B = 'f0000000-0000-0000-0000-00000000000b';
const BRAND_X = 'f0000000-0000-0000-0000-00000000000c'; // another company's
const LOC_A = 'f0000000-0000-0000-0000-00000000000d'; // brand A
const LOC_B = 'f0000000-0000-0000-0000-00000000000e'; // brand B
const LOC_FREE = 'f0000000-0000-0000-0000-00000000000f'; // no brand
const AREA_A = 'f0000000-0000-0000-0000-000000000010';
const STAFF = 'f0000000-0000-0000-0000-000000000011';
const DEPT = 'f0000000-0000-0000-0000-000000000012';
const STAFF_X = 'f0000000-0000-0000-0000-000000000013'; // another company's

let n = 0;
const id = (prefix: string) => `${prefix}${String((n += 1)).padStart(12, '0')}`;

async function asset(h: Harness, values: Record<string, string> = {}): Promise<string> {
  const assetId = id('f2000000-0000-0000-0000-');
  const row = {
    tag: `AST-${String(n).padStart(6, '0')}`, name: 'Generator', quantity: '1', acquired_on: '2026-04-02', start_month: '2026-05',
    cost: '120000.00', residual: '0', life_months: '12', method: 'straight_line', source: 'in_books', ...values,
  };
  const cols = Object.keys(row);
  await must(h, 'admin', `INSERT INTO assets(id,tenant_id,category_id,${cols.join(',')}) VALUES ('${assetId}','${T}','${CAT}',${cols.map((c) => (row[c as keyof typeof row] === 'NULL' ? 'NULL' : `'${row[c as keyof typeof row]}'`)).join(',')})`);
  return assetId;
}

async function entry(h: Harness): Promise<string> {
  const tx = id('f1000000-0000-0000-0000-');
  await corrupt(h, `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${tx}','${T}','${U}',1000,'${BANK}','2026-04-02');`);
  return tx;
}

const event = (assetId: string, cols: Record<string, string | null>) => {
  const all = { kind: 'moved', happened_on: '2026-05-10', ...cols };
  const keys = Object.keys(all);
  return `INSERT INTO asset_events(tenant_id,asset_id,${keys.join(',')}) VALUES ('${T}','${assetId}',${keys.map((k) => (all[k as keyof typeof all] == null ? 'NULL' : `'${all[k as keyof typeof all]}'`)).join(',')})`;
};

describe.skipIf(!runPostgres)('G18 where an asset is and who has it', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('assets079'); // runs 078 and 079 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Transport'),('${OTHER}','Someone else');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES
         ('${COST}','${T}','1520','Machinery (cost)','asset','debit'),('${ACC}','${T}','1521','Accumulated depreciation','asset','credit'),
         ('${DEP}','${T}','6950','Depreciation','expense','debit'),('${LOSS}','${T}','5150','Disposals','expense','debit'),('${BANK}','${T}','1100','Bank','asset','debit');
       INSERT INTO asset_categories(id,tenant_id,name,kind,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id,method,life_months)
         VALUES ('${CAT}','${T}','Machines','equipment','${COST}','${ACC}','${DEP}','${LOSS}','straight_line',12);
       INSERT INTO brands(id,tenant_id,name) VALUES ('${BRAND_A}','${T}','Transport'),('${BRAND_B}','${T}','Office services'),('${BRAND_X}','${OTHER}','Theirs');
       INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${LOC_A}','${T}','Depot','${BRAND_A}'),('${LOC_B}','${T}','Office','${BRAND_B}'),('${LOC_FREE}','${T}','Store',NULL);
       INSERT INTO asset_areas(id,tenant_id,location_id,name) VALUES ('${AREA_A}','${T}','${LOC_A}','Bay 1');
       INSERT INTO parties(id,tenant_id,name) VALUES ('${STAFF}','${T}','Nimal Perera'),('${STAFF_X}','${OTHER}','Not ours');
       INSERT INTO asset_departments(id,tenant_id,name) VALUES ('${DEPT}','${T}','Workshop');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('every asset gets a random code for its QR label, and keeps its old codes', async () => {
    const a = await asset(h);
    expect(await h.scalar('admin', `SELECT count(*) FROM asset_codes WHERE asset_id = '${a}' AND retired_at IS NULL`)).toBe('1');
    expect(await h.scalar('admin', `SELECT code FROM asset_codes WHERE asset_id = '${a}'`)).toMatch(/^[0-9a-f]{16}$/);
    expect(await h.exec('admin', `UPDATE asset_codes SET code = 'aaaaaaaaaaaaaaaa' WHERE asset_id = '${a}'`)).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', `DELETE FROM asset_codes WHERE asset_id = '${a}'`)).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', `INSERT INTO asset_codes(tenant_id,asset_id,code) VALUES ('${T}','${a}','bbbbbbbbbbbbbbbb')`)).toMatch(/asset_codes_live_uq/);
    expect(await h.exec('admin', `UPDATE asset_codes SET retired_at = now() WHERE asset_id = '${a}'; INSERT INTO asset_codes(tenant_id,asset_id,code) VALUES ('${T}','${a}','bbbbbbbbbbbbbbbb')`)).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_codes SET retired_at = NULL WHERE code <> 'bbbbbbbbbbbbbbbb' AND asset_id = '${a}'`)).toMatch(/COREGUARD G18|asset_codes_live_uq/);
  });

  it("an asset's brand, location, area and custodian are this company's; the area is in its location", async () => {
    await expect(asset(h, { brand_id: BRAND_X })).rejects.toThrow(/COREGUARD G18/);
    await expect(asset(h, { custodian_party_id: STAFF_X })).rejects.toThrow(/COREGUARD G18/);
    await expect(asset(h, { location_id: LOC_B, brand_id: BRAND_B, area_id: AREA_A })).rejects.toThrow(/COREGUARD G18/);
    await expect(asset(h, { custodian_party_id: STAFF, custodian_department_id: DEPT })).rejects.toThrow(/assets_custodian_ck/);
    expect(await asset(h, { location_id: LOC_A, brand_id: BRAND_A, area_id: AREA_A, custodian_party_id: STAFF })).toMatch(/^f2/);
    expect(await asset(h, { custodian_department_id: DEPT })).toMatch(/^f2/);
  });

  it("a location's brand is the asset's brand; a location without a brand takes any", async () => {
    await expect(asset(h, { location_id: LOC_A, brand_id: BRAND_B })).rejects.toThrow(/COREGUARD G18/);
    await expect(asset(h, { location_id: LOC_A })).rejects.toThrow(/COREGUARD G18/);
    expect(await asset(h, { location_id: LOC_FREE, brand_id: BRAND_B })).toMatch(/^f2/);
    const a = await asset(h, { location_id: LOC_A, brand_id: BRAND_A });
    expect(await h.exec('admin', `UPDATE assets SET location_id = '${LOC_B}' WHERE id = '${a}'`)).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', `UPDATE assets SET location_id = '${LOC_B}', brand_id = '${BRAND_B}' WHERE id = '${a}'`)).toBeNull();
  });

  it('the history is kept: events are never changed or deleted', async () => {
    const a = await asset(h);
    expect(await h.exec('admin', event(a, { kind: 'assigned', to_party_id: STAFF }))).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_events SET note = 'x' WHERE asset_id = '${a}'`)).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', `DELETE FROM asset_events WHERE asset_id = '${a}'`)).toMatch(/COREGUARD G18/);
  });

  it("an event names only this company's places and people", async () => {
    const a = await asset(h);
    expect(await h.exec('admin', event(a, { kind: 'assigned', to_party_id: STAFF_X }))).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', event(a, { from_brand_id: BRAND_X, to_brand_id: BRAND_A, transaction_id: await entry(h), cost_moved: '1', accumulated_moved: '0' }))).toMatch(/COREGUARD G18/);
  });

  it('a move between brands carries its transfer entry and amounts; a move inside a brand posts nothing', async () => {
    const a = await asset(h);
    expect(await h.exec('admin', event(a, { from_brand_id: BRAND_A, to_brand_id: BRAND_B }))).toMatch(/asset_events_transfer_ck/);
    expect(await h.exec('admin', event(a, { from_brand_id: null, to_brand_id: BRAND_B }))).toMatch(/asset_events_transfer_ck/);
    expect(await h.exec('admin', event(a, { from_brand_id: BRAND_A, to_brand_id: BRAND_A, transaction_id: await entry(h), cost_moved: '1', accumulated_moved: '0' }))).toMatch(
      /asset_events_transfer_ck/,
    );
    expect(await h.exec('admin', event(a, { from_brand_id: BRAND_A, to_brand_id: BRAND_A, from_location_id: LOC_A, to_location_id: LOC_A }))).toBeNull();
    expect(await h.exec('admin', event(a, { from_brand_id: BRAND_A, to_brand_id: BRAND_B, transaction_id: await entry(h), cost_moved: '120000', accumulated_moved: '0' }))).toBeNull();
  });

  it('an asset removed by mistake takes its history with it, unless a brand transfer was posted for it', async () => {
    const plain = await asset(h);
    expect(await h.exec('admin', event(plain, { kind: 'assigned', to_party_id: STAFF }))).toBeNull();
    expect(await h.exec('admin', `DELETE FROM assets WHERE id = '${plain}'`)).toBeNull();
    const moved = await asset(h);
    expect(await h.exec('admin', event(moved, { from_brand_id: null, to_brand_id: BRAND_B, transaction_id: await entry(h), cost_moved: '120000', accumulated_moved: '0' }))).toBeNull();
    expect(await h.exec('admin', `DELETE FROM assets WHERE id = '${moved}'`)).toMatch(/COREGUARD G18/);
  });

  it('a signed acceptance stays as it was signed', async () => {
    const acc = id('f4000000-0000-0000-0000-');
    expect(
      await h.exec(
        'admin',
        `INSERT INTO asset_acceptances(id,tenant_id,token,party_id,expires_at) VALUES ('${acc}','${T}','${'c'.repeat(40)}','${STAFF}',now() + interval '7 days')`,
      ),
    ).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_acceptances SET accepted_at = now(), signer_name = 'Nimal Perera', signature_key = 'tenants/${T}/assets/signatures/x.png' WHERE id = '${acc}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_acceptances SET signer_name = 'Someone' WHERE id = '${acc}'`)).toMatch(/COREGUARD G18/);
    expect(await h.exec('admin', `DELETE FROM asset_acceptances WHERE id = '${acc}'`)).toMatch(/COREGUARD G18/);
    expect(
      await h.exec('admin', `INSERT INTO asset_acceptances(tenant_id,token,party_id,expires_at) VALUES ('${T}','${'d'.repeat(40)}','${STAFF_X}',now() + interval '7 days')`),
    ).toMatch(/COREGUARD G18/);
  });
});
