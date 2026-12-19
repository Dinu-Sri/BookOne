import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { goldenCodes, loadGolden } from '../../coreguard/src/golden/dsl';
import { AFTER, BUILT_MODULES, GOLDEN_GAPS } from '../../coreguard/src/golden/gaps';
import { sqlProbe } from '../../coreguard/src/golden/probe';
import { replay, type CompanyReport } from '../../coreguard/src/golden/replay';
import { goldenDriver } from './golden-driver';

/** Guide Step 9: the 12 golden companies through the real actions, compared with their answer keys to the cent. */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Golden replay' }, session: { id: `cg-sess-${who.email}` } }) } } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));

describe.skipIf(!runPg)('golden companies', () => {
  let sql: postgres.Sql;
  let adminUrl: string;
  const reports: CompanyReport[] = [];
  const restore: { code: string; archive: boolean; sentinel: boolean }[] = [];
  const seeds: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>[] = [];

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    adminUrl = assertPilotTargets().databaseUrl;
    sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (process.env.GOLDEN_REPORT) {
      const companies = reports.map(({ code, key, passed, knownGaps, openGaps, waiting }) => ({ code, key, passed, knownGaps, openGaps, waiting }));
      (await import('node:fs')).writeFileSync(process.env.GOLDEN_REPORT, JSON.stringify({ companies, restore }));
    }
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
    const { clearMonthLocks } = await import('../../coreguard/test/clear-month-locks');
    const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
    for (const seed of seeds) await clearMonthLocks(admin, seed.companies.alpha.tenantId);
    await admin.end({ timeout: 5 });
    for (const seed of seeds) await cleanupPilotSeed(adminUrl, seed);
    for (const r of reports) {
      console.log(
        `${r.code} ${r.name}: ${r.passed} of ${r.events} passed, ${r.knownGaps} known gaps, ${r.openGaps} open differences, ${r.waiting} waiting; ` +
          (r.key === 'draft' ? 'DRAFT answer key (pending CA sign-off)' : 'signed answer key'),
      );
    }
  }, 240_000);

  it.each(goldenCodes())('%s', async (code) => {
    const golden = loadGolden(code);
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    vi.setSystemTime(new Date('2026-04-01T06:00:00Z'));
    const seed = await seedPilotCompanies(adminUrl);
    seeds.push(seed);
    const { tenantId, owner } = seed.companies.alpha;
    who.email = owner.email;
    const driver = goldenDriver({ golden, sql, tenantId, userId: owner.id });
    await driver.setup();
    const probe = sqlProbe({ sql, tenantId, golden, reports: driver.reports });
    await probe.take();
    const report = await replay({ golden, driver, probe, gaps: GOLDEN_GAPS, after: AFTER[code] ?? {}, built: BUILT_MODULES, today: new Date(vi.getRealSystemTime()).toISOString().slice(0, 10) });
    reports.push(report);
    if (process.env.GOLDEN_OUT) (await import('node:fs')).appendFileSync(process.env.GOLDEN_OUT, report.failures.map((f) => `${f}
`).join(''));
    expect(report.failures).toEqual([]);

    // Every Sentinel check of the company must be silent as well.
    vi.useRealTimers();
    const { REGISTRY, runChecks } = await import('../../coreguard/src');
    const results = await runChecks(sql, tenantId, REGISTRY.filter((c) => /^CG-[ALIT]/.test(c.id)), { costingMethod: 'fifo' });
    vi.useFakeTimers({ toFake: ['Date'] });
    // §6.4 restore-agreement: the checks a restore makes on an archive say the same as the Sentinel.
    const { withTenantContext } = await import('@bookone/db');
    const { snapshotTenantTables } = await import('../../db/src/archive/snapshot');
    const { arApMatchesDocuments, journalsAreBalanced, stockMatchesLayers } = await import('../../db/src/archive/remap');
    const { tables } = await withTenantContext(tenantId, () => snapshotTenantTables(tenantId));
    const verdicts = [journalsAreBalanced(tables), stockMatchesLayers(tables), arApMatchesDocuments(tables)];
    const agreement = {
      code,
      archive: verdicts.every((v) => v.ok),
      sentinel: results.filter((r) => /^CG-(L01|L02|I02|A01|A02)$/.test(r.checkId)).every((r) => r.outcome === 'passed'),
    };
    restore.push(agreement);
    expect(agreement, JSON.stringify(verdicts)).toMatchObject({ archive: agreement.sentinel });
    expect(results.flatMap((r) => [...(r.error ? [r.error] : []), ...r.findings.map((f) => f.message)])).toEqual([]);
  }, 240_000);
});
