/** Control Room → Health check on the real app (guide Step 5). The worker is played by its own database functions. */
import { addDays, sriLankaToday } from '../src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { login } from './login';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const viewer = { email: env('COREGUARD_BROWSER_VIEWER_EMAIL'), password: env('COREGUARD_BROWSER_VIEWER_PASSWORD') };
const tenantId = env('COREGUARD_BROWSER_TENANT_A');
const databaseUrl = env('COREGUARD_ADMIN_DATABASE_URL') || env('DATABASE_URL');
const waiverFile = path.resolve(__dirname, '../../../docs/coreguard/waivers/CGW-9999.md');
const HOME = '/control-room/health-check';

test.skip(!owner.email || !viewer.email || !databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let role = '';
const runIds: string[] = [];

/** One complete check of the company, recorded the way the worker records it. */
async function recordCheck(findings: object[]) {
  const runId = randomUUID();
  runIds.push(runId);
  await sql`INSERT INTO coreguard.runs (id, kind, trigger, product_version, product_sha, coreguard_version, ruleset_hash, status, finished_at)
            VALUES (${runId}, 'sentinel_tenant', 'request', '0', 'e2e', '0', '0', 'finished', now())`;
  await sql`SELECT coreguard.record_check_result(${runId}, ${tenantId}, 'CG-A02', ${findings.length ? 'violations' : 'passed'}, NULL, ${JSON.stringify(findings)}::text::jsonb)`;
  await sql`INSERT INTO coreguard.tenant_runs (run_id, tenant_id, status, checks_run, finished_at)
            SELECT ${runId}, ${tenantId}, coreguard.tenant_status(${tenantId}, ${runId}), 1, now()`;
}

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const [user] = await sql<{ role: string }[]>`SELECT role FROM users WHERE email = ${owner.email}`;
  role = user!.role;
});
test.afterAll(async () => {
  rmSync(waiverFile, { force: true });
  await sql`UPDATE users SET role = ${role} WHERE email = ${owner.email}`;
  // The login helper set up two-factor sign-in for the operator; remove it so the next run starts the same way.
  await sql`DELETE FROM auth_user_mfa WHERE user_id IN (SELECT id FROM auth_users WHERE lower(email) = ${owner.email.toLowerCase()})`;
  await sql`DELETE FROM platform_audit_events WHERE target_tenant_id = ${tenantId} AND action LIKE 'coreguard.%'`;
  await sql`DELETE FROM coreguard.findings WHERE tenant_id = ${tenantId} AND check_id = 'CG-A02'`;
  await sql`DELETE FROM coreguard.run_requests WHERE tenant_id = ${tenantId}`;
  await sql`DELETE FROM coreguard.check_results WHERE run_id = ANY(${runIds})`;
  await sql`DELETE FROM coreguard.tenant_runs WHERE run_id = ANY(${runIds})`;
  await sql`DELETE FROM coreguard.runs WHERE id = ANY(${runIds})`;
  await sql.end({ timeout: 5 });
});

test('a person who is not a super admin is sent home from every Health check page', async ({ page }) => {
  await login(page, viewer.email, viewer.password);
  for (const path of [HOME, `${HOME}/companies/${tenantId}`, `${HOME}/findings/${randomUUID()}`]) {
    await page.goto(path);
    expect(new URL(page.url()).pathname).not.toContain('/control-room');
    await expect(page.getByRole('heading', { name: 'Health check' })).toHaveCount(0);
  }
});

test('a super admin follows a finding: red, acknowledged and still red, rechecked, resolved; then a waiver', async ({ page }) => {
  await sql`UPDATE users SET role = 'super_admin' WHERE email = ${owner.email}`;
  await recordCheck([
    { fp: `e2e-${tenantId}`, revision: 1, severity: 'critical', difference_cents: 5000, subject: { control: 'ap' }, message: 'AP control LKR 500.00 ≠ open supplier documents LKR 450.00.' },
  ]);
  await login(page, owner.email, owner.password);
  await page.goto(HOME);
  await expect(page.getByTestId('cg-overall')).toHaveText('Books disagree');
  const row = page.getByRole('row').filter({ has: page.locator(`a[href$="${tenantId}"]`) });
  await expect(row).toContainText('Books disagree');
  await page.getByRole('tab', { name: /Database guards/ }).click();
  await expect(page.getByRole('region', { name: 'Database guards' })).toContainText('All in place');
  await page.getByRole('tab', { name: /Companies/ }).click();

  await row.getByRole('link').click();
  await expect(page.getByRole('region', { name: 'Customers, suppliers and assets' })).toContainText('LKR 50.00');
  await page.getByRole('region', { name: 'Customers, suppliers and assets' }).getByRole('link').click();

  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.getByText('Write who is looking at it, or what you found.').first()).toBeVisible();
  await page.getByLabel('Note').fill('Checking the supplier bill');
  await page.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(page.getByRole('heading', { name: /^Being handled by / })).toBeVisible();

  await page.getByRole('button', { name: 'Recheck now' }).click();
  await expect(page.getByText('Check waiting to start')).toBeVisible();
  const requests = await sql`SELECT scope FROM coreguard.run_requests WHERE tenant_id = ${tenantId} AND picked_at IS NULL`;
  expect(requests.map((r) => r.scope)).toEqual(['tenant']);

  await page.goto(`${HOME}/companies/${tenantId}`);
  await expect(page.getByTestId('cg-company-status')).toContainText('Books disagree');
  await sql`UPDATE coreguard.run_requests SET picked_at = now() WHERE tenant_id = ${tenantId}`;
  await recordCheck([]);
  await page.reload();
  await expect(page.getByTestId('cg-company-status')).toContainText('Books OK');
  await expect(page.getByText('Resolved in the last 30 days')).toBeVisible();

  // Only an owner-approved waiver file turns a finding into a known gap. Same session: sign-ins are rate limited.
  await recordCheck([
    { fp: `e2e-waiver-${tenantId}`, revision: 1, severity: 'critical', difference_cents: 100, subject: { control: 'ap' }, message: 'AP control LKR 2.00 ≠ open supplier documents LKR 1.00.' },
  ]);
  const [finding] = await sql`SELECT id FROM coreguard.findings WHERE fingerprint = ${`e2e-waiver-${tenantId}`} AND status = 'open'`;
  await page.goto(`${HOME}/findings/${finding!.id}`);
  await expect(page.getByRole('heading', { name: 'What was found' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link waiver' })).toHaveCount(0);

  const day = (offset: number) => addDays(sriLankaToday(), offset);
  writeFileSync(waiverFile, `- **Applies to:** CG-A02
- **Reason:** browser test
- **Approved by:** Test Owner, ${day(-1)}
- **Expires:** ${day(10)}
`);
  await page.reload();
  await page.getByRole('button', { name: 'Link waiver' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Link waiver' }).click();
  await expect(page.getByText(`Known gap — waived until ${day(10)}`)).toBeVisible();
  await page.goto(`${HOME}/companies/${tenantId}`);
  await expect(page.getByTestId('cg-company-status')).toContainText('Known gaps');
});
