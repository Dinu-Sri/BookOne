/**
 * Partner payouts on the real app (v2.83.0, migration 104; docs/PARTNER_PROGRAMME_DESIGN.md 9.7, 13.1): an operator books
 * last month's commission as a bill in the billing company (Pilot Alpha here), drafts, approves and pays a run with
 * withholding tax, downloads the bank file, sees the partner's Hub, then records the bank returning the transfer.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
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
const HOME = '/control-room/partners?tab=payouts';

test.skip(!owner.email || !databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let role = '';
let billingBefore: string | null = null;
const partnerId = randomUUID();
const name = `E2E Payee ${partnerId.slice(0, 6)}`;
const bankRef = `E2E-${partnerId.slice(0, 8)}`;
const ACCOUNT = '0081234567';
// The partner's own owner signs in to the Hub. Members and terms acceptances are never deleted, so the partner is not
// tied to the pilot owner (whom the pilot deletes afterwards); this person stays in the test database.
const payee = { email: `e2e-payee-${partnerId.slice(0, 8)}@bookone.test`, password: `Payee-${partnerId.slice(0, 8)}-e2e!`, authId: randomUUID() };

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const [user] = await sql<{ role: string }[]>`SELECT role FROM users WHERE email = ${owner.email}`;
  role = user!.role;
  const [billing] = await sql<{ id: string | null }[]>`SELECT billing_tenant_id AS id FROM platform_billing_settings WHERE id = 1`;
  billingBefore = billing?.id ?? null;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${tenantId} WHERE id = 1`;
  await sql`UPDATE users SET role = 'super_admin' WHERE email = ${owner.email}`;
  // One open run at a time: a run left by an earlier, failed attempt is cancelled.
  await sql`UPDATE partner_payout_runs SET status = 'cancelled', cancelled_by = 'e2e', cancelled_at = now(), cancel_reason = 'Left by an earlier test run'
             WHERE status IN ('draft', 'checked', 'approved')`;
});
test.afterAll(async () => {
  await sql`UPDATE users SET role = ${role} WHERE email = ${owner.email}`;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${billingBefore} WHERE id = 1`;
  await sql`DELETE FROM auth_user_mfa WHERE user_id IN (SELECT id FROM auth_users WHERE lower(email) = ${owner.email.toLowerCase()})`;
  await sql.end({ timeout: 5 });
});

/** The payee's sign-in with an authenticator: a partner's owner has two-factor sign-in before a role goes live. */
async function makePayee() {
  await sql`INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${payee.authId}, ${name}, ${payee.email}, TRUE, now(), now())`;
  await sql`INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
            VALUES (${randomUUID()}, ${payee.authId}, ${payee.authId}, 'credential', ${await hashPassword(payee.password)}, now(), now())`;
  const secret = newTotpSecret();
  const mfa = randomUUID();
  await sql`INSERT INTO auth_user_mfa (id, user_id, secret_enc) VALUES (${mfa}, ${payee.authId}, ${encryptSecret(secret, payee.authId, mfaKeys().encryption)})`;
  await sql`UPDATE auth_user_mfa SET status = 'active', enabled_at = now() WHERE id = ${mfa}`;
  rememberAuthenticator(payee.email, secret);
}

/** A live referrer with a verified bank account and last month's commission, made as Control Room approves one. */
async function makePartner(authUserId: string) {
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  const doc = randomUUID();
  const proof = randomUUID();
  const account = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${name}, ${encryptField(nic, 'nic', partnerId, keys.encryption)}, ${hashField(nic, 'nic', keys.hashing)},
                     'payee@bookone.test', '0771234567', 'Colombo 03', ${authUserId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${authUserId}, ${payee.email}, 'owner', ${authUserId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${authUserId} FROM programme_terms t
              WHERE t.role IN ('partner', 'referrer') AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
    for (const [id, kind] of [[doc, 'nic'], [proof, 'bank_proof']] as const) {
      await tx`INSERT INTO partner_documents (id, partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
               VALUES (${id}, ${partnerId}, ${kind}, ${`partners/${partnerId}/documents/${id}.pdf`}, 'x.pdf', 'application/pdf', 1000, ${authUserId})`;
      await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${id}`;
    }
    await tx`INSERT INTO partner_payout_accounts (id, partner_id, bank_name, branch, account_name, account_no_enc, account_no_hash, account_last4, proof_document_id, created_by)
             VALUES (${account}, ${partnerId}, 'Bank of Ceylon', 'Colombo Fort', ${name}, ${encryptField(ACCOUNT, 'account_no', partnerId, keys.encryption)},
                     ${hashField(ACCOUNT, 'account_no', keys.hashing)}, '4567', ${proof}, ${authUserId})`;
    await tx`UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${account}`;
    await tx`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'referrer')`;
    await tx`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e',
                    terms_id = (SELECT id FROM programme_terms WHERE role = 'referrer' ORDER BY version DESC LIMIT 1)
              WHERE partner_id = ${partnerId}`;
    // Last month's commission and support share: adjustments approved by a second operator, dated in that month.
    for (const [programme, amount] of [['referral', 7000], ['support', 3000]] as const) {
      await tx`INSERT INTO partner_commission_entries (partner_id, kind, programme, amount, reason, created_by, approved_by, created_at)
               VALUES (${partnerId}, 'adjust', ${programme}, ${amount}, 'E2E commission', 'operator-e2e', 'operator-e2e-2',
                       (date_trunc('month', now() AT TIME ZONE 'Asia/Colombo') - interval '10 days') AT TIME ZONE 'Asia/Colombo')`;
    }
  });
}

test('an operator books, pays and records a returned payout; the partner sees it in the Hub', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await makePayee();
  await makePartner(payee.authId);
  await login(page, owner.email, owner.password);

  // Book last month: a purchase bill for each programme (commission, support share), in its own expense account, to the partner's supplier party in the billing company. The app's housekeeping may
  // have booked it already; booking again changes nothing.
  await open(page, HOME);
  await page.getByRole('button', { name: 'Book ended months' }).click();
  await expect(toast(page)).toContainText(/booked/i, TOAST);
  // When housekeeping is booking at the same moment, the button returns while the second bill is still being posted.
  await expect.poll(async () => (await sql`SELECT 1 FROM partner_commission_bookings WHERE partner_id = ${partnerId}`).length, TOAST).toBe(2);
  const bookings = await sql<{ document_id: string; amount: string; programme: string; party_id: string }[]>`
    SELECT b.document_id, b.amount::text AS amount, b.programme, p.party_id FROM partner_commission_bookings b
      JOIN partner_billing_parties p ON p.partner_id = b.partner_id AND p.billing_tenant_id = b.billing_tenant_id
     WHERE b.partner_id = ${partnerId} ORDER BY b.programme`;
  const bills = await sql<{ document_type: string; total: string; posted: boolean; account: string }[]>`
    SELECT d.document_type, d.total::text AS total, d.posted_at IS NOT NULL AS posted, a.code AS account
      FROM partner_commission_bookings b JOIN business_documents d ON d.id = b.document_id
      JOIN journal_entries j ON j.transaction_id = d.transaction_id JOIN journal_lines jl ON jl.journal_entry_id = j.id AND jl.side = 'debit' JOIN accounts a ON a.id = jl.account_id
     WHERE b.partner_id = ${partnerId} ORDER BY b.programme`;
  expect(bookings.map((b) => [b.programme, b.amount])).toEqual([['referral', '7000.00'], ['support', '3000.00']]);
  expect(bills.map((b) => ({ ...b }))).toEqual([
    { document_type: 'purchase', total: '7000.00', posted: true, account: '6050' },
    { document_type: 'purchase', total: '3000.00', posted: true, account: '6055' },
  ]);
  const documents = bookings.map((b) => b.document_id);

  // The partner's supplier settings keep 5% withholding tax.
  await sql`UPDATE parties SET wht_rate_bp = 500, wht_threshold = 0, wht_kind = 'Commission' WHERE id = ${bookings[0]!.party_id}`;
  await open(page, HOME);
  const payable = page.getByRole('region', { name: 'Who can be paid' }).getByRole('row').filter({ hasText: name });
  await expect(payable).toContainText('Ready');
  await expect(payable).toContainText('LKR 10,000.00');

  // Draft and approve (under the second-approval limit).
  await page.getByRole('button', { name: /Draft a run/ }).click();
  await expect(toast(page)).toContainText(/drafted/i, TOAST);
  const lines = page.getByRole('region', { name: 'Partners in the run' });
  const line = lines.getByRole('row').filter({ hasText: name });
  await expect(line).toContainText('LKR 500.00');
  await expect(line).toContainText('LKR 9,500.00');
  await page.getByRole('region', { name: 'Payout runs' }).getByRole('button', { name: 'Approve' }).click();
  await expect(toast(page)).toContainText(/Approved/, TOAST);

  // The bank file has the account number in clear and the net amount.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Bank file' }).click()]);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv).toContain(ACCOUNT);
  expect(csv).toContain('9500.00');
  await checkLayout(page, 'control-room-approved-run');

  // Mark paid: a supplier payment of the bill with the tax kept.
  await open(page, HOME);
  await lines.getByLabel('Bank reference').fill(bankRef);
  await lines.getByRole('button', { name: 'Mark paid' }).click();
  await expect(toast(page)).toContainText(/Paid/, TOAST);
  const [paid] = await sql<{ status: string; payments: number; kept: string | null; balance: string }[]>`
    SELECT l.status, (SELECT count(*)::int FROM partner_payout_line_payments p WHERE p.line_id = l.id) AS payments,
           (SELECT sum(w.amount)::text FROM partner_payout_line_payments p JOIN withholding_deductions w ON w.payment_transaction_id = p.payment_transaction_id WHERE p.line_id = l.id) AS kept,
           public.partner_payable_balance(${partnerId})::text AS balance
      FROM partner_payout_lines l WHERE l.partner_id = ${partnerId}`;
  expect(paid).toEqual({ status: 'paid', payments: 2, kept: '500.00', balance: '0.00' });
  const [doc] = await sql<{ balance_due: string }[]>`SELECT sum(balance_due)::text AS balance_due FROM business_documents WHERE id = ANY (${documents})`;
  expect(doc?.balance_due).toBe('0.00');

  await open(page, HOME);
  await page.getByRole('region', { name: 'Payout runs' }).getByRole('row').filter({ hasText: bankRef }).getByRole('button', { name: 'Partners' }).click();
  await checkLayout(page, 'control-room-payouts');

  // The partner's owner sees the payout in the Hub and downloads the month's statement.
  const hub = await browser.newContext({ baseURL: new URL(page.url()).origin, acceptDownloads: true });
  const partnerPage = await hub.newPage();
  await login(partnerPage, payee.email, payee.password);
  await open(partnerPage, '/hub/payouts');
  await expect(partnerPage.getByRole('row').filter({ hasText: 'LKR 9,500.00' })).toContainText('Paid');
  await checkLayout(partnerPage, 'hub-payouts');
  await partnerPage.getByRole('tab', { name: 'Statements' }).click();
  await checkLayout(partnerPage, 'hub-statements');
  const [statement] = await Promise.all([partnerPage.waitForEvent('download'), partnerPage.getByRole('link', { name: 'Download CSV' }).click()]);
  expect(readFileSync((await statement.path())!, 'utf8')).toContain('Opening payable balance');
  await hub.close();

  // The bank returns the transfer: the payment is reversed, the money is owed again and payouts are held.
  await open(page, HOME);
  await page.getByRole('region', { name: 'Payout runs' }).getByRole('row').filter({ hasText: bankRef }).getByRole('button', { name: 'Partners' }).click();
  await lines.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Returned by bank' }).click();
  await answer(page, 'Account closed', 'Record return');
  await expect(toast(page)).toContainText(/Recorded/, TOAST);
  const [back] = await sql<{ status: string; balance: string; held: boolean; open: string }[]>`
    SELECT l.status, public.partner_payable_balance(${partnerId})::text AS balance,
           EXISTS (SELECT 1 FROM partner_payout_holds h WHERE h.partner_id = ${partnerId} AND h.released_at IS NULL) AS held,
           (SELECT sum(balance_due)::text FROM business_documents WHERE id = ANY (${documents})) AS open
      FROM partner_payout_lines l WHERE l.partner_id = ${partnerId}`;
  expect(back).toEqual({ status: 'returned', balance: '10000.00', held: true, open: '10000.00' });
  await open(page, HOME);
  await expect(page.getByRole('region', { name: 'Holds' })).toContainText(name);
});
