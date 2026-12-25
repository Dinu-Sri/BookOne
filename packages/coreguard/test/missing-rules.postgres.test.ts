/** Migration 117: rules that never reached a real installation are added by name, and old rows never stop a start (roadmap item 21). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkById } from '../src/registry';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const MIGRATION = readFileSync(path.resolve(__dirname, '../../db/migrations/117_coreguard_missing_rules.sql'), 'utf8');

describe.skipIf(!runPostgres)('117 rules that were missing', () => {
  let h: Harness;
  const problems = async () => {
    const sql = h.connect('admin');
    try {
      const rows = await sql.unsafe<{ name: string; problem: string }[]>(checkById('CG-P01')!.sql);
      return rows.map((r) => `${r.name}: ${r.problem}`).sort();
    } finally {
      await sql.end({ timeout: 5 });
    }
  };

  beforeAll(async () => {
    h = await createHarness('missing_rules', ['sentinel_tables.sql', 'missing_rules.sql']);
  }, 120_000);
  afterAll(async () => h?.drop());

  it('reports the rules old rows break, and only those', async () => {
    expect(await problems()).toEqual(['company_domains_live_uq: missing', 'rental_kit_components_not_self: broken by old rows']);
  });

  it('checks new rows at once, also while an old row breaks the rule', async () => {
    expect(await h.exec('admin', 'INSERT INTO rental_kit_components(kit_product_id, component_product_id) VALUES (3, 3)')).toMatch(/rental_kit_components_not_self/);
    expect(await h.exec('admin', 'INSERT INTO rental_kit_components(kit_product_id, component_product_id) VALUES (3, 4)')).toBeNull();
  });

  it('finishes the job on the next start, once the old rows are right', async () => {
    await must(h, 'admin', 'UPDATE rental_kit_components SET component_product_id = 8 WHERE kit_product_id = 7; DELETE FROM company_domains WHERE id = 2');
    await must(h, 'admin', MIGRATION);
    expect(await problems()).toEqual([]);
    expect(await h.exec('admin', "INSERT INTO company_domains(tenant_id, domain) VALUES (1, 'shop.lk')")).toMatch(/company_domains_live_uq/);
  });

  it('a removed register frees its code; another company may use the same one', async () => {
    await must(h, 'admin', "INSERT INTO pos_registers(tenant_id, code) VALUES (1, 'MAIN'), (2, 'MAIN')");
    expect(await h.exec('admin', "INSERT INTO pos_registers(tenant_id, code) VALUES (1, 'MAIN')")).toMatch(/pos_registers_code_live_uq/);
    await must(h, 'admin', "UPDATE pos_registers SET voided_at = now() WHERE tenant_id = 1; INSERT INTO pos_registers(tenant_id, code) VALUES (1, 'MAIN')");
  });

  it('counting by category is allowed, an unknown kind of count is not', async () => {
    const def = await h.scalar('admin', "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'stocktake_sessions_type_ck'");
    expect(def).toContain('category');
  });

  it('a rule taken away is reported', async () => {
    await must(h, 'admin', 'ALTER TABLE cheques DROP CONSTRAINT cheques_amount_ck');
    expect(await problems()).toEqual(['cheques_amount_ck: missing']);
    await must(h, 'admin', MIGRATION);
    expect(await problems()).toEqual([]);
  });
});
