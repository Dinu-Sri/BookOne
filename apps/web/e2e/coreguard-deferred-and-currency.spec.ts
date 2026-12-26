/**
 * Income earned over time and foreign currency on the real app (v2.106.0, migrations 125 and 126, guards G21 and G34;
 * docs/DEFERRED_REVENUE_DESIGN.md, docs/FOREIGN_CURRENCY_DESIGN.md): a USD invoice of last month is valued at its end and paid at
 * another rate, and a year of support is released month by month.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { login } from './login';
import { checkLayout, open, toast, TOAST } from './partner-e2e';

const databaseUrl = process.env.COREGUARD_ADMIN_DATABASE_URL || process.env.DATABASE_URL || '';
const tenantId = process.env.COREGUARD_BROWSER_TENANT_A ?? '';
test.skip(!databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let before: { is_on: boolean } | undefined;
const tag = randomUUID().slice(0, 6);
const buyer = `Overseas Buyer ${tag}`;
const support = `Year of support ${tag}`;

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  [before] = await sql<{ is_on: boolean }[]>`SELECT is_on FROM fx_settings WHERE tenant_id = ${tenantId}`;
});
// The other specs share this company: the currency field goes away again.
test.afterAll(async () => {
  await sql`UPDATE fx_settings SET is_on = ${before?.is_on ?? false} WHERE tenant_id = ${tenantId}`;
  await sql.end({ timeout: 5 });
});

/** Chooses in a registry SelectField by its id. */
async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole('option', { name: option }).first().click();
}

/** A new sales invoice with one typed service line. */
async function startInvoice(page: Page, date: string, service: string, price: string) {
  await open(page, '/sales/invoices/new');
  await page.locator('input[name=partyNameOverride]').fill(buyer);
  await page.locator('input[name=issueDate]').fill(date);
  const search = page.getByPlaceholder('Type SKU, name, or free-text description…');
  await search.fill(service);
  await search.press('Enter');
  await page.getByLabel('Product type').first().selectOption('service');
  await page.locator('input[name=line_0_unitPrice]').fill(price);
}
const post = (page: Page) => page.getByRole('button', { name: 'Post', exact: true }).click();
const documentOf = async (description: string) =>
  (await sql<{ id: string; total: string; fx_total: string | null; fx_rate: string | null; balance_due: string }[]>`
    SELECT d.id, d.total::text, d.fx_total::text, d.fx_rate::text, d.balance_due::text FROM business_documents d JOIN business_document_lines l ON l.document_id = d.id
     WHERE d.tenant_id = ${tenantId} AND l.description = ${description} AND d.posted_at IS NOT NULL`)[0];
const balance = async (code: string) =>
  Number((await sql<{ v: string }[]>`SELECT COALESCE(SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS v FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.tenant_id = ${tenantId} AND a.code = ${code} AND l.voided_at IS NULL`)[0]!.v);

test('a USD invoice is valued at month end and paid; a year of support is earned month by month', async ({ page }) => {
  test.setTimeout(480_000);
  const [{ day, month }] = (await sql<{ day: string; month: string }[]>`
    SELECT to_char(m, 'YYYY-MM') || '-20' AS day, to_char(m, 'YYYY-MM') AS month FROM (SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Colombo') - interval '1 month' AS m) x`) as [{ day: string; month: string }];
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);

  // 1. Off: the invoice has no currency.
  await open(page, '/sales/invoices/new');
  await expect(page.locator('#doc-currency')).toHaveCount(0);
  await open(page, '/foreign-currency#settings');
  await checkLayout(page, 'fx-settings');
  await page.locator('#fx-on').check({ force: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toast(page)).toContainText(/saved/i, TOAST);

  // 2. USD 1,500 at 303.00.
  const design = `Design work ${tag}`;
  await startInvoice(page, day, design, '1500');
  await choose(page, 'doc-currency', 'USD');
  await page.locator('#doc-rate').fill('303');
  await page.locator('#doc-rate').blur();
  await page.locator('input[name=line_0_unitPrice]').fill('1500');
  await checkLayout(page, 'fx-invoice-form');
  await post(page);
  await expect.poll(async () => (await documentOf(design))?.fx_rate, TOAST).toBeTruthy();
  const invoice = (await documentOf(design))!;
  const usd = Number(invoice.fx_total);
  expect(usd).toBeGreaterThanOrEqual(1500);
  expect(Number(invoice.total)).toBeCloseTo(usd * 303, 1);
  await open(page, `/sales/invoices/${invoice.id}`);
  await expect(page.getByText(/In LKR at/).first()).toBeVisible(TOAST);
  await checkLayout(page, 'fx-invoice');
  // The print has the currency of the invoice, and its total in LKR.
  await open(page, `/sales/invoices/${invoice.id}/print`);
  await expect(page.getByText(/USD/).first()).toBeVisible(TOAST);
  await expect(page.getByText(/in LKR at 303/i).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('fx-print.png'), fullPage: true });

  // 3. Valued at 305.00 on the last day of the month, and taken back on the next day.
  await open(page, '/foreign-currency#open');
  await expect(page.getByRole('region', { name: 'Customers owe' })).toContainText(buyer);
  await checkLayout(page, 'fx-open');
  await open(page, `/foreign-currency?month=${month}#month`);
  await page.locator('#fx-close-USD').fill('305');
  await checkLayout(page, 'fx-month-end');
  await page.getByRole('button', { name: /^Value / }).click();
  const confirm = page.getByRole('dialog').getByRole('button').last();
  if (await confirm.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await confirm.click();
  await expect(page.getByRole('region', { name: 'Posted' })).toContainText('305', TOAST);
  await checkLayout(page, 'fx-month-valued');
  expect(await balance('1305')).toBe(0);

  // 4. Paid at 301.00: a loss of 2.00 a dollar.
  await open(page, '/sales/payments/new');
  const row = page.getByRole('row').filter({ hasText: buyer });
  await row.getByRole('checkbox').check();
  await row.getByLabel(/^Rate,/).fill('301');
  await expect(row).toContainText('Exchange loss');
  await checkLayout(page, 'fx-receive');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect.poll(async () => (await documentOf(design))!.balance_due, TOAST).toBe('0.00');
  const [settled] = await sql<{ cash: string; gain: string }[]>`SELECT cash_amount::text AS cash, difference::text AS gain FROM fx_settlements WHERE document_id = ${invoice.id}`;
  expect({ cash: Number(settled!.cash), gain: Number(settled!.gain) }).toEqual({ cash: Math.round(usd * 301 * 100) / 100, gain: -Math.round(usd * 2 * 100) / 100 });
  for (const tab of ['gains', 'rates']) {
    await open(page, `/foreign-currency#${tab}`);
    await checkLayout(page, `fx-${tab}`);
  }

  // 5. A supplier's bill and a payment to a supplier have the same fields.
  await open(page, '/purchase/purchases/new');
  await choose(page, 'doc-currency', 'CNY');
  await expect(page.locator('#doc-rate')).toBeVisible();
  await checkLayout(page, 'fx-purchase-form');
  await open(page, '/purchase/import/new');
  await expect(page.locator('#doc-currency')).toBeVisible(TOAST);
  await checkLayout(page, 'fx-import-form');

  // 6. A year of support from last month: 120,000, earned 10,000 a month.
  await startInvoice(page, day, support, '120000');
  await page.getByText('Income earned over time').click();
  await page.locator('#earn-0').check({ force: true });
  await page.locator('#earn-months-0').fill('12');
  await checkLayout(page, 'earn-over-form');
  await post(page);
  await expect.poll(async () => (await documentOf(support))?.id, TOAST).toBeTruthy();
  const year = (await documentOf(support))!;
  await open(page, '/sales/deferred-revenue');
  await expect(page.getByRole('region', { name: 'Next release' })).toContainText(buyer);
  await checkLayout(page, 'deferred-release');
  await page.getByRole('button', { name: /^Release / }).click();
  const yes = page.getByRole('dialog').getByRole('button').last();
  if (await yes.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await yes.click();
  const released = () => sql<{ amount: string }[]>`SELECT r.amount::text AS amount FROM deferred_revenue_releases r JOIN deferred_revenue_schedules s ON s.id = r.schedule_id WHERE s.document_id = ${year.id}`;
  await expect.poll(async () => (await released()).map((r) => Number(r.amount)), TOAST).toEqual([10000]);
  await open(page, '/sales/deferred-revenue');
  await checkLayout(page, 'deferred-released');
  await open(page, '/sales/deferred-revenue#posts');
  await checkLayout(page, 'deferred-posts');
  await open(page, '/sales/deferred-revenue#schedules');
  await checkLayout(page, 'deferred-schedules');
  await page.getByRole('region', { name: 'Schedules' }).getByRole('row').filter({ hasText: buyer }).getByRole('link').first().click();
  await page.waitForURL(/deferred-revenue\/[0-9a-f-]{36}/, TOAST);
  await checkLayout(page, 'deferred-schedule');
  await open(page, `/sales/invoices/${year.id}`);
  await checkLayout(page, 'deferred-invoice');
  await open(page, '/company/sales');
  await checkLayout(page, 'sales-settings');
});
