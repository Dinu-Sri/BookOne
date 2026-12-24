/**
 * The reseller's daily work on the real app (v2.98.0, migration 114, guards G26 part 6 and G27; docs/PARTNER_PROGRAMME_DESIGN.md
 * 11.10): it creates a client company, the owner joins from the email, the reseller changes the package, asks for a person the
 * owner approves, adds a company and a website, and answers the client's ticket; when the link ends everything is given back.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import postgres from 'postgres';
import { encryptSecret, mfaKeys, newTotpSecret } from '../../../packages/auth/src/totp';
import { encryptField, hashField, partnerDataKeys } from '../../../packages/partners/src/crypto';
import { closeResellerCompanies, makeReseller, makeSignIn } from '../../../scripts/coreguard/reseller-pilot';
import { login, rememberAuthenticator } from './login';
import { checkLayout, open, toast, TOAST } from './partner-e2e';

const databaseUrl = process.env.COREGUARD_ADMIN_DATABASE_URL || process.env.DATABASE_URL || '';
test.skip(!databaseUrl || !process.env.COREGUARD_BROWSER_TENANT_A, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const reseller = `E2E Daily ${tag}`;
const company = `Pilot Client ${tag}`;
const second = `Pilot Branch ${tag}`;
const person = (kind: string) => ({ name: `E2E ${kind} ${tag}`, email: `${kind}-${tag}@bookone.test`, password: `Daily-${tag}-${kind}!`, authId: randomUUID() });
const seller = person('daily');
const owner = person('client');

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
});
test.afterAll(async () => {
  await closeResellerCompanies(sql, partnerId);
  await sql.end({ timeout: 5 });
});

const confirm = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
const mailTo = async (email: string, template: string) =>
  (await sql<{ body: string }[]>`SELECT body_text AS body FROM notification_outbox WHERE recipient_email = ${email} AND template = ${template} ORDER BY created_at DESC LIMIT 1`)[0]?.body ?? '';

test('a reseller sets up and looks after a client without ever opening its books', async ({ page, browser }) => {
  test.setTimeout(480_000);
  const secret = newTotpSecret();
  await makeSignIn(sql, seller, await hashPassword(seller.password), { id: randomUUID(), secretEnc: encryptSecret(secret, seller.authId, mfaKeys().encryption) });
  rememberAuthenticator(seller.email, secret);
  await makeSignIn(sql, owner, await hashPassword(owner.password));
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  await makeReseller(sql, { partnerId, name: reseller, owner: seller, nicEnc: encryptField(nic, 'nic', partnerId, keys.encryption), nicHash: hashField(nic, 'nic', keys.hashing) });

  // 1. The reseller creates the client's company, without assets and rental. Its own email is refused.
  const hub = page;
  await login(hub, seller.email, seller.password);
  await open(hub, '/hub/clients');
  await hub.getByRole('link', { name: 'New client' }).click();
  const form = hub.getByRole('form', { name: 'New client' });
  await form.getByLabel('Company name').fill(company);
  await form.getByLabel("Owner's email").fill(seller.email);
  await form.getByLabel('Message to the owner (optional)').fill('LKR 6,500 a month with our help');
  await checkLayout(hub, 'hub-new-client');
  await form.getByRole('button', { name: 'Create and invite' }).click();
  await expect(toast(hub)).toContainText(/one of your own people/, TOAST);
  await form.getByLabel("Owner's email").fill(owner.email);
  await form.getByRole('button', { name: 'Create and invite' }).click();
  await hub.waitForURL(/\/hub\/clients$/, TOAST);
  const billed = hub.getByRole('region', { name: 'Companies you bill' });
  const row = billed.getByRole('row', { name: new RegExp(company) });
  await expect(row).toContainText('Waits for its owner to join', TOAST);
  await checkLayout(hub, 'hub-clients-waiting');
  const first = (await mailTo(owner.email, 'reseller_client')).match(/https?:\/\/\S+\/invite\/\S+/)?.[0] ?? '';
  await row.getByRole('button', { name: 'Send again' }).click();
  await expect(toast(hub)).toContainText(/Sent again/, TOAST);

  // 2. The owner reads who bills it and what the reseller may do, and joins. The link of the first email no longer works.
  const theirs = await (await browser.newContext({ baseURL: new URL(hub.url()).origin })).newPage();
  await open(theirs, new URL(first).pathname);
  await expect(theirs.getByText('This invite is not valid.')).toBeVisible();
  const link = (await mailTo(owner.email, 'reseller_client')).match(/https?:\/\/\S+\/invite\/\S+/)![0];
  await open(theirs, new URL(link).pathname);
  await expect(theirs.locator('.auth-card')).toContainText(`${reseller} set this company up for you`);
  await expect(theirs.locator('.auth-card')).toContainText('It cannot open your books or see your figures.');
  await checkLayout(theirs, 'invite-from-reseller');
  await theirs.getByRole('button', { name: 'Continue' }).click();
  await theirs.waitForURL(/\/login\?invite=1/, TOAST);
  await theirs.getByTestId('login-email').fill(owner.email);
  await theirs.getByTestId('login-password').fill(owner.password);
  await theirs.getByTestId('login-submit').click();
  const joined = async () =>
    (await sql<{ id: string; status: string; owner: string; days: number; manages: boolean }[]>`
      SELECT t.id, s.status, s.billing_owner AS owner, round(extract(epoch FROM s.trial_ends_at - now()) / 86400)::int AS days, l.manages
        FROM tenants t JOIN platform_subscriptions s ON s.tenant_id = t.id JOIN reseller_links l ON l.tenant_id = t.id WHERE t.name = ${company}`)[0]!;
  await expect.poll(async () => (await joined()).manages, TOAST).toBe(true);
  const [settings] = await sql<{ days: number }[]>`SELECT trial_days AS days FROM platform_billing_settings WHERE id = 1`;
  const client = await joined();
  expect(client).toMatchObject({ status: 'trial', owner: 'reseller', days: settings!.days });
  await theirs.waitForURL((url) => !/^\/(login|invite)/.test(url.pathname), TOAST);

  // 3. The reseller takes POS out of the package; the owner reads what is missing and whom to ask.
  await open(hub, '/hub/clients');
  await expect(hub.getByRole('region', { name: 'Client health' }).getByRole('row', { name: new RegExp(company) })).toBeVisible();
  await row.getByRole('link', { name: 'Manage' }).click();
  const pack = hub.getByRole('region', { name: `Package of ${company}` });
  await expect(pack.getByRole('checkbox', { name: /^POS/ })).toBeChecked(TOAST);
  await checkLayout(hub, 'hub-client-package');
  await pack.getByRole('checkbox', { name: /^POS/ }).uncheck();
  await pack.getByRole('button', { name: 'Save package' }).click();
  await confirm(hub, 'Save package');
  await expect(toast(hub)).toContainText(/The company is told/, TOAST);
  const pos = async () => (await sql<{ on: string }[]>`SELECT modules ->> 'pos' AS on FROM tenants WHERE id = ${client.id}`)[0]!.on;
  expect(await pos()).toBe('false');
  await open(theirs, '/company/subscription');
  await expect(theirs.getByText(/Not in your package now: POS/)).toContainText(`Ask ${reseller} to add it`);
  await expect(theirs.getByRole('region', { name: 'Reseller' })).toContainText(`${reseller} manages your package`);
  await checkLayout(theirs, 'company-subscription-package');

  // 4. The reseller asks for a cashier; nobody joins before the owner approves.
  await hub.getByRole('tab', { name: 'People' }).click();
  const people = hub.getByRole('region', { name: 'People' });
  const ask = people.getByRole('form', { name: 'Ask to add a person' });
  await ask.getByLabel('Email').fill(`till-${tag}@bookone.test`);
  await ask.getByLabel('Job').click();
  await hub.getByRole('option', { name: 'Cashier', exact: true }).click();
  await ask.getByRole('button', { name: 'Ask the company' }).click();
  await expect(people.getByRole('row', { name: new RegExp(`till-${tag}`) })).toContainText('Waiting for the company', TOAST);
  await checkLayout(hub, 'hub-client-people');
  expect(await mailTo(`till-${tag}@bookone.test`, 'team_invite')).toBe('');
  await open(theirs, '/company/team');
  const asked = theirs.getByRole('region', { name: 'Your reseller asks to add' });
  await expect(asked).toContainText(`asked by ${reseller}`);
  await checkLayout(theirs, 'company-team-asked');
  await asked.getByRole('button', { name: 'Approve' }).click();
  await confirm(theirs, 'Approve');
  await expect(toast(theirs)).toContainText(/Approved/, TOAST);
  expect(await mailTo(`till-${tag}@bookone.test`, 'team_invite')).toContain('/invite/');

  // 5. Another company and a website, on the reseller's bill; the owner cannot add a company itself.
  await hub.getByRole('tab', { name: /Add-ons/ }).click();
  const addOns = hub.getByRole('region', { name: 'Add-ons' });
  await addOns.getByLabel('Another company of this client').fill(second);
  await addOns.getByRole('button', { name: 'Add company' }).click();
  await confirm(hub, 'Add');
  await expect(addOns.getByRole('row', { name: new RegExp(second) })).toBeVisible(TOAST);
  await addOns.getByRole('button', { name: 'Add website' }).click();
  await confirm(hub, 'Add');
  await expect(addOns.getByRole('row', { name: /website/i })).toContainText(company, TOAST);
  await expect(addOns).toContainText('0 of 2 in use');
  await checkLayout(hub, 'hub-client-add-ons');
  await addOns.getByRole('row', { name: new RegExp(second) }).getByRole('button', { name: 'Remove' }).click();
  await confirm(hub, 'Remove');
  await expect(toast(hub)).toContainText(/its owner closes it first/, TOAST);
  await open(theirs, '/company/details');
  await expect(theirs.getByText(`${reseller} bills you for BookOne. Ask it to add another company.`)).toBeVisible();
  await expect(theirs.getByText(second)).toBeVisible();
  await checkLayout(theirs, 'company-details-reseller');

  // 6. The client's question reaches the reseller first.
  await open(theirs, '/help/new');
  const ticket = theirs.getByRole('form', { name: 'New ticket' });
  await expect(ticket).toContainText(`${reseller}, your reseller, answers this`);
  await ticket.getByLabel('In a few words').fill(`Till question ${tag}`);
  await ticket.getByLabel('What happens, and what you expected').fill('How do we open the till again?');
  await ticket.getByRole('button', { name: 'Send', exact: true }).click();
  await theirs.waitForURL(/\/help\/[0-9a-f-]{36}/, TOAST);
  await open(hub, '/hub/tickets');
  await expect(hub.getByRole('row', { name: new RegExp(`Till question ${tag}`) })).toBeVisible(TOAST);
  await open(hub, `/hub/clients/${client.id}#changes`);
  await expect(hub.getByRole('region', { name: 'Changes' })).toContainText('Left out of the package: POS');
  await checkLayout(hub, 'hub-client-changes');

  // 7. The link ends: the package is whole again, BookOne has the ticket, and the reseller manages nothing.
  await sql`SELECT public.reseller_link_end((SELECT id FROM reseller_links WHERE tenant_id = ${client.id} AND status = 'active'), 'system', 'overdue', 'The reseller has not paid BookOne.')`;
  expect(await pos()).toBe('true');
  const [t] = await sql<{ handler: string; partner: string | null }[]>`SELECT handler, partner_id AS partner FROM support_tickets WHERE tenant_id = ${client.id}`;
  expect({ ...t }).toEqual({ handler: 'bookone', partner: null });
  await hub.goto(`/hub/clients/${client.id}`);
  await hub.waitForURL(/\/hub\/clients$/, TOAST);
});
