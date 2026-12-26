/** Registry, ratchet, ruleset lock and financial surface (guide Step 3, §6.2, §6.5, §6.6). No database needed. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { goldenCodes } from '../src/golden/dsl';
import { GOLDEN_GAPS } from '../src/golden/gaps';
import { describe, expect, it } from 'vitest';
import { REGISTRY, validateRegistry } from '../src/registry';
import { buildRulesetLock } from '../src/ruleset-lock';
import { MANIFEST_FUNCTIONS, MANIFEST_TRIGGERS } from '../src/guards/manifest';
import { FINANCIAL_SURFACE } from '../src/surface';
import { COREGUARD_VERSION } from '../src/version';

const PKG = path.resolve(__dirname, '..');
const ROOT = path.resolve(PKG, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const json = (file: string) => JSON.parse(read(file));

function filesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.next', 'dist', '.turbo'].includes(entry.name)) return [];
    const rel = `${dir}/${entry.name}`;
    return entry.isDirectory() ? filesUnder(rel) : [rel];
  });
}

/** Every check and severity, typed in from the guide's §6.2 table. */
const GUIDE: Record<string, string> = {
  'CG-L01': 'critical',
  'CG-L02': 'critical',
  'CG-L03': 'critical',
  'CG-L04': 'high',
  'CG-L05': 'critical',
  'CG-L07': 'warning',
  'CG-L08': 'high',
  'CG-L10': 'critical',
  'CG-L14': 'critical',
  'CG-L15': 'high',
  'CG-S01': 'critical',
  'CG-S03': 'critical',
  'CG-A01': 'critical',
  'CG-A02': 'critical',
  'CG-A03': 'high',
  'CG-A04': 'high',
  'CG-A08': 'critical',
  'CG-A09': 'high',
  'CG-A10': 'high',
  'CG-A11': 'critical',
  'CG-A12': 'high',
  'CG-A13': 'high',
  'CG-A16': 'high',
  'CG-A17': 'high',
  'CG-A18': 'high',
  'CG-A19': 'warning',
  'CG-A14': 'critical',
  'CG-A15': 'high',
  'CG-A20': 'critical',
  'CG-A21': 'critical',
  'CG-A22': 'high',
  'CG-I06': 'critical',
  'CG-I07': 'high',
  'CG-I08': 'high',
  'CG-I09': 'warning',
  'CG-I01': 'critical',
  'CG-I02': 'critical',
  'CG-P01': 'critical',
  'CG-P02': 'critical',
  'CG-L06': 'critical',
  'CG-L09': 'high',
  'CG-L11': 'warning',
  'CG-L12': 'warning',
  'CG-L13': 'critical',
  'CG-S02': 'high',
  'CG-S04': 'high',
  'CG-S05': 'high',
  'CG-S06': 'warning',
  'CG-A05': 'high',
  'CG-A06': 'high',
  'CG-A07': 'warning',
  'CG-I03': 'high',
  'CG-I04': 'warning',
  'CG-I05': 'high',
  'CG-T01': 'high',
  'CG-T02': 'high',
  'CG-T03': 'high',
  'CG-T04': 'high',
  'CG-T05': 'high',
  'CG-T06': 'high',
  'CG-F01': 'critical',
  'CG-F02': 'critical',
  'CG-F03': 'high',
  'CG-F04': 'high',
  'CG-F05': 'high',
  'CG-F06': 'high',
  'CG-F07': 'warning',
  'CG-F08': 'critical',
  'CG-F09': 'high',
  'CG-P03': 'high',
  'CG-P04': 'warning',
  'CG-P05': 'high',
  'CG-P06': 'critical',
  'CG-X01': 'critical',
  'CG-X02': 'high',
  'CG-X03': 'warning',
  'CG-C01': 'high',
  'CG-C02': 'high',
  'CG-C03': 'high',
  'CG-C04': 'high',
  'CG-R01': 'high',
  'CG-R02': 'high',
  'CG-R03': 'high',
  'CG-R04': 'critical',
  'CG-R06': 'high',
  'CG-R07': 'high',
  'CG-R10': 'critical',
  'CG-R11': 'high',
  'CG-R12': 'high',
  'CG-R05': 'critical',
  'CG-R08': 'high',
  'CG-R13': 'high',
  'CG-R14': 'high',
  'CG-D01': 'high',
  'CG-D02': 'warning',
  'CG-D03': 'high',
  'CG-D05': 'high',
};

const detectorIds = readdirSync(path.join(__dirname, 'detectors'))
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => name.replace('.test.ts', ''));

describe('check registry', () => {
  it('is valid and every check has a detector test (CI-2)', () => {
    expect(validateRegistry(REGISTRY, detectorIds)).toEqual([]);
  });

  it('has exactly the checks of the guide with the severities of the guide', () => {
    expect(Object.fromEntries(REGISTRY.map((c) => [c.id, c.severity]))).toEqual(GUIDE);
  });

  it('reports a duplicate id, a missing detector, a tenant check without $1 and SQL that writes', () => {
    const first = REGISTRY[0]!;
    expect(validateRegistry([first, first])).toEqual([`${first.id}: duplicate id`]);
    expect(validateRegistry([first], [])[0]).toMatch(/no detector test/);
    expect(validateRegistry([{ ...first, sql: 'SELECT 1' }])[0]).toMatch(/must use \$1/);
    expect(validateRegistry([{ ...first, sql: 'DELETE FROM parties WHERE tenant_id = $1' }])[0]).toMatch(/read-only/);
  });

  it('checks and the sentinel never import posting or app code (CI-8)', () => {
    const offenders = [...filesUnder('packages/coreguard/src/checks'), ...filesUnder('packages/coreguard/src/sentinel')].filter((file) =>
      /from ['"][^'"]*(@bookone\/(accounting|ledger-core)|apps\/|packages\/(accounting|ledger-core))/.test(read(file)),
    );
    expect(offenders).toEqual([]);
  });
});

describe('version, lock and ratchet', () => {
  it('COREGUARD_VERSION mirrors package.json', () => {
    expect(json('packages/coreguard/package.json').version).toBe(COREGUARD_VERSION);
  });

  it('ruleset.lock.json is up to date (run `pnpm coreguard:lock`)', () => {
    expect(json('packages/coreguard/ruleset.lock.json')).toEqual(buildRulesetLock(ROOT));
  });

  it('the ruleset hash changes when a check changes', () => {
    const before = buildRulesetLock(ROOT);
    const after = buildRulesetLock(ROOT, [{ ...REGISTRY[0]!, sql: `${REGISTRY[0]!.sql} -- changed` }, ...REGISTRY.slice(1)]);
    expect(after.rulesetHash).not.toBe(before.rulesetHash);
  });

  it('ratchet.json records the current values', () => {
    const ratchet = json('packages/coreguard/ratchet.json');
    // CI-6: files that insert ledger, stock or allocation rows, outside the allowlist.
    const inserts =
      /\.insert\(\s*(transactions|journalEntries|journalLines|inventoryMovements|inventoryCostLayer\w*|settlementAllocations)\s*\)|insert\s+into\s+(transactions|journal_entries|journal_lines|inventory_movements|inventory_cost_layer\w*|settlement_allocations)\b/i;
    const allowed = /^(packages\/(ledger-core|coreguard)\/|packages\/db\/src\/archive\/restore\.ts|scripts\/coreguard\/)/;
    const writers = ['apps', 'packages', 'scripts']
      .flatMap(filesUnder)
      .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\.ts$/.test(file) && !allowed.test(file) && inserts.test(read(file)));
    expect(ratchet, `ledger writers:\n${writers.join('\n')}`).toEqual({
      checks: REGISTRY.length,
      severities: GUIDE,
      tolerancesCents: {},
      guards: ['G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09', 'G10', 'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'G17', 'G18', 'G19', 'G20', 'G21', 'G22', 'G23', 'G24', 'G25', 'G26', 'G27', 'G28', 'G29', 'G30', 'G31', 'G32', 'G33', 'G34'],
      ledgerWriterFiles: writers.length,
      // The companies without a difference that has no waiver.
      goldenScenarios: goldenCodes().filter((code) => !GOLDEN_GAPS.some((g) => g.code === code && !g.waiver)),
      properties: Array.from({ length: 13 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`),
      propertyRunsCi: 200,
      mutationScore: null,
      financialSurfaceEntries: FINANCIAL_SURFACE.length,
    });
  });
});

it('docs/coreguard/FINANCIAL_SURFACE.md mirrors surface.ts', () => {
  const block = /```\n([\s\S]*?)```/.exec(read('docs/coreguard/FINANCIAL_SURFACE.md'))![1]!;
  const entries = block
    .replace(/\{([^}]*)\}/g, (_, list: string) => `{${list.replace(/\s+/g, '')}}`)
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((entry) => {
      const m = /^(.*)\{(.*)\}(.*)$/.exec(entry);
      return m ? m[2]!.split(',').map((name) => `${m[1]}${name}${m[3]}`) : [entry];
    });
  expect([...FINANCIAL_SURFACE].sort()).toEqual(entries.sort());
});

// v2.48.1: G13 was in the ratchet but not in the manifest, so CG-P01 did not watch its trigger and the Health check showed it missing.
it('every guard in the ratchet has its triggers and function in the manifest, and they exist in the migrations', () => {
  const ratchet = json('packages/coreguard/ratchet.json') as { guards: string[] };
  const sqlText = readdirSync(path.join(ROOT, 'packages/db/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .map((f) => readFileSync(path.join(ROOT, 'packages/db/migrations', f), 'utf8'))
    .join(' ');
  for (const code of ratchet.guards) {
    const triggers = MANIFEST_TRIGGERS.filter((t) => t.name.startsWith(`cg_${code.toLowerCase()}_`));
    expect(triggers.length, `${code} has no trigger in the manifest`).toBeGreaterThan(0);
  }
  for (const t of MANIFEST_TRIGGERS.filter((x) => /^cg_g1[3-9]_/.test(x.name))) expect(sqlText).toContain(`CREATE TRIGGER ${t.name} `);
  expect(MANIFEST_FUNCTIONS.map((f) => f.name)).toContain('trg_g13_cheques');
  expect(MANIFEST_FUNCTIONS.map((f) => f.name)).toContain('trg_g16_withholding');
  expect(MANIFEST_FUNCTIONS.map((f) => f.name)).toEqual(expect.arrayContaining(['trg_g17_assets', 'trg_g17_asset_history']));
  expect(MANIFEST_FUNCTIONS.map((f) => f.name)).toEqual(
    expect.arrayContaining(['trg_g18_asset_places', 'trg_g18_asset_events', 'trg_g18_asset_codes', 'trg_g18_asset_acceptances']),
  );
  expect(MANIFEST_FUNCTIONS.map((f) => f.name)).toEqual(expect.arrayContaining(['trg_g19_rounds', 'trg_g19_items']));
});
