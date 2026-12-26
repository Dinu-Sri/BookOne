import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertPilotTargets } from '../../../scripts/coreguard/allowlist';
import { addTime, emptyTally, percentile, routeMatcher, type ServerValues } from '../../../apps/web/src/lib/server-measure';

vi.mock('server-only', () => ({}));

/** Control Room → Server against a real database (docs/SERVER_MONITORING_DESIGN.md section 9, migration 122). */
const on = process.env.COREGUARD_PILOT === '1';

describe.skipIf(!on)('server monitoring on Postgres', () => {
  let sql: ReturnType<typeof postgres>;
  let monitor: typeof import('../../../apps/web/src/lib/server-monitor');
  let status: typeof import('../../../apps/web/src/lib/server-status');
  let operator = '';
  const NOW = Math.floor(Date.now() / 60_000);
  const clear = () => sql`DELETE FROM server_minutes`.then(() => sql`DELETE FROM server_hours`).then(() => sql`DELETE FROM server_route_hours`).then(() => sql`DELETE FROM server_warnings`).then(() => sql`DELETE FROM server_check_settings`);

  beforeAll(async () => {
    const url = assertPilotTargets().databaseUrl;
    process.env.NOTIFY_BACKGROUND = 'off';
    sql = postgres(url, { max: 1, onnotice: () => {} });
    // As in the running app: Drizzle on the same connection changes how values are sent and read.
    (await import('@bookone/db')).platformDb();
    monitor = await import('../../../apps/web/src/lib/server-monitor');
    status = await import('../../../apps/web/src/lib/server-status');
  }, 90_000);
  beforeEach(async () => {
    // Sent messages are never deleted, so every case has its own address.
    operator = `server-${randomUUID()}@example.test`;
    vi.stubEnv('PLATFORM_ADMIN_EMAIL', operator);
    await clear();
  });
  afterAll(async () => {
    await clear();
    vi.unstubAllEnvs();
    await sql.end();
    await (await import('@bookone/db')).closePlatformDb();
  });

  const minute = (at: number, server: ServerValues = {}, boot = 'a') =>
    monitor.writeMinute({ minute: at, measured: { groups: {}, server: { core: 5, wait: 1, conn: 1, connMax: 10, connWait: 0, db: 1, cpu: 5, ram: 20, disk: 20, ...server } }, routes: [] }, { boot, startedAt: (NOW - 1000) * 60_000, version: 'v1' });
  const mails = () => sql`SELECT subject FROM notification_outbox WHERE template = 'server_warning' AND recipient_email = ${operator} ORDER BY created_at`;

  it('1,000 requests of known times come back with the right count and times, and no address is stored', async () => {
    const run = { groups: {}, routes: new Map() };
    const match = routeMatcher(['/sales/invoices/[id]', '/i/[token]', '/reports']);
    const times = Array.from({ length: 1000 }, (_, i) => 15 + ((i * 6007) % 1000) ** 2 / 300);
    times.forEach((ms, i) => monitor.count(run, match, { method: 'GET', url: i % 2 ? `/i/s3cr3t-${i}?q=silva` : `/sales/invoices/${i}-uuid`, header: () => undefined }, i < 7 ? 500 : 200, true, ms));
    const at = Math.floor(NOW / 60) * 60 - 30;
    await monitor.writeMinute({ minute: at, measured: { groups: run.groups, server: {} }, routes: [...run.routes.values()] }, { boot: 'a', startedAt: 0, version: 'v1' });
    // The same minute of a second web copy adds up; the same minute written twice does not.
    for (let i = 0; i < 2; i += 1) await monitor.writeMinute({ minute: at, measured: { groups: run.groups, server: {} }, routes: [...run.routes.values()] }, { boot: 'b', startedAt: 0, version: 'v1' });
    await monitor.rollUpHours();
    await monitor.rollUpHours();

    const [hour] = await sql`SELECT minutes, measured FROM server_hours`;
    const page = (hour!.measured as { groups: { page: { n: number; failed: number; steps: number[] } } }).groups.page;
    expect([hour!.minutes, page.n, page.failed]).toEqual([1, 2000, 14]);
    const sorted = [...times].sort((a, b) => a - b);
    for (const p of [0.5, 0.95, 0.99]) expect(Math.abs(percentile(page.steps, p)! / sorted[Math.ceil(p * 1000) - 1]! - 1)).toBeLessThan(0.135);
    const routes = await sql`SELECT route, sum(requests)::int AS n FROM server_route_hours GROUP BY 1 ORDER BY 1`;
    expect(routes.map((r) => [r.route, r.n])).toEqual([['/i/[token]', 1000], ['/sales/invoices/[id]', 1000]]);
    const [text] = await sql`SELECT (SELECT string_agg(m::text, '') FROM server_minutes m) || (SELECT string_agg(r::text, '') FROM server_route_hours r) || (SELECT string_agg(h::text, '') FROM server_hours h) AS t`;
    expect(String(text!.t)).not.toMatch(/s3cr3t|silva|uuid/);
    // An hour that a late minute reaches is added up again.
    await minute(at + 1);
    await monitor.rollUpHours();
    expect((await sql`SELECT minutes FROM server_hours`)[0]!.minutes).toBe(2);
  });

  it('several checks in "act now" make one email, repeated after a day, and one when it is over', async () => {
    const full = { core: 95, wait: 900, cpu: 95 };
    for (let i = 20; i > 0; i -= 1) await minute(NOW - i, full);
    const look = (at: number) => status.lookForWarnings((NOW - 1000) * 60_000, at);
    await look(NOW);
    expect(await mails()).toHaveLength(0); // It waits five minutes for the others.
    for (let i = 0; i <= 6; i += 1) {
      await minute(NOW + i, full);
      await Promise.all([look(NOW + i), look(NOW + i)]); // Two web copies.
    }
    let sent = await mails();
    expect(sent.map((m) => m.subject)).toEqual(['BookOne server: act now, BookOne’s processor core, All processors, Waiting for the core']);
    expect(await sql`SELECT 1 FROM server_warnings WHERE ended_at IS NULL`).toHaveLength(3);

    await sql`UPDATE server_warnings SET emailed_at = emailed_at - interval '25 hours'`;
    await minute(NOW + 7, full);
    await look(NOW + 7);
    await minute(NOW + 8, full);
    await look(NOW + 8);
    expect((await mails()).filter((m) => String(m.subject).includes('still act now'))).toHaveLength(3);

    for (let i = 9; i < 25; i += 1) {
      await minute(NOW + i);
      await look(NOW + i);
    }
    sent = await mails();
    expect(sent.filter((m) => String(m.subject).includes('over'))).toHaveLength(1);
    expect(sent).toHaveLength(5);
    expect(await sql`SELECT 1 FROM server_warnings WHERE ended_at IS NULL`).toHaveLength(0);
  });

  it('"watch" is written and not mailed; nothing is mailed in the first minutes after a start', async () => {
    for (let i = 15; i >= 0; i -= 1) await minute(NOW - i, { core: 70 });
    await status.lookForWarnings((NOW - 1000) * 60_000, NOW);
    expect((await sql`SELECT check_id, state, emailed_at FROM server_warnings`).map((w) => ({ ...w }))).toEqual([{ check_id: 'core', state: 'watch', emailed_at: null }]);
    for (let i = 1; i <= 16; i += 1) {
      await minute(NOW + i, { core: 95 });
      await status.lookForWarnings((NOW + 14) * 60_000, NOW + i);
    }
    expect(await mails()).toHaveLength(0);
  });

  it('limits: checked, changed, back to the usual; the page reads all of it', async () => {
    await expect(status.saveLimit('core', { watch: 90, act: 80, lasts: 5 }, 'x')).rejects.toThrow(/above/);
    await expect(status.saveLimit('core', { watch: 50, act: 180, lasts: 5 }, 'x')).rejects.toThrow(/between/);
    await expect(status.saveLimit('arrives', { watch: 1, act: 2, lasts: 5 }, 'x')).rejects.toThrow(/Choose/);
    await status.saveLimit('core', { watch: 50, act: 60, lasts: 5 }, 'x');
    const t = emptyTally();
    for (let i = 0; i < 300; i += 1) addTime(t, 100, false, false);
    await monitor.writeMinute({ minute: NOW - 1, measured: { groups: { page: t }, server: { core: 55 } }, routes: [{ ...t, route: '/reports', kind: 'page' }] }, { boot: 'a', startedAt: (NOW - 9) * 60_000, version: 'v1' });
    for (const period of ['hour', 'day', 'week', 'month', 'year'] as const) {
      const page = await status.serverPage(period);
      expect(page.limits.find((l) => l.id === 'core')).toMatchObject({ watch: 50, changed: true });
      expect(page.checks).toHaveLength(13);
      expect(page.routes.map((r) => [r.route, r.requests, Math.round(r.share)])).toEqual([['/reports', 300, 100]]);
      expect(page.copies).toBe(1);
    }
    await status.saveLimit('core', null, 'x');
    expect((await status.readLimits()).core.watch).toBe(60);
    await expect(status.saveWarningEmails('a@b.test, nonsense')).rejects.toThrow(/nonsense/);
  });

  it('old rows go, new ones stay', async () => {
    await minute(NOW - 15 * 1440);
    await minute(NOW);
    await monitor.cleanUp();
    expect(await sql`SELECT 1 FROM server_minutes`).toHaveLength(1);
  });

  it('the login of company work reads none of it', async () => {
    const [role] = await sql`SELECT 1 FROM pg_roles WHERE rolname = 'bookone_app'`;
    await minute(NOW);
    const [state] = await sql`SELECT bool_and(relrowsecurity) AS closed, count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname LIKE 'server\_%'`;
    expect(state).toEqual({ closed: true, n: 6 });
    if (role) expect((await sql`SELECT has_table_privilege('bookone_app', 'server_minutes', 'SELECT') AS can`)[0]!.can).toBe(false);
  });
});
