/**
 * Resellers on the real app (v2.88.0, migration 109, guard G26 part 6; docs/PARTNER_PROGRAMME_DESIGN.md 11.9): a partner applies
 * and invites a company on its trial; the owner accepts; an operator issues, voids and issues again the wholesale invoice in the
 * billing company; the reseller reads it in the Hub; the owner plans to leave and stays; BookOne moves the client, credits its
 * unused days and records the payment. Pilot Alpha is the client, Pilot Beta the billing company.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import postgres from 'postgres';
import { encryptSecret, mfaKeys, newTotpSecret } from '../../../packages/auth/src/totp';
import { encryptField, hashField, partnerDataKeys } from '../../../packages/partners/src/crypto';
import { cleanResellers, startResellerMonth } from '../../../scripts/coreguard/reseller-pilot';
import { login, rememberAuthenticator } from './login';
import { answer, checkLayout, open, toast, TOAST } from './partner-e2e';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const tenantId = env('COREGUARD_BROWSER_TENANT_A');
const billingId = env('COREGUARD_BROWSER_TENANT_B');
const databaseUrl = env('COREGUARD_ADMIN_DATABASE_URL') || env('DATABASE_URL');

test.skip(!owner.email || !databaseUrl || !tenantId || !billingId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let company = '';
let billingBefore: string | null = null;
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const name = `E2E Reseller ${partnerId.slice(0, 6)}`;
const person = (kind: string) => ({ name: `E2E ${kind} ${tag}`, email: `${kind}-${tag}@bookone.test`, password: `Sell-${tag}-${kind}!`, authId: randomUUID() });
const seller = person('seller');
const operator = person('operator');

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  company = (await sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${tenantId}`)[0]!.name;
  billingBefore = (await sql<{ id: string | null }[]>`SELECT billing_tenant_id AS id FROM platform_billing_settings WHERE id = 1`)[0]?.id ?? null;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${billingId} WHERE id = 1`;
  await cleanResellers(sql, tenantId, billingId);
  await sql`INSERT INTO platform_subscriptions (tenant_id, status, trial_ends_at) VALUES (${tenantId}, 'trial', now() + interval '10 days')`;
});
test.afterAll(async () => {
  await cleanResellers(sql, tenantId, billingId);
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${billingBefore} WHERE id = 1`;
  await sql`UPDATE users SET role = 'owner' WHERE email = ${operator.email}`;
  await sql.end({ timeout: 5 });
});

/** A sign-in with an authenticator. */
async function signIn(p: typeof seller) {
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
async function makeOperator(p: typeof seller) {
  await signIn(p);
  const home = randomUUID();
  const user = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO tenants (id, name, slug, entity_kind) VALUES (${home}, ${`${p.name} desk`}, ${`e2e-desk-${user.slice(0, 8)}`}, 'company')`;
    await tx`INSERT INTO users (id, tenant_id, name, email, password_hash, role) VALUES (${user}, ${home}, ${p.name}, ${p.email}, 'not-a-login', 'super_admin')`;
    await tx`INSERT INTO tenant_memberships (tenant_id, user_id) VALUES (${home}, ${user})`;
  });
}

/** An active partner whose papers BookOne checked; it has not applied for the reseller role yet. */
async function makePartner() {
  await signIn(seller);
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  const doc = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${name}, ${encryptField(nic, 'nic', partnerId, keys.encryption)}, ${hashField(nic, 'nic', keys.hashing)},
                     ${seller.email}, '0771234567', 'Colombo 03', ${seller.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${seller.authId}, ${seller.email}, 'owner', ${seller.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${seller.authId} FROM programme_terms t
              WHERE t.role = 'partner' AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
    await tx`INSERT INTO partner_documents (id, partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
             VALUES (${doc}, ${partnerId}, 'nic', ${`partners/${partnerId}/documents/${doc}.pdf`}, 'x.pdf', 'application/pdf', 1000, ${seller.authId})`;
    await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${doc}`;
  });
}

test('a reseller bills a company, BookOne bills the reseller, and the company can always come back', async ({ page, browser }) => {
  test.setTimeout(480_000);
  await makePartner();
  await makeOperator(operator);
  await login(page, owner.email, owner.password);
  const origin = new URL(page.url()).origin;
  const as = async (p: typeof seller) => {
    const next = await (await browser.newContext({ baseURL: origin })).newPage();
    await login(next, p.email, p.password);
    return next;
  };

  // 1. The partner applies for the reseller role; BookOne approves; it invites the company by its owner's email.
  const hub = await as(seller);
  await open(hub, '/hub/profile?tab=reseller');
  const panel = hub.getByRole('form', { name: 'Reseller' });
  await expect(panel).toContainText('BookOne licence');
  await panel.getByRole('checkbox', { name: 'We accept these terms' }).check();
  await checkLayout(hub, 'hub-reseller-apply');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(toast(hub)).toContainText(/BookOne reviews it/, TOAST);
  await sql`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e', terms_id = (SELECT id FROM programme_terms WHERE role = 'reseller' ORDER BY version DESC LIMIT 1)
             WHERE partner_id = ${partnerId} AND role = 'reseller'`;
  await open(hub, '/hub/clients');
  const billed = hub.getByRole('region', { name: 'Companies you bill' });
  await billed.getByLabel("Uses BookOne already? Its owner's email").fill(owner.email);
  await billed.getByLabel('Message (optional)').fill('LKR 6,500 a month with our help');
  await billed.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(billed.getByRole('row', { name: new RegExp(company) })).toContainText('Waiting for an answer', TOAST);
  await checkLayout(hub, 'hub-clients-reseller');

  // 2. The owner accepts. The trial goes on, and BookOne no longer asks the company to choose a plan.
  await open(page, '/company/subscription');
  const card = page.getByRole('region', { name: 'Reseller' });
  await expect(card).toContainText('LKR 6,500 a month with our help');
  await checkLayout(page, 'company-reseller-invitation');
  await card.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Accept' }).click();
  await expect(card.getByRole('heading', { name: `Billed by ${name}` })).toBeVisible(TOAST);
  await expect(page.getByRole('heading', { name: 'Paying BookOne' })).toHaveCount(0);
  const [sub] = await sql<{ status: string; owner: string }[]>`SELECT status, billing_owner AS owner FROM platform_subscriptions WHERE tenant_id = ${tenantId}`;
  expect({ ...sub }).toEqual({ status: 'trial', owner: 'reseller' });

  // 3. As if it had started, and its trial had ended, before this month: the month is due.
  await startResellerMonth(sql, tenantId);
  const [price] = await sql<{ amount: string }[]>`
    SELECT amount::text AS amount FROM platform_prices WHERE product_code = 'licence' AND audience = 'wholesale' AND period = 'month'
       AND effective_from <= date_trunc('month', now() AT TIME ZONE 'Asia/Colombo')::date ORDER BY effective_from DESC LIMIT 1`;

  // 4. The operator issues the invoice, voids it (credited in the billing company) and issues the month again.
  const desk = await as(operator);
  await open(desk, '/control-room/billing#resellers');
  const console = desk.getByRole('tabpanel', { name: /Resellers/ });
  await console.getByRole('button', { name: 'Issue what is due now' }).click();
  const row = console.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('Unpaid', TOAST);
  const current = async () =>
    (await sql<{ id: string; number: string; subtotal: string; total: string; status: string; settled: string; posted: boolean; tenant: string; due: string }[]>`
      SELECT i.id, i.document_number AS number, i.subtotal::text AS subtotal, i.total::text AS total, i.status, i.settled::text AS settled, d.posted_at IS NOT NULL AS posted, d.tenant_id AS tenant, d.balance_due::text AS due
        FROM reseller_invoices i JOIN business_documents d ON d.id = i.document_id WHERE i.partner_id = ${partnerId} ORDER BY i.created_at DESC LIMIT 1`)[0]!;
  const first = await current();
  expect(first).toMatchObject({ subtotal: price!.amount, status: 'open', posted: true, tenant: billingId, due: first.total });
  await checkLayout(desk, 'control-room-resellers');
  await row.getByRole('button', { name: 'Void' }).click();
  await answer(desk, 'Checking the void', 'Void invoice');
  await expect(toast(desk)).toContainText(/voided/, TOAST);
  expect((await current()).due).toBe('0.00');
  await console.getByRole('button', { name: 'Issue what is due now' }).click();
  await expect(row).toContainText('Unpaid', TOAST);
  const second = await current();
  expect(second.number).not.toBe(first.number);
  expect(second.status).toBe('open');
  await desk.getByRole('tab', { name: 'Settings' }).click();
  await expect(desk.getByRole('region', { name: 'Resellers' })).toContainText('Clients may leave after');
  await checkLayout(desk, 'control-room-reseller-settings');

  // 5. The reseller reads both invoices in the Hub, and prints the open one.
  await open(hub, '/hub/payouts#wholesale');
  const invoices = hub.getByRole('region', { name: 'Wholesale invoices' });
  await expect(invoices.getByRole('row', { name: new RegExp(first.number) })).toContainText('Void');
  await checkLayout(hub, 'hub-wholesale-invoices');
  await invoices.getByRole('row', { name: new RegExp(second.number) }).getByRole('link', { name: 'View' }).click();
  await expect(hub.getByRole('heading', { name: `Invoice ${second.number}`, level: 1 })).toBeVisible(TOAST);
  await expect(hub.getByRole('row', { name: new RegExp(company) })).toContainText('BookOne licence');
  await checkLayout(hub, 'hub-wholesale-invoice');

  // 6. The owner plans to pay BookOne directly from next month, then keeps the reseller.
  await open(page, '/company/subscription');
  await card.getByRole('button', { name: 'Move to direct billing' }).click();
  await answer(page, 'We want one bill less', 'Move');
  await expect(card).toContainText(/Until 1 /, TOAST);
  await checkLayout(page, 'company-reseller-leaving');
  await card.getByRole('button', { name: `Keep ${name}` }).click();
  await expect(card).toContainText(/Since /, TOAST);

  // 7. BookOne moves the client (as after a long unpaid invoice): the unused days are credited, the rest is paid.
  await sql`SELECT public.reseller_link_end((SELECT id FROM reseller_links WHERE tenant_id = ${tenantId} AND status = 'active'), 'system', 'overdue', 'The reseller has not paid BookOne.')`;
  await desk.getByRole('tab', { name: /Resellers/ }).click();
  await console.getByRole('button', { name: 'Issue what is due now' }).click();
  await expect(toast(desk)).toContainText(/issued/, TOAST);
  const [credit] = await sql<{ total: string; type: string; posted: boolean }[]>`
    SELECT c.total::text AS total, d.document_type AS type, d.posted_at IS NOT NULL AS posted FROM reseller_credits c JOIN business_documents d ON d.id = c.document_id WHERE c.invoice_id = ${second.id}`;
  expect(credit).toMatchObject({ type: 'sales_return', posted: true });
  const left = (Number(second.total) - Number(credit!.total)).toFixed(2);
  expect((await current()).due).toBe(left);
  if (Number(left) > 0) {
    // The list shows what is left before Pay takes it over.
    await expect(row.filter({ hasText: second.number })).toContainText(`LKR ${Number(left).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, TOAST);
    await row.filter({ hasText: second.number }).getByRole('button', { name: 'Pay' }).click();
    await expect.poll(async () => (await console.getByLabel('Amount received').inputValue()).replace(/,/g, '')).toBe(left);
    await console.getByRole('button', { name: 'Record payment' }).click();
    await expect(toast(desk)).toContainText(/Payment recorded/, TOAST);
  }
  expect(await current()).toMatchObject({ status: 'paid', settled: second.total, due: '0.00' });
  await open(page, '/company/subscription');
  await expect(page.getByRole('heading', { name: 'Paying BookOne' })).toBeVisible();
  const [back] = await sql<{ owner: string; status: string; grace: boolean }[]>`
    SELECT billing_owner AS owner, status, current_period_end > now() + interval '20 days' AS grace FROM platform_subscriptions WHERE tenant_id = ${tenantId}`;
  expect({ ...back }).toEqual({ owner: 'direct', status: 'active', grace: true });
});
