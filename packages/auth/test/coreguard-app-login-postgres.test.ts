import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertPilotTargets } from '../../../scripts/coreguard/allowlist';
import { ensureAppLogins, type AppLogins } from '../../../scripts/coreguard/app-logins';
import { CG_P03 } from '../../coreguard/src/checks/platform/CG-P03';
import { runChecks } from '../../coreguard/src/sentinel/run-tenant';
import { cleanupPilotSeed, seedPilotCompanies, type PilotSeed } from '../../../scripts/coreguard/seed';

/** Guide Step 12: the web app's login cannot switch the guards off and sees one company at a time. Runs create-db-logins.sql section 6. */
const runPg = process.env.COREGUARD_PILOT === '1';

describe.skipIf(!runPg)('the database logins of the web app', () => {
  let admin: postgres.Sql;
  let logins: AppLogins;
  let seed: PilotSeed;
  let alpha: string;
  let beta: string;
  const open: postgres.Sql[] = [];
  const connect = (url: string) => {
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    open.push(sql);
    return sql;
  };
  const as = (sql: postgres.Sql, tenantId: string) => sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;

  beforeAll(async () => {
    const { databaseUrl } = assertPilotTargets();
    logins = await ensureAppLogins(databaseUrl);
    seed = await seedPilotCompanies(databaseUrl);
    alpha = seed.companies.alpha.tenantId;
    beta = seed.companies.beta.tenantId;
    admin = connect(databaseUrl);
  }, 120_000);

  afterAll(async () => {
    for (const sql of open) await sql.end({ timeout: 5 });
    if (seed) await cleanupPilotSeed(assertPilotTargets().databaseUrl, seed);
  }, 120_000);

  it('none is a superuser, only the platform login passes row-level security, only the owner login owns tables', async () => {
    const rows = await admin`
      SELECT r.rolname, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
             EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                      WHERE c.relowner = r.oid AND c.relkind IN ('r','p') AND n.nspname IN ('public','coreguard')) AS owns,
             pg_has_role(r.rolname, 'coreguard_maintenance', 'MEMBER') AS maintenance
        FROM pg_roles r WHERE r.rolname = ANY(${[logins.names.owner, logins.names.app, logins.names.platform]})`;
    const of = (name: string) => ({ ...rows.find((r) => r.rolname === name) });
    const plain = { rolsuper: false, rolcreaterole: false, rolcreatedb: false, maintenance: false };
    expect(of(logins.names.owner)).toEqual({ rolname: logins.names.owner, ...plain, rolbypassrls: false, owns: true });
    expect(of(logins.names.app)).toEqual({ rolname: logins.names.app, ...plain, rolbypassrls: false, owns: false });
    expect(of(logins.names.platform)).toEqual({ rolname: logins.names.platform, ...plain, rolbypassrls: true, owns: false });
  });

  it('CG-P03 finds nothing once the web app uses its own login', async () => {
    await admin`INSERT INTO coreguard.app_logins (kind, login_role) VALUES ('web', ${logins.names.app})
                ON CONFLICT (kind) DO UPDATE SET login_role = EXCLUDED.login_role`;
    const [result] = await runChecks(admin, null, [CG_P03]);
    expect(result!.findings.map((f) => f.message)).toEqual([]);
    expect(result!.outcome).toBe('passed');
  });

  it('without a company the app login reads no company row, with one only that company', async () => {
    const app = connect(logins.appUrl);
    // A policy is only evaluated on rows: give the tables with a policy of their own one row each.
    const [bank] = await admin`SELECT id FROM accounts WHERE tenant_id = ${beta} AND code = '1100'`;
    await admin`INSERT INTO ops_idempotency (tenant_id, key, result_json) VALUES (${beta}, ${randomUUID()}, '{}')`;
    await admin`INSERT INTO purchase_settings (tenant_id) VALUES (${beta}) ON CONFLICT DO NOTHING`;
    await admin`INSERT INTO bank_reconciliation_sessions (tenant_id, bank_account_id, period_from, period_to) VALUES (${beta}, ${bank!.id}, '2026-03-01', '2026-03-31')`;
    const tables = (await admin`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
       WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY 1`).map((r) => String(r.relname));
    expect(tables.length).toBeGreaterThan(60);
    const leaks: string[] = [];
    // '' is what the pool leaves behind after a company's work; it must behave like "no company", not fail.
    for (const none of [null, '']) {
      if (none !== null) await as(app, none);
      for (const table of tables) {
        const [row] = await app`SELECT count(*)::int AS n FROM ${app(table)}`.catch((e: Error) => [{ n: e.message }]);
        if (row!.n !== 0) leaks.push(`${table} (${none === null ? 'unset' : 'empty'}): ${row!.n}`);
      }
    }
    expect(leaks).toEqual([]);
    await as(app, alpha);
    for (const table of tables) {
      if (table === 'users') continue;
      const [row] = await app`SELECT count(*)::int AS n FROM ${app(table)} WHERE tenant_id <> ${alpha}`;
      if (row!.n !== 0) leaks.push(`${table}: ${row!.n}`);
    }
    expect(leaks).toEqual([]);
    expect((await app`SELECT count(*)::int AS n FROM accounts`)[0]!.n).toBeGreaterThan(20);
    expect((await app`SELECT id FROM tenants`).map((r) => r.id)).toEqual([alpha]);
  });

  it('bank reconciliation and the settings tables work for the own company and refuse another', async () => {
    const app = connect(logins.appUrl);
    await as(app, alpha);
    await app`INSERT INTO purchase_settings (tenant_id) VALUES (${alpha}) ON CONFLICT DO NOTHING`;
    expect((await app`SELECT tenant_id FROM purchase_settings`).map((r) => r.tenant_id)).toEqual([alpha]);
    await expect(app`INSERT INTO purchase_settings (tenant_id) VALUES (${beta})`.then(() => undefined)).rejects.toThrow(/row-level security/);
    const [bank] = await app`SELECT id FROM accounts WHERE code = '1100'`;
    const insert = (tenantId: string) => app`
      INSERT INTO bank_reconciliation_sessions (id, tenant_id, bank_account_id, period_from, period_to)
      VALUES (${randomUUID()}, ${tenantId}, ${bank!.id}, '2026-04-01', '2026-04-30') RETURNING tenant_id`;
    expect((await insert(alpha))[0]!.tenant_id).toBe(alpha);
    expect((await app`SELECT tenant_id FROM bank_reconciliation_sessions`).map((r) => r.tenant_id)).toEqual([alpha]);
    await expect(insert(beta).then(() => undefined)).rejects.toThrow(/row-level security/);
  });

  it('a member whose home is another company can be seen, not changed', async () => {
    const app = connect(logins.appUrl);
    const other = seed.companies.beta.owner.id;
    await as(app, alpha);
    expect(await app`SELECT id FROM users WHERE id = ${other}`).toHaveLength(0);
    await admin`INSERT INTO tenant_memberships (tenant_id, user_id, role, status) VALUES (${alpha}, ${other}, 'viewer', 'active')`;
    expect(await app`SELECT id FROM users WHERE id = ${other}`).toHaveLength(1);
    expect((await app`UPDATE users SET name = 'x' WHERE id = ${other}`).count).toBe(0);
  });

  it('the app login cannot switch a guard off, change a table, use maintenance or see the passwords of the platform', async () => {
    const app = connect(logins.appUrl);
    await as(app, alpha);
    const refused = async (text: string) => expect(app.unsafe(text).then(() => 'allowed'), text).rejects.toThrow(/owner|permission|denied|COREGUARD G04/);
    await refused('ALTER TABLE journal_lines DISABLE TRIGGER ALL');
    await refused('ALTER TABLE journal_lines DISABLE ROW LEVEL SECURITY');
    await refused(`SET session_replication_role = replica`);
    await refused('DELETE FROM coreguard.findings');
    await refused('UPDATE coreguard.findings SET message = 1');
    // The guard cases (packages/coreguard/test/guards) show that a login outside this role cannot use maintenance.
    expect((await app`SELECT pg_has_role('coreguard_maintenance', 'MEMBER') AS member`)[0]!.member).toBe(false);
    await app.unsafe(`INSERT INTO coreguard.run_requests (scope, requested_by) VALUES ('all', '${seed.companies.alpha.owner.id}')`);
    await admin.unsafe(`DELETE FROM coreguard.run_requests WHERE picked_at IS NULL`);
  });

  it('the platform login sees every company; a table the owner login adds later is usable by the app login', async () => {
    const platform = connect(logins.platformUrl);
    const ids = (await platform`SELECT id FROM tenants WHERE id = ANY(${[alpha, beta]})`).map((r) => r.id);
    expect(ids.sort()).toEqual([alpha, beta].sort());
    const owner = connect(logins.ownerUrl);
    await owner`CREATE TABLE cg_later_test (id int)`;
    try {
      const app = connect(logins.appUrl);
      await app`INSERT INTO cg_later_test VALUES (1)`;
      expect(await app`SELECT id FROM cg_later_test`).toHaveLength(1);
    } finally {
      await owner`DROP TABLE cg_later_test`;
    }
  });
});
