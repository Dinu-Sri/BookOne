/** Someone else pays a customer's invoice, and the credit goes back to who paid (guide Step 8, BR-2), on the real app. */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const tenantId = env('COREGUARD_BROWSER_TENANT_A');
const databaseUrl = env('DATABASE_URL');
const shots = env('THIRD_PARTY_SHOTS');
const SIZES = [[1920, 860], [1366, 768], [768, 1024]] as const;

test.skip(!owner.email || !databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let userId = '';
const today = new Date().toISOString().slice(0, 10);
const customer = { id: randomUUID(), name: 'Spec Daughter Ltd' };
const parent = { id: randomUUID(), name: 'Spec Parent PLC' };
const invoice = randomUUID();
const credit = randomUUID();

/** A posted invoice or return of one line, as the app writes it. */
async function document(id: string, type: 'sales_invoice' | 'sales_return', number: string, total: string, sourceId: string | null) {
  const tx = randomUUID();
  const entry = randomUUID();
  const [ar, revenue] = type === 'sales_invoice' ? ['debit', 'credit'] : ['credit', 'debit'];
  await sql.begin(async (q) => {
    const account = async (code: string) => (await q`SELECT id FROM accounts WHERE tenant_id = ${tenantId} AND code = ${code}`)[0]!.id as string;
    const [receivable, sales] = [await account('1300'), await account('4000')];
    await q`INSERT INTO transactions (id, tenant_id, user_id, accounting_type, direction, party, description, amount, currency, payment_method, payment_account_id, date, invoice_ref)
            VALUES (${tx}, ${tenantId}, ${userId}, ${type}, 'money_in', ${customer.name}, ${number}, ${total}, 'LKR', 'Credit', ${receivable}, ${today}, ${number})`;
    await q`INSERT INTO journal_entries (id, tenant_id, user_id, transaction_id, memo, entry_date, is_balanced) VALUES (${entry}, ${tenantId}, ${userId}, ${tx}, ${number}, ${today}, '1')`;
    await q`INSERT INTO journal_lines (tenant_id, journal_entry_id, account_id, side, amount, party_id)
            VALUES (${tenantId}, ${entry}, ${receivable}, ${ar!}, ${total}, ${customer.id}), (${tenantId}, ${entry}, ${sales}, ${revenue!}, ${total}, NULL)`;
    await q`INSERT INTO business_documents (id, tenant_id, user_id, party_id, transaction_id, document_type, document_number, status, issue_date, subtotal, total, paid_amount, balance_due, posted_at, source_document_id)
            VALUES (${id}, ${tenantId}, ${userId}, ${customer.id}, ${tx}, ${type}, ${number}, 'open', ${today}, ${total}, ${total}, 0, ${total}, now(), ${sourceId})`;
    await q`INSERT INTO business_document_lines (tenant_id, document_id, description, quantity, unit_price, line_total) VALUES (${tenantId}, ${id}, 'Consulting', 1, ${total}, ${total})`;
  });
}

async function login(page: Page) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(owner.email);
  await page.getByTestId('login-password').fill(owner.password);
  await page.getByTestId('login-submit').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
}

/** No sideways scroll at the three sizes of the UI rule book. */
async function fits(page: Page, name: string) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${width}`).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function choose(page: Page, label: RegExp | string, option: string | RegExp) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
  userId = (await sql`SELECT id FROM users WHERE email = ${owner.email}`)[0]!.id;
  for (const p of [customer, parent]) await sql`INSERT INTO parties (id, tenant_id, name, kind, is_customer) VALUES (${p.id}, ${tenantId}, ${p.name}, 'customer', '1')`;
  await document(invoice, 'sales_invoice', 'SPEC-INV-1', '70800.00', null);
});
test.afterAll(async () => {
  await sql.end({ timeout: 5 });
});

test('a parent company pays, the invoice says so, and the credit is refunded to the parent', async ({ page }) => {
  await login(page);
  await page.goto(`/sales/payments/new?documentId=${invoice}`);
  await expect(page.getByText(/Paid on behalf of/)).toHaveCount(0);
  await choose(page, /^Paid by/, parent.name);
  await expect(page.getByRole('heading', { name: `Paid on behalf of ${customer.name}` })).toBeVisible();
  await page.setViewportSize({ width: 768, height: 1024 });
  const amount = (await page.getByLabel('Amount received for SPEC-INV-1').boundingBox())!;
  expect(amount.x + amount.width, 'the amount is on screen at 768').toBeLessThanOrEqual(744);
  await fits(page, 'receive');

  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByText('add a reason and a reference').first()).toBeVisible();
  await choose(page, /^Who is/, 'Parent company');
  await page.getByLabel('Reference').fill('NH/PAY/2026/014');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/sales\/payments\/receipt/);
  await expect(page.getByText(`Payment received from ${parent.name} on your behalf — ref NH/PAY/2026/014`)).toBeVisible();
  await expect(page.getByText(`Received from: ${parent.name}`)).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/receipt.png`, fullPage: true });

  await page.goto(`/sales/invoices/${invoice}`);
  await expect(page.getByRole('region', { name: 'Payments' })).toContainText(`Payment received from ${parent.name} on behalf of ${customer.name} — ref NH/PAY/2026/014`);
  await fits(page, 'invoice');

  await document(credit, 'sales_return', 'SPEC-CN-1', '2360.00', invoice);
  await page.goto(`/sales/returns/${credit}`);
  const refund = page.getByRole('region', { name: 'Refund this credit' });
  await expect(refund.getByRole('combobox', { name: /^Refund to/ })).toContainText(parent.name);
  await fits(page, 'refund');
  await choose(page, /^Refund to/, new RegExp(customer.name));
  await expect(refund.getByLabel('Why not refund who paid?')).toBeVisible();
  await expect(refund.getByRole('button', { name: 'Record refund' })).toBeDisabled();
  await fits(page, 'refund-approval');
  await choose(page, /^Refund to/, parent.name);
  await refund.getByRole('button', { name: 'Record refund' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Record refund' }).click();
  await expect(page.getByRole('region', { name: 'Refunds' })).toContainText(`Refunded to ${parent.name}, who paid the invoice`);
  expect((await sql`SELECT balance_due FROM business_documents WHERE id = ${credit}`)[0]!.balance_due).toBe('0.00');
});

test('company settings: the confirmation to stop asking for a proof shows only when it is needed', async ({ page }) => {
  await login(page);
  await page.goto('/company/details');
  await choose(page, /^Type of business/, 'Gems and jewellery');
  await fits(page, 'company-details');
  await page.getByRole('button', { name: 'Save company details' }).first().click();
  await expect.poll(async () => (await sql`SELECT business_sector AS s FROM company_profiles WHERE tenant_id = ${tenantId}`)[0]?.s).toBe('gems_jewellery');

  await page.goto('/company/sales');
  await expect(page.getByText('Stop asking for a proof')).toHaveCount(0);
  await choose(page, /^Ask for a proof/, 'Not needed');
  await expect(page.getByText('Stop asking for a proof')).toBeVisible();
  await page.getByText('Payments by someone else').first().scrollIntoViewIfNeeded();
  await fits(page, 'sales-settings');
  await page.getByRole('button', { name: 'Save sales settings' }).first().click();
  await expect(page.getByText('Confirm that payments by others may be saved without a proof.').first()).toBeVisible();
  await sql`UPDATE company_profiles SET business_sector = NULL WHERE tenant_id = ${tenantId}`;
});
