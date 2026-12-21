/**
 * Access grants on the real app (v2.85.0, migration 106, guard G27; docs/PARTNER_PROGRAMME_DESIGN.md section 8): the
 * owner gives a partner access on Company → Access; the partner opens the books from Hub → Clients and works under the
 * banner, without the subscription or Company → Access; the access log records it; the owner revokes and the partner
 * is back in its own company on its next click; the partner asks again and the owner approves. Pilot Alpha is the client.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import postgres from 'postgres';
import { encryptSecret, mfaKeys, newTotpSecret } from '../../../packages/auth/src/totp';
import { encryptField, hashField, partnerDataKeys } from '../../../packages/partners/src/crypto';
import { login, rememberAuthenticator } from './login';
import { answer, checkLayout, open, toast, TOAST } from './partner-e2e';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const tenantId = env('COREGUARD_BROWSER_TENANT_A');
const databaseUrl = env('COREGUARD_ADMIN_DATABASE_URL') || env('DATABASE_URL');

test.skip(!owner.email || !databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const name = `E2E Accountants ${partnerId.slice(0, 6)}`;
const agent = { email: `agent-${tag}@bookone.test`, password: `Agent-${tag}-e2e!`, authId: randomUUID() };

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
});
test.afterAll(async () => {
  // Whatever the test left open ends here; the grants and the log go with the pilot company.
  const [me] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${owner.email}`;
  await sql`UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = ${me!.id}, end_reason = 'E2E done'
             WHERE partner_id = ${partnerId} AND status = 'active'`;
  await sql`UPDATE access_grants SET status = 'declined', decided_by = ${me!.id}, decided_at = now(), decline_reason = 'E2E done'
             WHERE partner_id = ${partnerId} AND status = 'requested'`;
  await sql.end({ timeout: 5 });
});

/** An active partner firm whose owner (the agent here) has an authenticator. */
async function makePartner() {
  await sql`INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${agent.authId}, 'E2E Agent', ${agent.email}, TRUE, now(), now())`;
  await sql`INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
            VALUES (${randomUUID()}, ${agent.authId}, ${agent.authId}, 'credential', ${await hashPassword(agent.password)}, now(), now())`;
  const secret = newTotpSecret();
  const mfa = randomUUID();
  await sql`INSERT INTO auth_user_mfa (id, user_id, secret_enc) VALUES (${mfa}, ${agent.authId}, ${encryptSecret(secret, agent.authId, mfaKeys().encryption)})`;
  await sql`UPDATE auth_user_mfa SET status = 'active', enabled_at = now() WHERE id = ${mfa}`;
  rememberAuthenticator(agent.email, secret);
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${name}, ${encryptField(nic, 'nic', partnerId, keys.encryption)}, ${hashField(nic, 'nic', keys.hashing)},
                     ${agent.email}, '0771234567', 'Colombo 03', ${agent.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${agent.authId}, ${agent.email}, 'owner', ${agent.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${agent.authId} FROM programme_terms t
              WHERE t.role = 'partner' AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
  });
}

/** Chooses an option of a SelectField inside a region. */
async function choose(page: Page, region: string, label: string, option: RegExp) {
  await page.getByRole('region', { name: region }).getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option }).first().click();
}

test('give access, open the books, the log, revoke, ask and approve', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await makePartner();
  const [company] = await sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${tenantId}`;
  await login(page, owner.email, owner.password);

  // 1. The owner finds the partner by its email and gives it access as Viewer for 30 days.
  await open(page, '/company/access');
  const give = page.getByRole('region', { name: 'Give a partner access' });
  await give.getByLabel("Partner's email or referral code").fill(agent.email);
  await give.getByRole('button', { name: 'Find' }).click();
  await expect(give.getByText(name)).toBeVisible(TOAST);
  await choose(page, 'Give a partner access', 'Job', /^Viewer/);
  await give.getByLabel('Note (optional)').fill('Monthly bookkeeping');
  await give.getByRole('button', { name: 'Give access' }).click();
  await expect(toast(page)).toContainText(/Access given/, TOAST);
  const who = page.getByRole('region', { name: 'Who can see your books' });
  await expect(who.getByRole('row', { name: new RegExp(name) })).toContainText('Active');
  await checkLayout(page, 'company-access');

  // 2. The partner opens the books from the Hub: the banner, and no subscription or Company → Access.
  const hub = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const partnerPage = await hub.newPage();
  await login(partnerPage, agent.email, agent.password);
  await open(partnerPage, '/hub/clients');
  const row = partnerPage.getByRole('row', { name: new RegExp(company!.name) });
  await expect(row).toContainText('Viewer');
  await checkLayout(partnerPage, 'hub-clients');
  await row.getByRole('button', { name: 'Open books' }).click();
  await partnerPage.waitForURL((u) => !u.pathname.startsWith('/hub'), { timeout: 30_000 });
  await partnerPage.waitForLoadState('networkidle');
  const banner = partnerPage.locator('.access-banner.is-external');
  await expect(banner).toContainText(`You are in ${company!.name}'s books as ${name}`);
  await expect(banner).toContainText('Everything you do is recorded');
  await checkLayout(partnerPage, 'external-banner');
  // Both send a partner's person away (to the first screen its job opens).
  await open(partnerPage, '/company/subscription');
  await expect(partnerPage).not.toHaveURL(/\/company\/subscription/);
  await open(partnerPage, '/company/access');
  await expect(partnerPage).not.toHaveURL(/\/company\/access/);

  // 3. The access log shows the pages the partner opened.
  await open(page, '/company/access');
  await page.getByRole('tab', { name: 'Access log' }).click();
  const log = page.getByRole('region', { name: 'Access log' });
  await expect(log.getByRole('row').filter({ hasText: name }).first()).toContainText('Opened');
  await checkLayout(page, 'company-access-log');

  // 4. The owner revokes: on its next click the partner is back in its own company.
  await page.getByRole('tab', { name: 'Access', exact: true }).click();
  await who.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Revoke' }).click();
  await answer(page, 'Year end done', 'Revoke');
  await expect(toast(page)).toContainText(/Revoked/, TOAST);
  await open(partnerPage, '/');
  await expect(partnerPage.locator('.access-banner', { hasText: 'has ended' })).toContainText(`Your access to ${company!.name} has ended`);
  await expect(partnerPage.locator('.access-banner.is-external')).toHaveCount(0);
  // A partner with no books of its own lands on the setup page, with the notice and a way back to the Hub.
  await checkLayout(partnerPage, 'access-ended');

  // 5. The partner asks again; the owner approves.
  await open(partnerPage, '/hub/clients');
  await partnerPage.getByRole('row', { name: new RegExp(company!.name) }).getByRole('button', { name: 'Request access' }).click();
  await choose(partnerPage, 'Request access', 'Job', /^Viewer/);
  await partnerPage.getByRole('region', { name: 'Request access' }).getByLabel('What you need it for').fill('Audit questions');
  await partnerPage.getByRole('button', { name: 'Ask for access' }).click();
  await expect(partnerPage.getByRole('row', { name: new RegExp(company!.name) })).toContainText('Asked: Viewer', TOAST);

  await open(page, '/company/access');
  const request = who.getByRole('row', { name: new RegExp(name) });
  await expect(request).toContainText('Waiting for you');
  await expect(request).toContainText('Audit questions');
  await request.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(toast(page)).toContainText(/Approved/, TOAST);
  await expect(who.getByRole('row', { name: new RegExp(name) })).toContainText('Active');

  await open(partnerPage, '/hub/clients');
  await partnerPage.getByRole('row', { name: new RegExp(company!.name) }).getByRole('button', { name: 'Open books' }).click();
  await partnerPage.waitForURL((u) => !u.pathname.startsWith('/hub'), { timeout: 30_000 });
  await expect(partnerPage.locator('.access-banner.is-external')).toContainText(`as ${name}`);
  await hub.close();
});
