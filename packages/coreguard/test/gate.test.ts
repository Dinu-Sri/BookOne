/** Every rule of the CI gate (guide §6.5) passes on a clean change and fails on the change it exists for. */
import { describe, expect, it } from 'vitest';
import { evaluateGate, type GateInput, type Ratchet } from '../../../scripts/coreguard/gate';

const RATCHET: Ratchet = {
  checks: 2, severities: { 'CG-L01': 'critical', 'CG-L07': 'warning' }, tolerancesCents: {}, guards: ['G01', 'G02'],
  ledgerWriterFiles: 1, goldenScenarios: [], properties: [], propertyRunsCi: 0, mutationScore: null, financialSurfaceEntries: 2,
};
const LOCK = { rulesetHash: 'aaa', coreguardVersion: '2.1.0' };
const CHG = 'docs/changes/CHG-20261202-x.md';
const chg = (ids: string) => `# CHG\n\n## Other\n\nCG-L01\n\n## CoreGuard impact (required)\n- Guards/checks: ${ids}\n\n## After\n`;
const BASE: Record<string, string> = {
  'packages/coreguard/ratchet.json': JSON.stringify(RATCHET),
  'packages/coreguard/ruleset.lock.json': JSON.stringify(LOCK),
  'packages/coreguard/src/surface.ts': "export const X = [\n  'packages/accounting/**',\n  'scripts/init-db.ts',\n];\n",
  'packages/accounting/src/a.ts': 'one',
  'apps/web/src/writer.ts': 'db().insert(journalLines)',
  'docker/docker-compose.prod.yml': '      - COREGUARD_LAB_ENABLED=${COREGUARD_LAB_ENABLED:-0}\n',
  'packages/coreguard/golden/gc-001/expected.v1.json': '{}',
};
const run = (change: Record<string, string | null>, extra: Partial<GateInput> = {}) => {
  const head: Record<string, string> = { ...BASE };
  for (const [file, body] of Object.entries(change)) if (body === null) delete head[file]; else head[file] = body;
  const results = evaluateGate({
    changed: Object.keys(change), files: Object.keys(head), head: (f) => head[f] ?? null, base: (f) => BASE[f] ?? null,
    messages: '', today: '2026-12-02', validIds: new Set(['CG-L01', 'CG-L07', 'G01', 'G02']), registryProblems: [], builtLock: LOCK, ...extra,
  });
  return { results, failed: results.filter((r) => r.outcome === 'failed').map((r) => r.rule), problems: results.flatMap((r) => r.problems).join('\n') };
};
const ratchet = (patch: Partial<Ratchet>) => ({ 'packages/coreguard/ratchet.json': JSON.stringify({ ...RATCHET, ...patch }) });
const waiver = (expires: string, subject = 'G02') => `- Applies to: ${subject}\n- Reason: test\n- Approved by: Owner, 2026-12-01\n- Expires: ${expires}\n`;

describe('CoreGuard gate', () => {
  it('a clean change passes every rule', () => {
    const r = run({ 'docs/readme.md': 'x' });
    expect(r.failed).toEqual([]);
    expect(r.results).toHaveLength(12);
    expect(r.results.at(-1)).toMatchObject({ rule: 'CI-12', outcome: 'passed' });
  });

  it('CI-1: the financial surface needs an impact section naming an existing id', () => {
    const touch = { 'packages/accounting/src/a.ts': 'two' };
    expect(run(touch).failed).toEqual(['CI-1']);
    expect(run({ ...touch, [CHG]: '# CHG\n\nCG-L01 outside any section\n' }).failed).toEqual(['CI-1']);
    expect(run({ ...touch, [CHG]: chg('none') }).failed).toEqual(['CI-1']); // the id above the section does not count
    expect(run({ ...touch, [CHG]: chg('CG-L01, G01') }).failed).toEqual([]);
    expect(run({ ...touch, [CHG]: chg('CG-L01').replace(/\n/g, '\r\n') }).failed).toEqual([]);
    expect(run({ ...touch, [CHG]: chg('CG-L01, CG-Z99') }).problems).toMatch(/unknown check or guard CG-Z99/);
    expect(run({ 'packages/accounting/src/a.ts': null }).failed).toEqual(['CI-1']); // deleting counts
  });

  it('CI-1: a change cannot take its own file off the surface list', () => {
    const r = run({ 'packages/accounting/src/a.ts': 'two', 'packages/coreguard/src/surface.ts': "export const X = [\n  'scripts/init-db.ts',\n];\n" });
    expect(r.failed).toEqual(['CI-1', 'CI-4']);
  });

  it('CI-2: registry problems fail', () => expect(run({}, { registryProblems: ['CG-L01: no detector test'] }).failed).toEqual(['CI-2']));

  it('CI-3: stale lock, and changed rules without a version bump', () => {
    const next = { rulesetHash: 'bbb', coreguardVersion: '2.1.0' };
    const file = 'packages/coreguard/ruleset.lock.json';
    expect(run({}, { builtLock: next }).failed).toEqual(['CI-3']);
    expect(run({ [file]: JSON.stringify(next) }, { builtLock: next }).problems).toMatch(/version is still 2\.1\.0/);
    const bumped = { ...next, coreguardVersion: '2.10.0' };
    expect(run({ [file]: JSON.stringify(bumped) }, { builtLock: bumped }).failed).toEqual([]);
  });

  it.each<[string, Partial<Ratchet>]>([
    ['fewer checks', { checks: 1 }],
    ['a check replaced by another', { severities: { 'CG-L01': 'critical', 'CG-L08': 'high' } }],
    ['a lower severity', { severities: { 'CG-L01': 'high', 'CG-L07': 'warning' } }],
    ['a tolerance', { tolerancesCents: { 'CG-L01': 1 } }],
    ['fewer guards', { guards: ['G01'] }],
    ['more ledger writers', { ledgerWriterFiles: 2 }],
    ['fewer surface entries', { financialSurfaceEntries: 1 }],
  ])('CI-4: %s fails', (_name, patch) => expect(run(ratchet(patch)).failed).toEqual(['CI-4']));

  it('CI-4: stronger values pass; a valid waiver allows only what it covers', () => {
    expect(run(ratchet({ checks: 3, ledgerWriterFiles: 1, guards: ['G01', 'G02', 'G10'] })).failed).toEqual([]);
    const change = (body: string) => ({ ...ratchet({ guards: ['G01'] }), 'docs/coreguard/waivers/CGW-0001.md': body });
    const messages = 'fix\n\nCoreGuard-Waiver: CGW-0001\n';
    expect(run(change(waiver('2027-01-15')), { messages }).failed).toEqual([]);
    expect(run(change(waiver('2027-01-15'))).failed).toEqual(['CI-4']); // no trailer
    expect(run(change(waiver('2026-12-01')), { messages }).problems).toMatch(/has expired/);
    expect(run(change(waiver('2027-06-01')), { messages }).problems).toMatch(/more than 90 days/);
    expect(run(change(waiver('2027-01-15', 'G01')), { messages }).problems).toMatch(/does not cover/);
    expect(run({}, { messages }).problems).toMatch(/no such file/);
  });

  it('CI-5: released golden values need the trailer; a new key does not', () => {
    const file = 'packages/coreguard/golden/gc-001/expected.v1.json';
    expect(run({ [file]: '{"a":1}' }).failed).toEqual(['CI-5']);
    expect(run({ [file]: null }).failed).toEqual(['CI-5']);
    expect(run({ [file]: '{"a":1}' }, { messages: 'x\n\nCoreGuard-Expected-Change: RULE_CHANGE-7\n' }).failed).toEqual([]);
    expect(run({ 'packages/coreguard/golden/gc-001/expected.v2.json': '{}' }).failed).toEqual([]);
  });

  it('CI-6: one more ledger writer fails; ledger-core and tests do not count', () => {
    expect(run({ 'apps/web/src/new.ts': 'tx.insert(transactions)' }).failed).toEqual(['CI-6']);
    expect(run({ 'apps/web/src/new.ts': 'sql`INSERT INTO settlement_allocations (a)`' }).failed).toEqual(['CI-6']);
    expect(run({ 'packages/ledger-core/src/post.ts': 'tx.insert(transactions)', 'apps/web/x.test.ts': 'tx.insert(transactions)' }).failed).toEqual([]);
  });

  it('CI-7 to CI-11', () => {
    expect(run({ 'apps/web/src/new.ts': "SET LOCAL bookone.ledger_maintenance = 'x'" }).failed).toEqual(['CI-7']);
    expect(run({ 'packages/coreguard/src/checks/x.ts': "import { a } from '@bookone/ledger-core'" }).failed).toEqual(['CI-8']);
    expect(run({ 'apps/web/src/new.ts': 'db().update(periodLocks)' }).failed).toEqual(['CI-9']);
    expect(run({ 'apps/web/src/new.ts': 'sql`DELETE FROM period_locks`' }).failed).toEqual(['CI-9']);
    expect(run({ 'docker/docker-compose.prod.yml': '      - COREGUARD_LAB_ENABLED=${COREGUARD_LAB_ENABLED:-1}\n' }).failed).toEqual(['CI-10']);
    expect(run({ 'packages/ledger-core/src/money.ts': 'const a = Number(x)' }).failed).toEqual(['CI-11']);
  });

  it('CI-12: every use of the platform login is listed, with the number of calls', () => {
    const list = (rows: string) => ({ 'docs/coreguard/PLATFORM_DB_ALLOWLIST.md': `| File | Calls | Why |\n|---|---|---|\n${rows}` });
    const two = { 'apps/web/src/new.ts': 'platformDb().select(); platformSql()`x`' };
    expect(run(two).failed).toEqual(['CI-12']);
    expect(run({ ...two, ...list('| `apps/web/src/new.ts` | 2 | x |\n') }).failed).toEqual([]);
    expect(run({ ...two, ...list('| `apps/web/src/new.ts` | 1 | x |\n') }).problems).toMatch(/2 uses.*lists 1/);
    expect(run(list('| `apps/web/src/gone.ts` | 1 | x |\n')).failed).toEqual(['CI-12']);
    expect(run({ 'apps/web/src/new.ts': 'process.env.PLATFORM_DATABASE_URL' }).failed).toEqual(['CI-12']);
    expect(run({ 'apps/web/src/new.test.ts': 'platformDb()' }).failed).toEqual([]);
  });
});
