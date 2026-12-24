/**
 * Support partners, tickets and emergency access on the real app (v2.86.0, migration 107, guard G27 part 2;
 * docs/PARTNER_PROGRAMME_DESIGN.md 8.6 and section 10): a partner applies for the support role and invites a company; the
 * owner accepts and raises a ticket with a file; the partner answers, asks for access and opens the books, then passes
 * the ticket to BookOne, which solves it; the owner rates it. Then two operators open the books in an emergency, the
 * owner is told, and ends it. Pilot Alpha is the company.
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
let company = '';
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const name = `E2E Support ${partnerId.slice(0, 6)}`;
const person = (kind: string) => ({ name: `E2E ${kind} ${tag}`, email: `${kind}-${tag}@bookone.test`, password: `Help-${tag}-${kind}!`, authId: randomUUID() });
const agent = person('agent');
const operatorOne = person('operator-one');
const operatorTwo = person('operator-two');

// One pixel: a real PNG for the ticket's file.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  company = (await sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${tenantId}`)[0]!.name;
});
test.afterAll(async () => {
  // Whatever a failed run left open ends here; the rows go with the pilot company. The operators stop being operators.
  const [me] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${owner.email}`;
  await sql`UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = ${me!.id}, end_reason = 'E2E done' WHERE tenant_id = ${tenantId} AND status = 'active'`;
  await sql`UPDATE support_links SET status = 'ended', ended_by = ${me!.id}, end_reason = 'E2E done' WHERE tenant_id = ${tenantId} AND status = 'active'`;
  await sql`UPDATE users SET role = 'owner' WHERE email IN (${operatorOne.email}, ${operatorTwo.email})`;
  await sql.end({ timeout: 5 });
});

/** A sign-in with an authenticator. */
async function signIn(p: typeof agent) {
  await sql`INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${p.authId}, ${p.name}, ${p.email}, TRUE, now(), now())`;
  await sql`INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
            VALUES (${randomUUID()}, ${p.authId}, ${p.authId}, 'credential', ${await hashPassword(p.password)}, now(), now())`;
  const secret = newTotpSecret();
  const mfa = randomUUID();
  await sql`INSERT INTO auth_user_mfa (id, user_id, secret_enc) VALUES (${mfa}, ${p.authId}, ${encryptSecret(secret, p.authId, mfaKeys().encryption)})`;
  await sql`UPDATE auth_user_mfa SET status = 'active', enabled_at = now() WHERE id = ${mfa}`;
  rememberAuthenticator(p.email, secret);
}

/** A BookOne operator with a company of its own (it goes back there when access to a customer's books ends). */
async function makeOperator(p: typeof agent) {
  await signIn(p);
  const home = randomUUID();
  const user = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO tenants (id, name, slug, entity_kind) VALUES (${home}, ${`${p.name} desk`}, ${`e2e-desk-${user.slice(0, 8)}`}, 'company')`;
    await tx`INSERT INTO users (id, tenant_id, name, email, password_hash, role) VALUES (${user}, ${home}, ${p.name}, ${p.email}, 'not-a-login', 'super_admin')`;
    await tx`INSERT INTO tenant_memberships (tenant_id, user_id) VALUES (${home}, ${user})`;
  });
}

/** An active partner whose papers BookOne checked; it has not applied for the support role yet. */
async function makePartner() {
  await signIn(agent);
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  const doc = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${name}, ${encryptField(nic, 'nic', partnerId, keys.encryption)}, ${hashField(nic, 'nic', keys.hashing)},
                     ${agent.email}, '0771234567', 'Colombo 03', ${agent.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${agent.authId}, ${agent.email}, 'owner', ${agent.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${agent.authId} FROM programme_terms t
              WHERE t.role = 'partner' AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
    await tx`INSERT INTO partner_documents (id, partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
             VALUES (${doc}, ${partnerId}, 'nic', ${`partners/${partnerId}/documents/${doc}.pdf`}, 'x.pdf', 'application/pdf', 1000, ${agent.authId})`;
    await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${doc}`;
  });
}

/** Chooses an option of a SelectField inside a form or card. */
async function choose(page: Page, scope: string, label: string, option: RegExp) {
  await page.locator(`[aria-label="${scope}"]`).getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option }).first().click();
}

test('support partner, ticket, access, escalation, rating and emergency access', async ({ page, browser }) => {
  test.setTimeout(480_000);
  await makePartner();
  await makeOperator(operatorOne);
  await makeOperator(operatorTwo);
  await login(page, owner.email, owner.password);
  const origin = new URL(page.url()).origin;
  const as = async (p: typeof agent) => {
    const context = await browser.newContext({ baseURL: origin });
    const next = await context.newPage();
    await login(next, p.email, p.password);
    return next;
  };

  // 1. The partner applies for the support role; BookOne approves; it invites the company by its owner's email.
  const hub = await as(agent);
  await open(hub, '/hub/profile?tab=support');
  await hub.getByLabel('What you help with').fill('Set-up, stock and month-end for shops and restaurants in Colombo.');
  await hub.getByRole('checkbox', { name: 'Sinhala' }).check();
  await hub.getByRole('checkbox', { name: 'We accept these terms' }).check();
  await checkLayout(hub, 'hub-support-apply');
  await hub.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(toast(hub)).toContainText(/BookOne reviews it/, TOAST);
  await sql`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e', terms_id = (SELECT id FROM programme_terms WHERE role = 'support' ORDER BY version DESC LIMIT 1)
             WHERE partner_id = ${partnerId} AND role = 'support'`;
  await open(hub, '/hub/clients');
  await hub.getByLabel("Invite a company: its owner's email").fill(owner.email);
  await hub.getByLabel('Message (optional)').fill('We did your set-up');
  await hub.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(hub.getByRole('region', { name: 'Companies you support' }).getByRole('row', { name: new RegExp(company) })).toContainText('Waiting for an answer', TOAST);
  await checkLayout(hub, 'hub-clients-support');

  // 2. The owner accepts it.
  await open(page, '/company/support-partner');
  const waiting = page.getByRole('region', { name: 'Waiting for an answer' });
  await expect(waiting.getByRole('row', { name: new RegExp(name) })).toContainText('We did your set-up');
  await checkLayout(page, 'company-support-partner');
  await waiting.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByRole('region', { name: 'Who helps you' }).getByRole('heading', { name })).toBeVisible(TOAST);
  await page.getByRole('tab', { name: 'Find a partner' }).click();
  await expect(page.getByRole('region', { name: 'Support partners' }).getByRole('row', { name: new RegExp(name) })).toContainText('Your partner');
  await checkLayout(page, 'company-support-directory');

  // 2b. The partner sees the company's health (counts and dates), and its own service levels and share.
  await open(hub, '/hub/clients');
  const health = hub.getByRole('region', { name: 'Client health' });
  await health.getByRole('row', { name: new RegExp(company) }).getByRole('button', { name: 'Details' }).click();
  await expect(hub.getByRole('region', { name: `Health of ${company}` })).toContainText('Set-up');
  await checkLayout(hub, 'hub-client-health');
  await open(hub, '/hub/tickets');
  await hub.getByRole('tab', { name: 'Quality' }).click();
  await expect(hub.getByText('Your support share')).toBeVisible();
  await expect(hub.getByText(/^(Not started yet|From \d.*)$/)).toBeVisible();
  await checkLayout(hub, 'hub-quality');

  // 3. The owner raises a ticket from a screen, with a file.
  await page.getByRole('link', { name: 'Get help' }).click();
  await page.waitForURL(/\/help/);
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: 'New ticket' }).click();
  await page.waitForURL(/\/help\/new/);
  await page.waitForLoadState('networkidle');
  await choose(page, 'New ticket', 'How urgent', /^High/);
  await page.getByLabel('In a few words').fill('Stock value looks wrong');
  await page.getByLabel('What happens, and what you expected').fill('The stock value on the report is not what I counted.');
  await page.locator('#ticket-files').setInputFiles({ name: 'report.png', mimeType: 'image/png', buffer: PNG });
  await checkLayout(page, 'help-new');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForURL(/\/help\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const ticketId = new URL(page.url()).pathname.split('/').pop()!;
  const about = page.getByRole('complementary', { name: 'About this ticket' });
  await expect(about).toContainText(name);
  await expect(about).toContainText('/company/support-partner');
  const file = await page.request.get((await about.getByRole('link', { name: 'report.png' }).getAttribute('href'))!);
  expect(file.status()).toBe(200);
  expect((await file.body()).equals(PNG)).toBe(true);

  // 4. The partner answers, asks for access, and (once the owner approves) opens the books.
  await open(hub, '/hub/tickets');
  await checkLayout(hub, 'hub-tickets');
  await hub.getByRole('link', { name: /Stock value looks wrong/ }).click();
  await hub.waitForURL(/\/hub\/tickets\/[0-9a-f-]{36}$/);
  await hub.waitForLoadState('networkidle');
  await hub.getByLabel('Your message').fill('Which location did you count?');
  await hub.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(hub.getByRole('region', { name: 'Conversation' })).toContainText('Which location did you count?', TOAST);
  await hub.getByRole('button', { name: 'Ask for access' }).click();
  await choose(hub, 'Ask for access', 'Job', /^Viewer/);
  await hub.getByLabel('What you need to see').fill('The stock movements');
  await hub.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(hub.getByRole('complementary', { name: 'About this ticket' })).toContainText('Asked: Viewer', TOAST);
  await checkLayout(hub, 'hub-ticket');
  // Its file is not for a person outside the ticket.
  const [f] = await sql<{ id: string }[]>`SELECT id FROM support_ticket_files WHERE ticket_id = ${ticketId}`;
  const stranger = await as(operatorTwo);
  expect((await stranger.request.get(`/api/support/files/${f!.id}?side=company`)).status()).toBe(404);

  await open(page, '/company/access');
  const access = page.getByRole('region', { name: 'Who can see your books' });
  await access.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(toast(page)).toContainText(/Approved/, TOAST);
  await open(hub, `/hub/tickets/${ticketId}`);
  await hub.getByRole('button', { name: 'Open books' }).click();
  await hub.waitForURL((u) => !u.pathname.startsWith('/hub'), { timeout: 30_000 });
  await expect(hub.locator('.access-banner.is-external')).toContainText(`as ${name}`);
  await open(hub, '/help');
  await expect(hub).not.toHaveURL(/\/help/);

  // 4b. The owner chooses to hear of a partner's changes as they happen.
  await open(page, '/company/access');
  await page.getByRole('tab', { name: 'Access log' }).click();
  await choose(page, 'Access log', 'Email owners and admins about changes', /^As they happen/);
  await expect(toast(page)).toContainText(/within minutes/, TOAST);
  const [notice] = await sql<{ changes: string }[]>`SELECT changes FROM access_notices WHERE tenant_id = ${tenantId}`;
  expect(notice?.changes).toBe('instant');
  await checkLayout(page, 'company-access-log');

  // 5. The partner passes it to BookOne; BookOne solves it; the company sees neither the summary nor the inside note.
  await open(hub, `/hub/tickets/${ticketId}`);
  await hub.getByRole('button', { name: 'Pass to BookOne' }).click();
  await answer(hub, 'Counted again: one receipt is missing from the report.', 'Pass to BookOne');
  await expect(toast(hub)).toContainText(/BookOne has it now/, TOAST);
  const one = await as(operatorOne);
  await open(one, '/control-room/support');
  await checkLayout(one, 'control-support');
  await one.getByRole('region', { name: 'Tickets for BookOne' }).getByRole('link', { name: /Stock value looks wrong/ }).click();
  await one.waitForURL(/\/control-room\/support\/[0-9a-f-]{36}$/);
  await one.waitForLoadState('networkidle');
  await expect(one.getByRole('region', { name: 'Conversation' })).toContainText('one receipt is missing from the report');
  await checkLayout(one, 'control-ticket');
  await one.getByRole('button', { name: 'Resolve', exact: true }).click();
  await answer(one, 'The receipt was a draft. It is posted now.', 'Resolve');
  await expect(toast(one)).toContainText(/Resolved/, TOAST);

  await open(page, `/help/${ticketId}`);
  const talk = page.getByRole('region', { name: 'Conversation' });
  await expect(talk).toContainText('The receipt was a draft');
  await expect(talk).toContainText('Passed to BookOne support');
  await expect(talk).not.toContainText('one receipt is missing from the report');
  await checkLayout(page, 'help-ticket');
  await choose(page, 'Rate the help', 'Rating', /^4/);
  await page.getByRole('button', { name: 'Send rating' }).click();
  await expect(about).toContainText('4 of 5', TOAST);

  // 6. Emergency access: one operator asks, only the other can approve.
  await open(one, '/control-room/support?tab=levels');
  await expect(one.getByRole('region', { name: 'Service levels' })).toContainText(name);
  await checkLayout(one, 'control-levels');
  await open(one, '/control-room/support?tab=hours');
  await checkLayout(one, 'control-hours');
  // Saved as they are, so other runs keep their hours: the times by priority must stay an object, not text.
  await one.getByRole('form', { name: 'Support hours' }).getByRole('button', { name: 'Save' }).click();
  await expect(toast(one)).toContainText(/saved/i, TOAST);
  expect((await sql<{ kind: string }[]>`SELECT jsonb_typeof(targets) AS kind FROM support_settings WHERE id = 1`)[0]!.kind).toBe('object');
  // The support terms and the day the share starts (not published or set here: neither can be undone).
  await open(one, '/control-room/partners?tab=terms');
  await choose(one, 'Publish a new version', 'Terms', /^Support partner terms/);
  await expect(one.getByLabel('Support share (%)')).toHaveValue('20');
  await one.getByRole('button', { name: /^Start from version/ }).click();
  await expect(one.getByLabel('Full text')).not.toHaveValue('');
  await checkLayout(one, 'control-support-terms');
  await open(one, '/control-room/partners?tab=settings');
  await expect(one.getByRole('region', { name: 'Support share' })).toBeVisible();
  await checkLayout(one, 'control-support-share');
  await open(one, '/control-room/support?tab=emergency');
  await choose(one, 'Ask for emergency access', 'Company', new RegExp(company));
  await one.getByLabel('Who called', { exact: true }).fill('The owner');
  await one.getByLabel('Phone number').fill('0771234567');
  await one.getByLabel('How you checked who called').fill('Called back on the number in Company Details.');
  await one.getByLabel('Why nobody at the company can approve it').fill('The owner lost the phone with the authenticator.');
  await one.getByRole('button', { name: 'Ask a second operator' }).click();
  await expect(toast(one)).toContainText(/second operator/, TOAST);
  const requests = (p: Page) => p.getByRole('region', { name: 'Emergency requests' }).getByRole('row', { name: new RegExp(company) }).first();
  await expect(requests(one).getByRole('button', { name: 'Cancel' })).toBeVisible(TOAST);
  await expect(requests(one).getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await open(stranger, '/control-room/support?tab=emergency');
  await checkLayout(stranger, 'control-emergency');
  await requests(stranger).getByRole('button', { name: 'Approve' }).click();
  await stranger.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(toast(stranger)).toContainText(/Approved/, TOAST);

  // 7. The operator who asked opens the books read-only, and nothing else of the company.
  await open(one, '/control-room/support?tab=emergency');
  await requests(one).getByRole('button', { name: 'Open books' }).click();
  await one.waitForURL((u) => !u.pathname.startsWith('/control-room'), { timeout: 30_000 });
  await expect(one.locator('.access-banner.is-external')).toContainText(`You are in ${company}'s books as BookOne`);
  await open(one, '/company/access');
  await expect(one).not.toHaveURL(/\/company\/access/);
  await open(one, '/company/subscription');
  await expect(one).not.toHaveURL(/\/company\/subscription/);

  // 8. The owner is told on every screen until it says it saw it, and ends the access: the operator is out.
  await open(page, '/company/access');
  const alarm = page.locator('.access-banner.is-emergency');
  await expect(alarm).toContainText('BookOne opened your books in an emergency');
  await checkLayout(page, 'emergency-banner');
  await alarm.getByRole('button', { name: 'I have seen this' }).click();
  await expect(alarm).toHaveCount(0, TOAST);
  await access.getByRole('row', { name: /^BookOne/ }).getByRole('button', { name: 'Revoke' }).click();
  await answer(page, 'The owner is back', 'Revoke');
  await expect(toast(page)).toContainText(/Revoked/, TOAST);
  await open(one, '/');
  await expect(one.locator('.access-banner.is-external')).toHaveCount(0);
  await expect(one.locator('.access-banner', { hasText: 'has ended' })).toContainText(`Your access to ${company} has ended`);

  // 9. The owner stops with the partner: BookOne answers from now on.
  await open(page, '/company/support-partner');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await answer(page, 'We hired our own accountant', 'Stop');
  await expect(page.getByRole('region', { name: 'Who helps you' })).toContainText(/BookOne support|Stops on/, TOAST);
  for (const p of [hub, one, stranger]) await p.context().close();
});
