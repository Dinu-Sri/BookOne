/** Migration 069 repairs opening stock saved without a location, and only that. Real cases from staging, 2026-12-02. */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CG_I01 } from '../src/checks/inventory/CG-I01';
import { must, seedCleanCompany, type Company } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/069_repair_opening_stock_location.sql');
const OLD = '2026-11-26 07:00:00+00';

describe.skipIf(!runPostgres)('069 repairs opening stock without a location', () => {
  let h: Harness;
  let c: Company;
  const repair = () => must(h, 'admin', existsSync(FILE) ? readFileSync(FILE, 'utf8') : 'SELECT 1');
  const findings = async (product: string) => {
    const sql = h.connect('admin');
    try {
      const rows = await sql.unsafe(CG_I01.sql, [c.tenant]);
      return rows.filter((r) => r.product_id === product).length;
    } finally {
      await sql.end({ timeout: 5 });
    }
  };
  const move = (product: string, type: string, qty: number, from: string | null, to: string | null, at = OLD, date = '2026-11-26') =>
    must(h, 'admin', `INSERT INTO inventory_movements(tenant_id,user_id,movement_type,product_id,quantity,from_location_id,to_location_id,reference_type,movement_date,created_at)
      VALUES ('${c.tenant}','${c.user}','${type}','${product}',${qty},${from ? `'${from}'` : 'NULL'},${to ? `'${to}'` : 'NULL'},${type === 'adjustment' ? `'opening'` : `'business_document'`},'${date}','${at}')`);
  const onHand = (product: string, loc: string | null, qty: number) =>
    must(h, 'admin', `INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES ('${c.tenant}','${product}',${loc ? `'${loc}'` : 'NULL'},${qty})`);

  beforeAll(async () => {
    h = await createHarness('repair069', ['sentinel_tables.sql']);
    await must(h, 'admin', `CREATE TABLE IF NOT EXISTS audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL,
      action varchar(50) NOT NULL, table_name varchar(100) NOT NULL, record_id uuid NOT NULL, new_values jsonb, notes text)`);
    c = await seedCleanCompany(h);
  }, 60_000);
  afterAll(async () => { await h?.drop(); });

  it('opening 200, 40 transferred out: repaired once, with an audit row', async () => {
    const p = randomUUID();
    await move(p, 'adjustment', 200, null, null);
    await move(p, 'transfer', 40, c.L1, c.L2);
    await onHand(p, c.L1, 160);
    await onHand(p, c.L2, 40);
    expect(await findings(p)).toBe(2);
    await repair();
    expect(await findings(p)).toBe(0);
    await repair();
    expect(await h.scalar('admin', `SELECT count(*) FROM inventory_movements WHERE product_id = '${p}'`)).toBe('3');
    expect(await h.scalar('admin', `SELECT count(*) FROM audit_log WHERE new_values->>'productId' = '${p}'`)).toBe('1');
    expect(await h.scalar('admin', `SELECT sum(qty_on_hand) FROM inventory_stock_levels WHERE product_id = '${p}'`)).toBe('200.0000');
  });

  it('opening 1, sold 3 (negative stock): repaired', async () => {
    const p = randomUUID();
    await move(p, 'adjustment', 1, null, null);
    await move(p, 'sale', -3, c.L1, null);
    await onHand(p, c.L1, -2);
    await repair();
    expect(await findings(p)).toBe(0);
  });

  it.each([
    ['a second difference at another location', async (p: string) => { await move(p, 'adjustment', 5, null, null); await onHand(p, c.L1, 3); await onHand(p, c.L2, 2); }],
    ['an amount that does not match', async (p: string) => { await move(p, 'adjustment', 5, null, null); await onHand(p, c.L1, 6); }],
    ['an opening made after the fix', async (p: string) => { await move(p, 'adjustment', 5, null, null, '2026-12-05 00:00:00+00'); await onHand(p, c.L1, 5); }],
    ['stock that really has no location', async (p: string) => { await move(p, 'adjustment', 5, null, null); await onHand(p, null, 5); }],
  ])('leaves alone: %s', async (_name, plant) => {
    const p = randomUUID();
    await plant(p);
    const before = await findings(p);
    await repair();
    expect(await findings(p)).toBe(before);
    expect(await h.scalar('admin', `SELECT count(*) FROM inventory_movements WHERE product_id = '${p}'`)).toBe('1');
  });

  it('leaves a locked month alone and does not fail startup', async () => {
    const p = randomUUID();
    await move(p, 'adjustment', 5, null, null, OLD, '2026-10-26');
    await onHand(p, c.L1, 5);
    await must(h, 'app', `BEGIN; SELECT set_config('app.current_tenant_id','${c.tenant}',true); SELECT coreguard.lock_period('${c.tenant}','2026-10','${c.user}','month end'); COMMIT;`);
    await repair();
    expect(await findings(p)).toBe(2);
  });
});
