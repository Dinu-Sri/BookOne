/** Guard G19 (migration 082): asset verification rounds (docs/ASSETS_MODULE_DESIGN.md section 13). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/082_asset_verification.sql');
const T = 'f9000000-0000-0000-0000-000000000001';
const OTHER = 'f9000000-0000-0000-0000-000000000002';
const U = 'f9000000-0000-0000-0000-000000000003';
const COST = 'f9000000-0000-0000-0000-000000000004';
const ACC = 'f9000000-0000-0000-0000-000000000005';
const DEP = 'f9000000-0000-0000-0000-000000000006';
const LOSS = 'f9000000-0000-0000-0000-000000000007';
const BANK = 'f9000000-0000-0000-0000-000000000008';
const CAT = 'f9000000-0000-0000-0000-000000000009';
const BRAND = 'f9000000-0000-0000-0000-00000000000a';
const LOC = 'f9000000-0000-0000-0000-00000000000b';
const LOC2 = 'f9000000-0000-0000-0000-00000000000c';
const LOC_X = 'f9000000-0000-0000-0000-00000000000d'; // another company's

let n = 0;
const id = (prefix: string) => `${prefix}${String((n += 1)).padStart(12, '0')}`;

async function asset(h: Harness): Promise<string> {
  const a = id('f9200000-0000-0000-0000-');
  await must(
    h,
    'admin',
    `INSERT INTO assets(id,tenant_id,category_id,tag,name,quantity,acquired_on,start_month,cost,residual,life_months,method,source,brand_id,location_id)
     VALUES ('${a}','${T}','${CAT}','AST-${String(n).padStart(6, '0')}','Laptop',1,'2026-01-10','2026-02',300000,0,36,'straight_line','in_books','${BRAND}','${LOC}')`,
  );
  return a;
}

/** A round in counting with the given assets frozen on it. Returns the round id and item ids in order. */
async function round(h: Harness, assets: string[]): Promise<{ round: string; items: string[] }> {
  const r = id('f9300000-0000-0000-0000-');
  const items = assets.map(() => id('f9400000-0000-0000-0000-'));
  await must(
    h,
    'admin',
    `INSERT INTO asset_verification_rounds(id,tenant_id,number,name,started_on,started_by) VALUES ('${r}','${T}','AVR-2026-${String(n).padStart(4, '0')}','Year end','2026-12-01','${U}');
     ${assets
       .map(
         (a, i) =>
           `INSERT INTO asset_verification_items(id,tenant_id,round_id,asset_id,tag,name,expected_brand_id,expected_location_id) VALUES ('${items[i]}','${T}','${r}','${a}','T${i}','Laptop','${BRAND}','${LOC}');`,
       )
       .join('\n')}`,
  );
  return { round: r, items };
}

const closeSql = (r: string) =>
  `UPDATE asset_verification_rounds SET status = 'closed', closed_on = '2026-12-10', closed_at = now(), closed_by = '${U}', approver_name = 'Kamal Silva',
     signature_key = 'tenants/${T}/assets/signatures/r.png' WHERE id = '${r}'`;

describe.skipIf(!runPostgres)('G19 asset verification rounds', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('assets082'); // runs 078, 079 and 082 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Office'),('${OTHER}','Someone else');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES
         ('${COST}','${T}','1530','Office equipment (cost)','asset','debit'),('${ACC}','${T}','1531','Accumulated depreciation','asset','credit'),
         ('${DEP}','${T}','6950','Depreciation','expense','debit'),('${LOSS}','${T}','5150','Disposals','expense','debit'),('${BANK}','${T}','1100','Bank','asset','debit');
       INSERT INTO asset_categories(id,tenant_id,name,kind,cost_account_id,accumulated_account_id,expense_account_id,disposal_account_id,method,life_months)
         VALUES ('${CAT}','${T}','Computers','equipment','${COST}','${ACC}','${DEP}','${LOSS}','straight_line',36);
       INSERT INTO brands(id,tenant_id,name) VALUES ('${BRAND}','${T}','Office');
       INSERT INTO locations(id,tenant_id,name,brand_id) VALUES ('${LOC}','${T}','Head office','${BRAND}'),('${LOC2}','${T}','Branch','${BRAND}'),('${LOC_X}','${OTHER}','Theirs',NULL);`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('a round starts in counting and is never deleted', async () => {
    const r = id('f9300000-0000-0000-0000-');
    expect(
      await h.exec('admin', `INSERT INTO asset_verification_rounds(id,tenant_id,number,name,started_on,status) VALUES ('${r}','${T}','AVR-2026-9001','x','2026-12-01','review')`),
    ).toMatch(/COREGUARD G19/);
    const { round: ok } = await round(h, [await asset(h)]);
    expect(await h.exec('admin', `DELETE FROM asset_verification_rounds WHERE id = '${ok}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `DELETE FROM asset_verification_items WHERE round_id = '${ok}'`)).toMatch(/COREGUARD G19/);
  });

  it("a round's scope and items name only this company's places and assets", async () => {
    const r = id('f9300000-0000-0000-0000-');
    expect(
      await h.exec(
        'admin',
        `INSERT INTO asset_verification_rounds(id,tenant_id,number,name,started_on,location_ids) VALUES ('${r}','${T}','AVR-2026-9002','x','2026-12-01',ARRAY['${LOC_X}']::uuid[])`,
      ),
    ).toMatch(/COREGUARD G19/);
    const { items } = await round(h, [await asset(h)]);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET result = 'elsewhere', found_location_id = '${LOC_X}' WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
  });

  it('the frozen list never changes: asset, tag and expected place stay', async () => {
    const { items } = await round(h, [await asset(h)]);
    const other = await asset(h);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET asset_id = '${other}' WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET expected_location_id = '${LOC2}' WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
  });

  it('results are entered while counting, decisions while in review, each one its result allows', async () => {
    const { round: r, items } = await round(h, [await asset(h), await asset(h)]);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET decision = 'write_off' WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET result = 'found' WHERE id = '${items[0]}'`)).toBeNull();
    // Review needs a result on every asset.
    expect(await h.exec('admin', `UPDATE asset_verification_rounds SET status = 'review' WHERE id = '${r}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET result = 'not_found' WHERE id = '${items[1]}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_verification_rounds SET status = 'review' WHERE id = '${r}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_verification_items SET result = 'found' WHERE id = '${items[1]}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET decision = 'update_location' WHERE id = '${items[1]}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET decision = 'keep_looking' WHERE id = '${items[1]}'`)).toBeNull();
  });

  it('a round closes only with every difference decided, signed, and never changes after', async () => {
    const { round: r, items } = await round(h, [await asset(h), await asset(h)]);
    await must(h, 'admin', `UPDATE asset_verification_items SET result = 'found' WHERE id = '${items[0]}'; UPDATE asset_verification_items SET result = 'damaged' WHERE id = '${items[1]}'`);
    expect(await h.exec('admin', closeSql(r))).toMatch(/COREGUARD G19/); // straight from counting
    await must(h, 'admin', `UPDATE asset_verification_rounds SET status = 'review' WHERE id = '${r}'`);
    expect(await h.exec('admin', closeSql(r))).toMatch(/COREGUARD G19/); // nothing decided
    await must(h, 'admin', `UPDATE asset_verification_items SET decision = 'confirmed' WHERE id = '${items[0]}'; UPDATE asset_verification_items SET decision = 'keep_using' WHERE id = '${items[1]}'`);
    expect(await h.exec('admin', `UPDATE asset_verification_rounds SET status = 'closed', closed_on = '2026-12-10', closed_at = now(), closed_by = '${U}' WHERE id = '${r}'`)).toMatch(
      /asset_verification_rounds_closed_ck/,
    );
    expect(await h.exec('admin', closeSql(r))).toBeNull();
    expect(await h.exec('admin', `UPDATE asset_verification_rounds SET name = 'Changed' WHERE id = '${r}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', `UPDATE asset_verification_items SET note = 'later' WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
  });

  it('a write-off on a closed round names its entry and the asset is disposed', async () => {
    const a = await asset(h);
    const { round: r, items } = await round(h, [a]);
    await must(h, 'admin', `UPDATE asset_verification_items SET result = 'not_found' WHERE id = '${items[0]}'; UPDATE asset_verification_rounds SET status = 'review' WHERE id = '${r}'`);
    await must(h, 'admin', `UPDATE asset_verification_items SET decision = 'write_off' WHERE id = '${items[0]}'`);
    expect(await h.exec('admin', closeSql(r))).toMatch(/COREGUARD G19/);
    const tx = id('f9100000-0000-0000-0000-');
    await corrupt(h, `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${tx}','${T}','${U}',300000,'${BANK}','2026-12-10');`);
    await must(h, 'admin', `UPDATE asset_verification_items SET transaction_id = '${tx}' WHERE id = '${items[0]}'`);
    expect(await h.exec('admin', closeSql(r))).toMatch(/COREGUARD G19/); // the asset is still in use
    await must(
      h,
      'admin',
      `INSERT INTO asset_disposals(tenant_id,asset_id,disposed_on,kind,units,cost_removed,accumulated_removed,proceeds,gain,transaction_id)
         VALUES ('${T}','${a}','2026-12-10','write_off',1,300000,0,0,-300000,'${tx}');
       UPDATE assets SET status = 'disposed', disposed_on = '2026-12-10' WHERE id = '${a}';`,
    );
    expect(await h.exec('admin', `UPDATE asset_verification_items SET transaction_id = NULL WHERE id = '${items[0]}'`)).toMatch(/COREGUARD G19/);
    expect(await h.exec('admin', closeSql(r))).toBeNull();
  });

  it('a cancelled round never changes; the maintenance role may repair', async () => {
    const { round: r } = await round(h, [await asset(h)]);
    await must(h, 'admin', `UPDATE asset_verification_rounds SET status = 'cancelled', cancelled_at = now(), cancelled_by = '${U}' WHERE id = '${r}'`);
    expect(await h.exec('admin', `UPDATE asset_verification_rounds SET status = 'counting', cancelled_at = NULL, cancelled_by = NULL WHERE id = '${r}'`)).toMatch(/COREGUARD G19/);
    expect(
      await h.exec('maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; UPDATE asset_verification_rounds SET note = 'repaired' WHERE id = '${r}'; COMMIT;`),
    ).toBeNull();
  });
});
