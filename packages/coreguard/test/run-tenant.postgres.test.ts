/** Per-company run (guide §6.8.2): snapshot run, one savepoint per check, results recorded only through coreguard.record_check_result(). */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { REGISTRY, checkById } from '../src/registry';
import { fingerprint, loadTenantContext, recordRun, runChecks } from '../src/sentinel/run-tenant';
import type { CheckDefinition } from '../src/types';
import { must, seedCleanCompany, type Company } from './clean-company';
import { createSentinelHarness } from './detector';
import { runPostgres, type Harness } from './pg-harness';

describe.skipIf(!runPostgres)('Sentinel run for one company', () => {
  let h: Harness;
  let c: Company;
  let monitor: postgres.Sql;
  let writer: postgres.Sql;
  const tenantChecks = REGISTRY.filter((check) => check.scope === 'tenant');

  beforeAll(async () => {
    h = await createSentinelHarness('run');
    c = await seedCleanCompany(h);
    monitor = h.connect('admin');
    writer = h.connect('admin');
  });
  afterAll(async () => {
    await monitor?.end({ timeout: 5 });
    await writer?.end({ timeout: 5 });
    await h?.drop();
  });

  async function record(checks: readonly CheckDefinition[], opts: { statementTimeout?: string } = {}) {
    const runId = randomUUID();
    await must(
      h,
      'admin',
      `INSERT INTO coreguard.runs(id,kind,trigger,product_version,product_sha,coreguard_version,ruleset_hash) VALUES ('${runId}','sentinel_tenant','request','t','t','2.0.0','h')`,
    );
    const startedAt = new Date();
    const results = await runChecks(monitor, c.tenant, checks, await loadTenantContext(monitor, c.tenant), opts);
    return { runId, results, status: await recordRun(writer, runId, c.tenant, results, { startedAt }) };
  }

  it('passes every registered check on a clean company and records green', async () => {
    const { runId, results, status } = await record(tenantChecks);
    expect(results.filter((r) => r.outcome !== 'passed')).toEqual([]);
    expect(status).toBe('green');
    expect(await h.scalar('admin', `SELECT status || '|' || checks_run || '|' || checks_error FROM coreguard.tenant_runs WHERE run_id = '${runId}'`)).toBe(
      `green|${tenantChecks.length}|0`,
    );
    expect(await h.scalar('admin', `SELECT count(*) FROM coreguard.check_results WHERE run_id = '${runId}'`)).toBe(String(tenantChecks.length));
  });

  it('passes every platform check on a complete schema', async () => {
    const results = await runChecks(monitor, null, REGISTRY.filter((check) => check.scope === 'platform'));
    expect(results.filter((r) => r.outcome !== 'passed')).toEqual([]);
    expect(results.map((r) => r.checkId).sort()).toEqual(['CG-L06', 'CG-P01', 'CG-P02', 'CG-P03', 'CG-P04', 'CG-P05', 'CG-P06']);
  });

  it('records a defect as an open finding, keeps it through a failed check, and resolves it once fixed', async () => {
    const a02 = checkById('CG-A02')!;
    const bill = (paid: number, due: number) =>
      must(h, 'app', `UPDATE business_documents SET paid_amount = ${paid}, balance_due = ${due} WHERE id = '${c.docs.bill}'`);
    const finding = () =>
      h.scalar('admin', `SELECT status || '|' || difference_cents || '|' || fingerprint FROM coreguard.findings WHERE tenant_id = '${c.tenant}' AND check_id = 'CG-A02'`);
    const fp = fingerprint('CG-A02', c.tenant, 'ap:control_vs_documents');

    await bill(50, 450);
    expect((await record([a02])).status).toBe('red');
    expect(await finding()).toBe(`open|5000|${fp}`);

    await bill(0, 500);
    const slow: CheckDefinition = { ...a02, sql: 'SELECT pg_sleep(5), $1::uuid' };
    const timedOut = await record([slow], { statementTimeout: '200ms' });
    expect(timedOut.results[0]).toMatchObject({ outcome: 'error', error: expect.stringMatching(/statement timeout/), findings: [] });
    expect(timedOut.status).toBe('red');
    expect(await finding()).toBe(`open|5000|${fp}`);

    expect((await record([a02])).status).toBe('green');
    expect(await finding()).toBe(`resolved|5000|${fp}`);
  });

  it('runs the remaining checks after one fails', async () => {
    const broken: CheckDefinition = { ...checkById('CG-L03')!, sql: 'SELECT * FROM no_such_table WHERE id = $1' };
    const results = await runChecks(monitor, c.tenant, [broken, checkById('CG-L07')!]);
    expect(results.map((r) => r.outcome)).toEqual(['error', 'passed']);
  });

  it('refuses check SQL that writes', async () => {
    const writes: CheckDefinition = { ...checkById('CG-L03')!, sql: `DELETE FROM parties WHERE tenant_id = $1 RETURNING id` };
    const [result] = await runChecks(monitor, c.tenant, [writes]);
    expect(result).toMatchObject({ outcome: 'error', error: expect.stringMatching(/read-only transaction/) });
  });

  it('skips the FIFO check for a company that does not use FIFO', async () => {
    const [result] = await runChecks(monitor, c.tenant, [checkById('CG-I02')!], { costingMethod: 'last' });
    expect(result!.outcome).toBe('not_applicable');
  });
});
