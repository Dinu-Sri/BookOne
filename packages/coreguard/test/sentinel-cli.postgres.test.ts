/** scripts/coreguard/sentinel-cli.ts: arguments, findings, read-only behaviour. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseArgs, runSentinel } from '../../../scripts/coreguard/sentinel-cli';
import { must, seedCleanCompany, type Company } from './clean-company';
import { createSentinelHarness } from './detector';
import { runPostgres, type Harness } from './pg-harness';

describe('sentinel CLI arguments', () => {
  it('needs --db and exactly one of --tenant and --all', () => {
    expect(() => parseArgs(['--all'])).toThrow(/--db is required/);
    expect(() => parseArgs(['--db', 'x'])).toThrow(/either --tenant or --all/);
    expect(() => parseArgs(['--db', 'x', '--all', '--tenant', '11111111-1111-1111-1111-111111111111'])).toThrow(/either --tenant or --all/);
    expect(() => parseArgs(['--db', 'x', '--tenant', 'abc'])).toThrow(/uuid/);
    expect(() => parseArgs(['--db', 'x', '--fix'])).toThrow(/Unknown argument/);
    expect(parseArgs(['--', '--db', 'x', '--all', '--json'])).toEqual({ db: 'x', tenant: null, json: true });
  });
});

describe.skipIf(!runPostgres)('sentinel CLI run', () => {
  let h: Harness;
  let good: Company;
  let bad: Company;
  let db: string;

  beforeAll(async () => {
    h = await createSentinelHarness('cli');
    good = await seedCleanCompany(h);
    bad = await seedCleanCompany(h);
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${h.databaseName}`;
    db = url.toString();
  });
  afterAll(async () => {
    await h?.drop();
  });

  it('reports 0 findings for clean companies, with the platform checks', async () => {
    const result = await runSentinel({ db, tenant: null, json: false });
    expect({ findings: result.findings, errors: result.errors }).toEqual({ findings: 0, errors: 0 });
    expect(result.runs.map((r) => r.tenantId).sort()).toEqual([null, good.tenant, bad.tenant].sort());
  });

  it('reports the defective company only, and records nothing', async () => {
    await must(h, 'app', `UPDATE business_documents SET paid_amount = 50, balance_due = 450 WHERE id = '${bad.docs.bill}'`);
    const all = await runSentinel({ db, tenant: null, json: false });
    const hits = all.runs.flatMap((r) => r.results.flatMap((x) => x.findings.map(() => `${r.tenantId} ${x.checkId}`)));
    expect(hits).toEqual([`${bad.tenant} CG-A02`, `${bad.tenant} CG-A08`, `${bad.tenant} CG-A12`]);
    expect((await runSentinel({ db, tenant: good.tenant, json: false })).findings).toBe(0);
    expect(await h.scalar('admin', 'SELECT (SELECT count(*) FROM coreguard.findings) + (SELECT count(*) FROM coreguard.check_results)')).toBe('0');
  });

  it('refuses an unknown company instead of reporting it as clean', async () => {
    await expect(runSentinel({ db, tenant: '99999999-9999-9999-9999-999999999999', json: false })).rejects.toThrow(/not found/);
  });
});
