import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { NEW_COMPANY_INVENTORY_SETTINGS } from '../../db/src/schema/inventory-settings';

/**
 * Owner decision D1 (2026-12-21, docs/ONBOARDING_DESIGN.md): a new company values stock by FIFO, an LKAS 2 method.
 * The column default stays 'last' (a company without a row has always been read as last cost), so every path that inserts
 * a company must insert its inventory settings row too. A new path that creates tenants belongs in this list.
 */
const ROOT = path.resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const CREATORS = [
  'packages/auth/src/session.ts',
  'apps/web/src/app/actions/platform.ts',
  // Company details → Add a company, and a reseller's new client (v2.98.0).
  'apps/web/src/lib/new-company.ts',
  'apps/web/src/app/actions/entity-lifecycle.ts',
];

describe('new companies start on FIFO (D1)', () => {
  it('the new-company settings are FIFO and block negative stock', () => {
    expect(NEW_COMPANY_INVENTORY_SETTINGS).toEqual({ costingMethod: 'fifo', negativeStockPolicy: 'block' });
  });

  it.each(CREATORS)('%s inserts the inventory settings row with the company', (file) => {
    const src = read(file);
    expect(src).toMatch(/\.insert\(tenants\)/);
    expect(src).toMatch(/insert\(inventorySettings\)\.values\(\{ tenantId(: [\w.]+)?, \.\.\.(\(soleStock \?\? )?NEW_COMPANY_INVENTORY_SETTINGS/);
  });

  it('no other app code inserts a tenant', () => {
    const hits = execSync('git grep -l -E "insert\\((schema\\.)?tenants\\)" -- apps packages', { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && !/\/test\/|\.test\.|seed\.ts$/.test(f));
    expect(hits.sort()).toEqual([...CREATORS].sort());
  });

  it('the settings screen marks last cost as not LKAS 2 compliant, with its reference', () => {
    const page = read('apps/web/src/app/company/inventory/page.tsx');
    expect(page).toMatch(/Last cost: not compliant/);
    expect(page).toMatch(/LKAS 2 Inventories, paragraphs 23 to 27/);
    expect(page).toMatch(/SLFRS for SMEs, paragraph 13\.18/);
  });
});
