/**
 * Partner slice 3b on the real app (v2.84.0, migration 105; docs/PARTNER_PROGRAMME_DESIGN.md 9.2, 9.5, 9.8, 9.12):
 * a referred company's invoice carries the welcome discount; the fraud checks find a shared email domain and hold the
 * partner until an operator clears it; an adjustment proposed by one operator is approved by another; the partner prints
 * its month's statement from the Hub. Pilot Alpha is the billing company.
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
let role = '';
let billingBefore: string | null = null;
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const name = `E2E Referrer ${partnerId.slice(0, 6)}`;
// A domain of its own, shared by the partner's owner and the referred company's accountant: the fraud check finds it.
const domain = `p${tag}.bookone.test`;
const payee = { email: `owner@${domain}`, password: `Referrer-${tag}-e2e!`, authId: randomUUID() };
// The referred company stays in the test database with its attribution (attributions are never deleted).
const customer = { id: randomUUID(), name: `E2E Referred ${tag}`, sub: randomUUID() };

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const [user] = await sql<{ role: string }[]>`SELECT role FROM users WHERE email = ${owner.email}`;
  role = user!.role;
  const [billing] = await sql<{ id: string | null }[]>`SELECT billing_tenant_id AS id FROM platform_billing_settings WHERE id = 1`;
  billingBefore = billing?.id ?? null;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${tenantId} WHERE id = 1`;
  await sql`UPDATE users SET role = 'super_admin' WHERE email = ${owner.email}`;
});
test.afterAll(async () => {
  await sql`UPDATE users SET role = ${role} WHERE email = ${owner.email}`;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${billingBefore} WHERE id = 1`;
  await sql`DELETE FROM auth_user_mfa WHERE user_id IN (SELECT id FROM auth_users WHERE lower(email) = ${owner.email.toLowerCase()})`;
  await sql.end({ timeout: 5 });
});

/** The partner's owner, with an authenticator, a live referrer role, and commission this month. */
async function makeReferrer() {
  await sql`INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${payee.authId}, ${name}, ${payee.email}, TRUE, now(), now())`;
  await sql`INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
            VALUES (${randomUUID()}, ${payee.authId}, ${payee.authId}, 'credential', ${await hashPassword(payee.password)}, now(), now())`;
  const secret = newTotpSecret();
  const mfa = randomUUID();
  await sql`INSERT INTO auth_user_mfa (id, user_id, secret_enc) VALUES (${mfa}, ${payee.authId}, ${encryptSecret(secret, payee.authId, mfaKeys().encryption)})`;
  await sql`UPDATE auth_user_mfa SET status = 'active', enabled_at = now() WHERE id = ${mfa}`;
  rememberAuthenticator(payee.email, secret);

  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  const doc = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${name}, ${encryptField(nic, 'nic', partnerId, keys.encryption)}, ${hashField(nic, 'nic', keys.hashing)},
                     ${payee.email}, '0771234567', 'Colombo 03', ${payee.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${payee.authId}, ${payee.email}, 'owner', ${payee.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${payee.authId} FROM programme_terms t
              WHERE t.role IN ('partner', 'referrer') AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
    await tx`INSERT INTO partner_documents (id, partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
             VALUES (${doc}, ${partnerId}, 'nic', ${`partners/${partnerId}/documents/${doc}.pdf`}, 'x.pdf', 'application/pdf', 1000, ${payee.authId})`;
    await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${doc}`;
    await tx`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'referrer')`;
    await tx`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e',
                    terms_id = (SELECT id FROM programme_terms WHERE role = 'referrer' ORDER BY version DESC LIMIT 1)
              WHERE partner_id = ${partnerId}`;
    await tx`INSERT INTO partner_commission_entries (partner_id, kind, amount, reason, created_by, approved_by)
             VALUES (${partnerId}, 'adjust', 2000, 'E2E commission', 'operator-e2e', 'operator-e2e-2')`;
  });
}

/** A company that entered the partner's code, with a monthly subscription and an accountant on the partner's domain. */
async function makeReferredCompany() {
  const code = `E2E${tag.toUpperCase()}`;
  const user = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO tenants (id, name, slug) VALUES (${customer.id}, ${customer.name}, ${`e2e-referred-${tag}`})`;
    await tx`INSERT INTO users (id, tenant_id, name, email, password_hash) VALUES (${user}, ${customer.id}, 'Accountant', ${`accounts@${domain}`}, 'not-a-login')`;
    await tx`INSERT INTO tenant_memberships (tenant_id, user_id) VALUES (${customer.id}, ${user})`;
    await tx`INSERT INTO platform_subscriptions (id, tenant_id, status) VALUES (${customer.sub}, ${customer.id}, 'active')`;
    const [c] = await tx<{ id: string }[]>`INSERT INTO referral_codes (partner_id, code, is_default, created_by) VALUES (${partnerId}, ${code}, true, ${payee.authId}) RETURNING id`;
    await tx`INSERT INTO referral_attributions (tenant_id, partner_id, source, source_id, terms_id, rate_bp, status, created_by)
             SELECT ${customer.id}, ${partnerId}, 'code', ${c!.id}, t.id, (t.rates->>'commission_bp')::int, 'pending', 'signup'
               FROM programme_terms t WHERE t.role = 'referrer' ORDER BY t.version DESC LIMIT 1`;
  });
}

/** Chooses an option of a SelectField inside a region. */
async function choose(page: Page, region: string, label: string, option: string) {
  const scope = page.getByRole('region', { name: region });
  await scope.getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option }).click();
}

test('welcome discount, fraud review, adjustments and the printable statement', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await makeReferrer();
  await makeReferredCompany();

  // The partner's link, with campaign tags: the visit is counted with its tags.
  const link = `E2E${tag.toUpperCase()}`;
  const visit = await page.request.get(`/r/${link}?utm_source=facebook&utm_campaign=avurudu`, { maxRedirects: 0 });
  expect(new URL(visit.headers().location!).searchParams.get('ref')).toBe(link);
  expect((await sql<{ utm: unknown }[]>`SELECT utm FROM referral_clicks WHERE partner_id = ${partnerId}`).map((c) => c.utm)).toEqual([{ utm_source: 'facebook', utm_campaign: 'avurudu' }]);
  const [me] = await sql<{ id: string }[]>`SELECT id FROM auth_users WHERE lower(email) = ${owner.email.toLowerCase()}`;
  await login(page, owner.email, owner.password);

  // 1. The referred company's invoice: 20 % off the licence for its first month.
  await open(page, `/control-room/companies/${customer.id}`);
  await page.getByRole('tab', { name: 'Subscription' }).click();
  await page.getByRole('button', { name: 'Issue invoice now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();
  await expect(toast(page)).toContainText(/Invoice issued/i, TOAST);
  const [inv] = await sql<{ id: string; gross: string; discount: string; months: number; subtotal: string }[]>`
    SELECT i.id, round(l.quantity * l.unit_price, 2)::text AS gross, l.discount::text AS discount, l.discount_months AS months, i.subtotal::text AS subtotal
      FROM platform_invoices i JOIN platform_invoice_lines l ON l.invoice_id = i.id AND l.product_code = 'licence'
     WHERE i.tenant_id = ${customer.id}`;
  expect(inv?.months).toBe(1);
  expect(Number(inv!.discount)).toBeCloseTo(Number(inv!.gross) * 0.2, 2);
  await open(page, `/control-room/billing/invoices/${inv!.id}`);
  await expect(page.locator('tr.billing-invoice-discount')).toContainText('Welcome discount');
  await checkLayout(page, 'invoice-welcome-discount');

  // 2. Fraud review: the shared email domain holds the partner; clearing it releases the hold.
  await open(page, '/control-room/partners?tab=fraud');
  await page.getByRole('button', { name: 'Run the checks now' }).click();
  await expect(toast(page)).toContainText(/new finding|Nothing new/, TOAST);
  const finding = page.getByRole('region', { name: 'Fraud review' }).getByRole('row').filter({ hasText: name });
  await expect(finding).toContainText('Shared email domain');
  await expect(finding).toContainText('To decide');
  const held = () => sql<{ n: number }[]>`SELECT count(*)::int AS n FROM partner_payout_holds WHERE partner_id = ${partnerId} AND source = 'fraud' AND released_at IS NULL`;
  expect((await held())[0]!.n).toBe(1);
  await checkLayout(page, 'control-room-fraud');
  await finding.getByRole('button', { name: 'Not fraud' }).click();
  await answer(page, 'The accountant works for both; checked', 'Clear');
  await expect(toast(page)).toContainText(/hold is released/, TOAST);
  expect((await held())[0]!.n).toBe(0);

  // 3. Adjustments: mine waits for another operator; another operator's I approve, which writes the ledger entry.
  await sql`INSERT INTO partner_commission_adjustments (partner_id, amount, reason, proposed_by) VALUES (${partnerId}, 1500, ${`E2E from another operator ${tag}`}, 'operator-e2e-other')`;
  await open(page, '/control-room/partners?tab=adjustments');
  await choose(page, 'Propose an adjustment', 'Partner', name);
  const propose = page.getByRole('region', { name: 'Propose an adjustment' });
  await propose.getByLabel('Amount (LKR)').fill('-250');
  await propose.getByLabel('Reason').fill(`E2E mine ${tag}`);
  await propose.getByRole('button', { name: 'Propose' }).click();
  await expect(toast(page)).toContainText(/Proposed/, TOAST);
  const list = page.getByRole('region', { name: 'Adjustments' });
  await expect(list.getByRole('row').filter({ hasText: `E2E mine ${tag}` })).toContainText('Another operator decides');
  await list.getByRole('row').filter({ hasText: `E2E from another operator ${tag}` }).getByRole('button', { name: 'Approve' }).click();
  await expect(toast(page)).toContainText(/Approved/, TOAST);
  const [entry] = await sql<{ amount: string; created_by: string; approved_by: string }[]>`
    SELECT e.amount::text AS amount, e.created_by, e.approved_by FROM partner_commission_adjustments a JOIN partner_commission_entries e ON e.id = a.entry_id
     WHERE a.partner_id = ${partnerId} AND a.status = 'approved'`;
  expect(entry).toEqual({ amount: '1500.00', created_by: 'operator-e2e-other', approved_by: me!.id });
  await checkLayout(page, 'control-room-adjustments');

  // 4. The partner prints this month's statement from the Hub (PDF from the print window).
  const hub = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const partnerPage = await hub.newPage();
  await login(partnerPage, payee.email, payee.password);
  await open(partnerPage, '/hub/payouts');
  await partnerPage.getByRole('tab', { name: 'Statements' }).click();
  await partnerPage.getByRole('link', { name: 'View or print (PDF)' }).click();
  await partnerPage.waitForLoadState('networkidle');
  await expect(partnerPage.getByRole('heading', { name: /Commission statement,/ })).toBeVisible();
  await expect(partnerPage.getByRole('row').filter({ hasText: 'E2E commission' })).toContainText('2,000.00');
  await expect(partnerPage.getByRole('row').filter({ hasText: 'E2E from another operator' })).toContainText('1,500.00');
  await checkLayout(partnerPage, 'hub-statement');
  await partnerPage.emulateMedia({ media: 'print' });
  await expect(partnerPage.locator('.hub-nav')).toBeHidden();
  await expect(partnerPage.getByRole('button', { name: /Print or save PDF/ })).toBeHidden();
  await partnerPage.screenshot({ path: test.info().outputPath('hub-statement-print.png'), fullPage: true });
  await hub.close();
});
