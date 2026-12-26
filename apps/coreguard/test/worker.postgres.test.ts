/** The worker on a real database, with logins made like scripts/coreguard/create-db-logins.sql makes them. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { must, seedCleanCompany, type Company } from '../../../packages/coreguard/test/clean-company';
import { createSentinelHarness } from '../../../packages/coreguard/test/detector';
import { runPostgres, type Harness } from '../../../packages/coreguard/test/pg-harness';
import { assertLabIsolation, openPool, type Ctx } from '../src/db';
import { beat } from '../src/heartbeat';
import { certificateImport } from '../src/jobs/certificate-import';
import { freshness, freshnessFindings } from '../src/jobs/freshness';
import { claim, enqueue, enqueueSlot, reclaimLost } from '../src/jobs/queue';
import { enqueueBoot, enqueueDue, pickRequests } from '../src/jobs/scheduler';
import { runNextJob } from '../src/worker';
import { goodCertificate } from './certificate-fixture';

const ME = 'coreguard:test-boot';
const PASSWORD = 'cg-test-only-not-a-secret';

describe.skipIf(!runPostgres)('CoreGuard worker', () => {
  let h: Harness;
  let c: Company;
  let admin: postgres.Sql;
  let ctx: Ctx;
  const logs: string[] = [];
  const url = (user: string) => {
    const u = new URL(process.env.DATABASE_URL!);
    u.pathname = `/${h.databaseName}`;
    u.username = user;
    u.password = PASSWORD;
    return u.toString();
  };
  const drain = async (max = 50) => {
    for (let i = 0; i < max && (await runNextJob(ctx, ME)); i += 1);
  };
  const one = async (text: string) => Object.values((await admin.unsafe(text))[0] ?? {})[0];
  const billDue = (paid: number, due: number) =>
    must(h, 'app', `UPDATE business_documents SET paid_amount = ${paid}, balance_due = ${due} WHERE id = '${c.docs.bill}'`);

  beforeAll(async () => {
    h = await createSentinelHarness('worker');
    c = await seedCleanCompany(h);
    admin = h.connect('admin');
    for (const [name, group] of [['cg_test_monitor', 'coreguard_reader'], ['cg_test_writer', 'coreguard_writer'], ['cg_test_lab', 'coreguard_maintenance']]) {
      await admin.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${name}') THEN CREATE ROLE ${name}; END IF; END $$`);
      await admin.unsafe(`ALTER ROLE ${name} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '${PASSWORD}'`);
      await admin.unsafe(`GRANT ${group} TO ${name}`);
    }
    await admin.unsafe(`ALTER ROLE cg_test_monitor SET default_transaction_read_only = on`);
    // Row-level security as in the real schema, so a read without the company context would find nothing.
    await admin.unsafe(`ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY; DROP POLICY IF EXISTS cg_test_rls ON journal_entries;
      CREATE POLICY cg_test_rls ON journal_entries USING (tenant_id::text = current_setting('app.current_tenant_id', true))`);
    ctx = {
      monitor: openPool(url('cg_test_monitor'), 3, 'm'),
      writer: openPool(url('cg_test_writer'), 4, 'w'),
      identity: { productVersion: '0.0.0', productSha: 'sha1', coreguardVersion: '2.1.0', rulesetHash: 'h' },
      config: { workerId: 'coreguard', notifyEmails: [], emailFrom: 'x', resendKey: '', concurrency: 2 },
      log: (m) => logs.push(m),
    };
  });
  afterAll(async () => {
    await ctx?.monitor.end({ timeout: 5 });
    await ctx?.writer.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
    await h?.drop();
  });
  beforeEach(async () => {
    logs.length = 0;
    await admin.unsafe(`TRUNCATE coreguard.jobs, coreguard.run_requests, coreguard.heartbeats, coreguard.findings, coreguard.check_results, coreguard.tenant_runs, coreguard.runs`);
  });

  it('a requested full check runs guards and every company, with the two monitor logins only', async () => {
    const user = randomUUID();
    await admin`INSERT INTO coreguard.run_requests (scope, requested_by) VALUES ('all', ${user})`;
    await pickRequests(ctx);
    await drain();
    expect(logs).toEqual([]);
    expect(await one(`SELECT string_agg(kind || ':' || trigger || ':' || status, ',' ORDER BY kind) FROM coreguard.runs`)).toBe('guards:request:finished,sentinel_full:request:finished');
    expect(await one(`SELECT count(*)::int FROM coreguard.check_results WHERE outcome = 'error'`)).toBe(0);
    expect(await one(`SELECT status FROM coreguard.tenant_runs WHERE tenant_id = '${c.tenant}'`)).toBe('green');
    expect(await one(`SELECT requested_by::text FROM coreguard.runs WHERE kind = 'sentinel_full'`)).toBe(user);
    expect(await one(`SELECT count(*)::int FROM coreguard.run_requests WHERE picked_at IS NULL OR job_id IS NULL`)).toBe(0);
  });

  it('A5: red, acknowledged still red, resolved only by a clean recheck', async () => {
    const recheck = async () => {
      await admin`INSERT INTO coreguard.run_requests (scope, tenant_id, requested_by) VALUES ('tenant', ${c.tenant}, ${c.user})`;
      await pickRequests(ctx);
      await drain();
      return one(`SELECT status FROM coreguard.tenant_runs ORDER BY started_at DESC LIMIT 1`);
    };
    try {
      await billDue(50, 450);
      expect(await recheck()).toBe('red');
      await admin.unsafe(`UPDATE coreguard.findings SET acknowledged_by = '${c.user}', acknowledged_at = now()`);
      expect(await recheck()).toBe('red');
      expect(await one(`SELECT bool_and(acknowledged_at IS NOT NULL) FROM coreguard.findings`)).toBe(true);
    } finally {
      await billDue(0, 500);
    }
    expect(await recheck()).toBe('green');
    expect(await one(`SELECT string_agg(DISTINCT status, ',') FROM coreguard.findings`)).toBe('resolved');
  });

  it('the incremental sweep checks a company only when it has new rows', async () => {
    await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'incremental' });
    await drain();
    expect(await one(`SELECT count(*)::int FROM coreguard.tenant_runs`)).toBe(1);
    // The watermark is one minute back on purpose; move it past the rows this test has just created.
    await admin.unsafe(`UPDATE coreguard.tenant_runs SET watermark = now()`);
    await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'incremental' });
    await drain();
    expect(await one(`SELECT count(*)::int FROM coreguard.tenant_runs`)).toBe(1);
  });

  it('a newly closed month gets its fingerprint verified once', async () => {
    await enqueue(ctx.writer, 'period-fingerprint');
    await drain();
    expect(await one(`SELECT string_agg(check_id || ':' || outcome, ',') FROM coreguard.check_results`)).toBe('CG-S03:passed');
    await admin.unsafe(`UPDATE coreguard.runs SET started_at = now() + interval '2 minutes'`);
    await enqueue(ctx.writer, 'period-fingerprint');
    await drain();
    expect(await one(`SELECT count(*)::int FROM coreguard.runs`)).toBe(1);
  });

  it('a slot is enqueued once, also by a second process; the second boot of a build is a boot check', async () => {
    const now = new Date('2026-12-02T10:00:00Z');
    await Promise.all([enqueueDue(ctx, new Set(), now), enqueueDue(ctx, new Set(), now)]);
    expect(await one(`SELECT count(*)::int - count(DISTINCT payload->>'slot')::int FROM coreguard.jobs`)).toBe(0);
    expect(await one(`SELECT count(*)::int FROM coreguard.jobs`)).toBe(7);
    await enqueueBoot(ctx, 'one');
    await enqueueBoot(ctx, 'two');
    expect(await one(`SELECT string_agg(payload->>'trigger', ',' ORDER BY id) FROM coreguard.jobs WHERE payload ? 'trigger'`)).toBe('deploy,boot');
  });

  it('imports the certificate of this build, again without harm, and refuses one of another build', async () => {
    const sha = 'a'.repeat(40);
    const build = { ...ctx, identity: { ...ctx.identity, productSha: sha } };
    const dir = mkdtempSync(path.join(tmpdir(), 'cg-cert-'));
    const file = path.join(dir, 'c.json');
    writeFileSync(file, JSON.stringify(goodCertificate(sha)));
    await certificateImport(build, null, file);
    await certificateImport(build, null, file);
    expect(await one(`SELECT count(*)::int FROM coreguard.certificates WHERE product_sha = '${sha}' AND jsonb_array_length(body->'suites') = 5`)).toBe(1);
    await expect(certificateImport({ ...build, identity: { ...build.identity, productSha: 'b'.repeat(40) } }, null, file)).rejects.toThrow(/not bbbbbbb/);
    expect(await one(`SELECT count(*)::int FROM coreguard.certificates WHERE product_sha = '${'b'.repeat(40)}'`)).toBe(0);
    await certificateImport(build, null, path.join(dir, 'missing.json'));
    expect(logs).toEqual(['This build has no certificate.']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('two claims never get the same job', async () => {
    await enqueueSlot(ctx.writer, 'freshness', 'a', {}, 1);
    const claims = await Promise.all([claim(ctx.writer, 'coreguard:a'), claim(ctx.writer, 'coreguard:b')]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('a failing job backs off, is dead after three attempts, and is reported', async () => {
    const id = await enqueue(ctx.writer, 'sentinel-tenant', { runId: randomUUID(), tenantId: 'not-a-company', checks: 'full' });
    for (const expected of ['failed', 'failed', 'dead']) {
      await admin.unsafe(`UPDATE coreguard.jobs SET run_after = now()`);
      await runNextJob(ctx, ME);
      expect(await one(`SELECT status FROM coreguard.jobs WHERE id = ${id}`)).toBe(expected);
    }
    await admin.unsafe(`UPDATE coreguard.jobs SET payload = '{}'`);
    expect((await freshnessFindings(ctx)).p05.findings.map((f) => f.subject.kind)).toContain('dead_job');
  });

  it('a job left running by an earlier boot runs again, but a running job of this boot does not', async () => {
    const mine = await enqueue(ctx.writer, 'retention');
    await claim(ctx.writer, ME);
    const lost = await enqueue(ctx.writer, 'retention');
    await claim(ctx.writer, 'coreguard:earlier-boot');
    await admin.unsafe(`UPDATE coreguard.jobs SET locked_at = now() - interval '10 minutes'`);
    expect(await reclaimLost(ctx.writer, 'coreguard', ME, [mine])).toBe(1);
    expect(await one(`SELECT status FROM coreguard.jobs WHERE id = ${lost}`)).toBe('failed');
    expect(await reclaimLost(ctx.writer, 'coreguard', ME, [])).toBe(1);
  });

  it('when the books cannot be read, the company is check_failed and no finding changes', async () => {
    await billDue(50, 450);
    try {
      await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'full' });
      await drain();
      const before = await one(`SELECT md5(string_agg(f::text, '' ORDER BY id)) FROM coreguard.findings f`);
      const broken: Ctx = { ...ctx, monitor: openPool(url('cg_test_monitor').replace(PASSWORD, 'wrong'), 1, 'x') };
      await enqueue(ctx.writer, 'sentinel-tenant', { runId: await one(`SELECT id FROM coreguard.runs`), tenantId: c.tenant, checks: 'full' });
      await admin.unsafe(`DELETE FROM coreguard.tenant_runs; UPDATE coreguard.jobs SET attempts = 2 WHERE status = 'queued'`);
      await runNextJob(broken, ME);
      await broken.monitor.end({ timeout: 1 });
      expect(await one(`SELECT status || ':' || checks_run FROM coreguard.tenant_runs`)).toBe('check_failed:0');
      expect(await one(`SELECT md5(string_agg(f::text, '' ORDER BY id)) FROM coreguard.findings f`)).toBe(before);
    } finally {
      await billDue(0, 500);
    }
  });

  it('freshness: a new company gets its first check; a company unchecked for 26 h is a finding that resolves itself', async () => {
    await freshness(ctx);
    expect(await one(`SELECT count(*)::int FROM coreguard.findings`)).toBe(0);
    await drain();
    expect(await one(`SELECT status FROM coreguard.tenant_runs`)).toBe('green');
    await admin.unsafe(`UPDATE coreguard.tenant_runs SET finished_at = now() - interval '27 hours'`);
    await freshness(ctx);
    expect(await one(`SELECT check_id || ':' || severity || ':' || status FROM coreguard.findings`)).toBe('CG-P05:high:open');
    await admin.unsafe(`UPDATE coreguard.tenant_runs SET finished_at = now()`);
    await freshness(ctx);
    expect(await one(`SELECT status FROM coreguard.findings`)).toBe('resolved');
  });

  it('freshness: a silent web app is mailed at once, once, and resolves itself', async () => {
    const mail = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
    const withMail: Ctx = { ...ctx, config: { ...ctx.config, notifyEmails: ['owner@example.test'], resendKey: 'test-key' } };
    const look = async () => {
      await freshness(withMail);
      for (let i = 0; i < 20 && (await runNextJob(withMail, ME)); i += 1);
    };
    try {
      await admin.unsafe(`UPDATE server_monitor_state SET measuring = true;
        INSERT INTO server_minutes(minute, boot, started_at, version, measured) VALUES (now() - interval '6 minutes', 'b', now() - interval '1 day', 'v1', '{}')`);
      await look();
      expect(await one(`SELECT severity || ':' || status FROM coreguard.findings WHERE check_id = 'CG-P06'`)).toBe('critical:open');
      await look();
      expect(mail).toHaveBeenCalledTimes(1);
      expect(String(mail.mock.calls[0]![1]!.body)).toContain('BookOne has not reported its measurements');
      await admin.unsafe(`INSERT INTO server_minutes(minute, boot, started_at, version, measured) VALUES (now(), 'b', now() - interval '1 day', 'v1', '{}')`);
      await look();
      expect(await one(`SELECT status FROM coreguard.findings WHERE check_id = 'CG-P06'`)).toBe('resolved');
      expect(mail).toHaveBeenCalledTimes(1);
    } finally {
      mail.mockRestore();
      await admin.unsafe(`DELETE FROM server_minutes; UPDATE server_monitor_state SET measuring = false`);
    }
  });

  it('five errors in a row for one check become CG-RUNTIME-ERROR', async () => {
    const error = (minutes: number, outcome = 'error') =>
      admin.unsafe(`INSERT INTO coreguard.check_results (run_id, tenant_id, check_id, outcome, recorded_at)
                    VALUES (gen_random_uuid(), '${c.tenant}', 'CG-A01', '${outcome}', now() - interval '${minutes} minutes')`);
    for (const m of [5, 4, 3, 2]) await error(m);
    expect((await freshnessFindings(ctx)).runtime).toEqual([]);
    await error(1);
    expect((await freshnessFindings(ctx)).runtime.map((f) => f.subject)).toEqual([{ kind: 'check_error', checkId: 'CG-A01', tenantId: c.tenant }]);
    await error(0, 'passed');
    expect((await freshnessFindings(ctx)).runtime).toEqual([]);
  });

  it('an expired waiver opens its finding again at the next full sweep; retention keeps open findings', async () => {
    const run = randomUUID();
    await admin.unsafe(`INSERT INTO coreguard.findings (fingerprint, check_id, severity, subject, message, status, waiver_id, waiver_expires, resolved_at, first_seen_run, last_seen_run) VALUES
      ('a', 'CG-X', 'high', '{}', 'm', 'waived', 'CGW-0001', current_date - 2, NULL, '${run}', '${run}'),
      ('b', 'CG-X', 'high', '{}', 'm', 'waived', 'CGW-0002', current_date + 9, NULL, '${run}', '${run}'),
      ('c', 'CG-X', 'high', '{}', 'm', 'resolved', NULL, NULL, now() - interval '401 days', '${run}', '${run}')`);
    await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'full' });
    await enqueue(ctx.writer, 'retention');
    await drain();
    expect(await one(`SELECT string_agg(fingerprint || ':' || status, ',' ORDER BY fingerprint) FROM coreguard.findings`)).toBe('a:open,b:waived');
  });

  it('mails a new critical finding once per hour and never when email is off', async () => {
    const mail = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
    const withMail: Ctx = { ...ctx, config: { ...ctx.config, notifyEmails: ['owner@example.test'], resendKey: 'test-key' } };
    const sweep = async (context: Ctx) => {
      await enqueue(ctx.writer, 'sentinel-sweep', { mode: 'full' });
      for (let i = 0; i < 20 && (await runNextJob(context, ME)); i += 1);
    };
    try {
      await billDue(50, 450);
      await sweep(withMail);
      expect(mail).toHaveBeenCalledTimes(1);
      expect(String(mail.mock.calls[0]![1]!.body)).toContain('Clean company: 2 critical');
      await sweep(withMail);
      expect(mail).toHaveBeenCalledTimes(1);
      await admin.unsafe(`TRUNCATE coreguard.findings`);
      await sweep(withMail);
      expect(await one(`SELECT (run_after > now() + interval '50 minutes') FROM coreguard.jobs WHERE kind = 'notify' ORDER BY id DESC LIMIT 1`)).toBe(true);
      await admin.unsafe(`TRUNCATE coreguard.findings, coreguard.jobs`);
      await sweep(ctx);
      expect(mail).toHaveBeenCalledTimes(1);
    } finally {
      mail.mockRestore();
      await billDue(0, 500);
    }
  });

  it('heartbeat: one row per worker', async () => {
    await beat(ctx, new Date(), null, { lab: 'off' });
    await beat(ctx, new Date(), '7', { lab: 'off' });
    expect(await one(`SELECT worker_id || ':' || current_job || ':' || (info->>'lab') FROM coreguard.heartbeats`)).toBe('coreguard:7:off');
  });

  it('the lab login must be refused by the main database', async () => {
    const lab = url('cg_test_lab');
    await expect(assertLabIsolation(lab, url('cg_test_monitor'))).rejects.toThrow(/can connect to the main database/);
    await admin.unsafe(`REVOKE CONNECT ON DATABASE ${h.databaseName} FROM PUBLIC`);
    await expect(assertLabIsolation(lab, url('cg_test_monitor'))).resolves.toBeUndefined();
    await expect(assertLabIsolation(lab.replace(PASSWORD, 'wrong'), url('cg_test_monitor'))).rejects.toThrow(/expected "permission denied"/);
    await admin.unsafe(`GRANT CONNECT ON DATABASE ${h.databaseName} TO PUBLIC`);
  });
});
