/**
 * Control Room → Server on the real app (docs/SERVER_MONITORING_DESIGN.md, migration 122, check CG-P06): the running web app measures
 * itself, the page says what a full processor core means and what to do, and only an operator sees it. The last day is written here,
 * because a test cannot wait for one.
 */
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { login } from './login';
import { answer, checkLayout, open, toast, TOAST } from './partner-e2e';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const viewer = { email: env('COREGUARD_BROWSER_VIEWER_EMAIL'), password: env('COREGUARD_BROWSER_VIEWER_PASSWORD') };
const databaseUrl = env('COREGUARD_ADMIN_DATABASE_URL') || env('DATABASE_URL');
const HOME = '/control-room/server';
const BOOT = 'e2e-server';

test.skip(!owner.email || !viewer.email || !databaseUrl, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let role = '';
const clean = async () => {
  await sql`DELETE FROM server_minutes WHERE boot = ${BOOT}`;
  await sql`DELETE FROM server_route_hours WHERE route IN ('/reports', '/sales/invoices/[id]')`;
  await sql`DELETE FROM server_warnings`;
  await sql`DELETE FROM server_check_settings`;
  await sql`UPDATE server_monitor_state SET emails = '{}'`;
  await sql`DELETE FROM server_hours`;
};

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  role = (await sql<{ role: string }[]>`SELECT role FROM users WHERE email = ${owner.email}`)[0]!.role;
  await clean();
});
test.afterAll(async () => {
  await clean();
  await sql`UPDATE users SET role = ${role} WHERE email = ${owner.email}`;
  await sql`DELETE FROM auth_user_mfa WHERE user_id IN (SELECT id FROM auth_users WHERE lower(email) = ${owner.email.toLowerCase()})`;
  await sql.end({ timeout: 5 });
});

/** 30 requests a minute, most of them at step 18 (about 200 ms) and one at step 30; the core is full in the last 20 minutes. */
const plantDay = () => sql`
  INSERT INTO server_minutes (minute, boot, started_at, version, measured)
  SELECT date_trunc('minute', now()) - i * interval '1 minute', ${BOOT}, now() - interval '3 days', CASE WHEN i > 300 THEN 'v1.0.0' ELSE 'v1.1.0' END,
         jsonb_build_object('groups', jsonb_build_object('page', jsonb_build_object('n', 30, 'failed', 0, 'left', 0, 'ms', 7000, 'max', 1300,
              'steps', (SELECT jsonb_agg(CASE x WHEN 18 THEN 29 WHEN 30 THEN 1 ELSE 0 END ORDER BY x) FROM generate_series(1, 30) x))),
           'server', jsonb_build_object('core', CASE WHEN i < 20 THEN 96 ELSE 20 + 10 * sin(i / 60.0) END, 'wait', CASE WHEN i < 20 THEN 700 ELSE 4 END, 'cpu', 30, 'ram', 45, 'mem', 900, 'memMax', 2560,
              'disk', 41, 'diskFreeMb', 48000, 'dbMb', 310, 'conn', 2, 'connMax', 10, 'connWait', 0, 'db', 1.4))
    FROM generate_series(0, 1439) AS i`;

test('Server: measures itself, says what to do, and is for operators only', async ({ page, browser }) => {
  test.setTimeout(420_000);
  // An uptime service without a sign-in gets one word.
  const health = await page.request.get('/healthz', { maxRedirects: 0 });
  expect([health.status(), await health.text()]).toEqual([200, 'ok']);

  // Not for a company's people: not the page, and not in the menu.
  const other = await (await browser.newContext({ baseURL: new URL(test.info().project.use.baseURL!).origin })).newPage();
  await login(other, viewer.email, viewer.password);
  await open(other, HOME);
  expect(new URL(other.url()).pathname).toBe('/');

  await sql`UPDATE users SET role = 'super_admin' WHERE email = ${owner.email}`;
  // The app has measured itself through the other specs: on a busy computer those minutes are bad for their own reasons, and the page says so.
  await sql`DELETE FROM server_minutes`;
  await plantDay();
  await sql`INSERT INTO server_route_hours (hour, route, kind, requests, failed, total_ms, max_ms, steps)
            VALUES (date_trunc('hour', now()), '/reports', 'page', 400, 2, 9000000, 4000, array_fill(10, ARRAY[40])), (date_trunc('hour', now()), '/sales/invoices/[id]', 'page', 900, 0, 200000, 700, array_fill(22, ARRAY[40]))`;
  await sql`INSERT INTO server_warnings (check_id, state, started_at, ended_at, peak, version) VALUES ('p99', 'watch', now() - interval '3 days', now() - interval '3 days' + interval '40 minutes', 2600, 'v1.0.0')`;
  await login(page, owner.email, owner.password);
  await open(page, HOME);

  // The answer at the top and the checks, those that need attention first.
  const top = page.getByRole('status', { name: 'Do I need to scale?' });
  await expect(top).toContainText('Scale now');
  await expect(top).toContainText('Add a second web copy');
  const checks = page.getByRole('region', { name: 'Checks' });
  const core = checks.getByRole('row').filter({ hasText: 'BookOne’s processor core' }).first();
  await expect(core).toContainText('Act now');
  await expect(core).toContainText('A bigger server with the same core speed will not help');
  await expect(checks.locator('tbody > tr')).toHaveCount(13);
  await page.getByRole('button', { name: 'Details of BookOne’s processor core' }).click();
  await expect(checks.getByRole('img', { name: /last 24 hours/ })).toBeVisible();
  await expect(checks).toContainText('Plan a second web copy (scaling guide, step 3).');
  await checkLayout(page, 'server-checks');

  await page.getByRole('tab', { name: 'Traffic' }).click();
  await expect(page.getByRole('img', { name: /^Time for an answer/ })).toBeVisible();
  await page.getByRole('img', { name: /^Requests per second/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.srv-tip')).toContainText('Requests per second');
  await checkLayout(page, 'server-traffic');
  await page.getByRole('combobox', { name: 'Period', exact: true }).click();
  await page.getByRole('option', { name: 'Last hour' }).click();
  await page.waitForURL(/period=hour/, TOAST);
  await expect(page.getByRole('tab', { name: 'Traffic' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('tab', { name: 'Slowest pages' }).click();
  const slow = page.getByRole('region', { name: 'Slowest pages' });
  await expect(slow.locator('tbody tr').first()).toContainText('/reports', TOAST);
  await slow.getByRole('button', { name: 'Requests' }).click();
  await expect(slow.locator('th[aria-sort="descending"]')).toHaveText('Requests');
  await checkLayout(page, 'server-pages');

  await page.getByRole('tab', { name: 'Server', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Database connections in use' })).toContainText('of 10');
  await checkLayout(page, 'server-server');

  await page.getByRole('tab', { name: /^Warnings/ }).click();
  await page.getByRole('button', { name: /^Note for Slowest 1%/ }).last().click();
  await answer(page, 'The report page was fixed in v1.1.0.', 'Save');
  await expect(toast(page)).toContainText('Saved', TOAST);
  await expect(page.getByRole('region', { name: 'Warnings' })).toContainText('The report page was fixed', TOAST);
  await checkLayout(page, 'server-warnings');

  await page.getByRole('tab', { name: 'Settings' }).click();
  const limit = page.getByRole('form', { name: 'Disk' });
  await limit.getByLabel('Watch above (%)').fill('90');
  await limit.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toContainText(/must be above/, TOAST);
  await limit.getByLabel('Watch above (%)').fill('60');
  await limit.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toContainText('It counts from the next minute', TOAST);
  expect((await sql`SELECT watch::float8 AS watch FROM server_check_settings WHERE check_id = 'disk'`)[0]!.watch).toBe(60);
  await expect(limit.getByRole('button', { name: 'Usual' })).toBeEnabled(TOAST);
  const emails = page.getByRole('form', { name: 'Emails' });
  await emails.getByLabel('Email addresses').fill(owner.email);
  await emails.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toHaveText(/Saved\.$/, TOAST);
  await emails.getByRole('button', { name: 'Send a test email' }).click();
  await expect(toast(page)).toContainText(/test email is on its way|No email was sent/, TOAST);
  await checkLayout(page, 'server-settings');
  expect(await sql`SELECT 1 FROM platform_audit_events WHERE action = 'server.limit.saved' AND created_at > now() - interval '10 minutes'`).not.toHaveLength(0);

  // An operator looks from a phone: nothing sticks out, in no tab.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of [/^Checks/, 'Traffic', 'Slowest pages', /^Warnings/, 'Settings']) {
    await page.getByRole('tab', { name: tab }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath(`server-phone-${String(tab).replace(/\W/g, '')}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator('.srv-checks td, .srv-answer, .srv-chart').evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).length)).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The web app of this test measures itself: its own minutes arrive, with page patterns only.
  await expect(async () => {
    expect(await sql`SELECT 1 FROM server_minutes WHERE boot <> ${BOOT} AND minute > now() - interval '3 minutes' AND (measured->'server'->>'core') IS NOT NULL`).not.toHaveLength(0);
    expect(await sql`SELECT 1 FROM server_route_hours WHERE route = '/control-room/server' AND kind = 'page'`).not.toHaveLength(0);
  }).toPass({ timeout: 100_000, intervals: [5000] });
  expect(await sql`SELECT route FROM server_route_hours WHERE route ~ '[0-9a-f]{8}-|[?@]'`).toHaveLength(0);
});
