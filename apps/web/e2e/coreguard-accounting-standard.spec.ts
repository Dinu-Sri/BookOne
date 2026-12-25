/**
 * The accounting standard on the real app (v2.102.0, migration 119; docs/SLFRS18_PRESENTATION_DESIGN.md): the owner chooses full
 * SLFRS from this year, confirms categories, and the reports, print and Excel show SLFRS 18 with last year restated.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { login } from './login';
import { checkLayout, open, TOAST } from './partner-e2e';

const databaseUrl = process.env.COREGUARD_ADMIN_DATABASE_URL || process.env.DATABASE_URL || '';
const tenantId = process.env.COREGUARD_BROWSER_TENANT_A ?? '';
test.skip(!databaseUrl || !tenantId, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
const code = `69${String(Math.floor(Math.random() * 90) + 10)}`;
const moneyCode = `18${code.slice(2)}`;
const name = `Bank Charges ${randomUUID().slice(0, 6)}`;

/** The other specs share this company: back to its first layout. */
const reset = async () => {
  await sql`DELETE FROM statement_settings WHERE tenant_id = ${tenantId}`;
  await sql`UPDATE accounts SET statement_category = NULL WHERE tenant_id = ${tenantId}`;
};
/** Last year: sales 90,000 and bank charges 1,500, so there is something to restate. The money is on an account of this test: other specs of the company check the balance of its bank. */
async function lastYear() {
  const owner = process.env.COREGUARD_BROWSER_OWNER_EMAIL!;
  const id = async (c: string) => (await sql`SELECT id FROM accounts WHERE tenant_id = ${tenantId} AND code = ${c} AND voided_at IS NULL`)[0]!.id as string;
  const [bank, sales, charges, [user]] = [await id(moneyCode), await id('4000'), await id(code), await sql`SELECT id FROM users WHERE email = ${owner}`];
  const [tx, entry, day] = [randomUUID(), randomUUID(), '2025-09-10'];
  await sql.begin(async (t) => {
    await t`INSERT INTO transactions (id, tenant_id, user_id, accounting_type, direction, party, payment_method, amount, payment_account_id, date, description) VALUES (${tx}, ${tenantId}, ${user!.id}, 'adjustment', 'in', 'Last year', 'bank', 88500, ${bank}, ${day}, 'Last year')`;
    await t`INSERT INTO journal_entries (id, tenant_id, user_id, transaction_id, entry_date, memo) VALUES (${entry}, ${tenantId}, ${user!.id}, ${tx}, ${day}, 'Last year')`;
    await t`INSERT INTO audit_log (tenant_id, user_id, action, table_name, record_id) VALUES (${tenantId}, ${user!.id}, 'CREATE', 'transactions', ${tx})`;
    for (const [account, side, amount] of [[bank, 'debit', 88500], [charges, 'debit', 1500], [sales, 'credit', 90000]] as const)
      await t`INSERT INTO journal_lines (tenant_id, journal_entry_id, account_id, side, amount) VALUES (${tenantId}, ${entry}, ${account}, ${side}, ${amount})`;
  });
}
test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await reset();
  await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side) VALUES (${tenantId}, ${code}, ${name}, 'expense', 'debit'), (${tenantId}, ${moneyCode}, ${`Last year's money ${code}`}, 'asset', 'debit')`;
  await lastYear();
});
test.afterAll(async () => {
  // Both accounts stay: they hold last year's amounts, and reports leave deleted accounts out.
  await reset();
  await sql.end({ timeout: 5 });
});

async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole('option', { name: option }).first().click();
}
const saved = async () => (await sql`SELECT standard, early_from::text FROM statement_settings WHERE tenant_id = ${tenantId}`)[0];
const category = async () => (await sql`SELECT statement_category FROM accounts WHERE tenant_id = ${tenantId} AND code = ${code} AND voided_at IS NULL`)[0]!.statement_category;

test('accounting standard: SLFRS 18 from this year, categories, reports, print and Excel', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);
  await open(page, '/company/accounting');
  await expect(page.getByRole('heading', { name: 'Accounting standard', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Account categories' })).toHaveCount(0);
  await checkLayout(page, 'standard-sme');

  await choose(page, 'ast-standard', 'Full SLFRS');
  const early = page.locator('#ast-early');
  await early.click();
  await page.getByRole('option', { name: /^Early/ }).last().click();
  const words = (await early.textContent())!;
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await saved())?.standard, TOAST).toBe('slfrs');
  expect(words).toContain((await saved())!.early_from.slice(0, 4));

  await expect(page.getByRole('heading', { name: 'Account categories' })).toBeVisible();
  await expect(page.getByText('Please check').first()).toBeVisible();
  await checkLayout(page, 'standard-categories');
  // The buttons stay inside the card on a tablet too.
  await page.setViewportSize({ width: 768, height: 1024 });
  const [button, card] = await Promise.all([page.getByRole('button', { name: `Confirm ${name}` }).boundingBox(), page.locator('.ast-page').boundingBox()]);
  expect(button!.x + button!.width).toBeLessThanOrEqual(card!.x + card!.width);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('button', { name: /^Confirm the \d+ clear/ }).click();
  await expect(page.getByRole('button', { name: /^Confirm the \d+ clear/ })).toHaveCount(0, TOAST);
  // Bank charges wait for a person.
  expect(await category()).toBeNull();
  await choose(page, `ast-cat-${code}`, 'Financing');
  await page.getByRole('button', { name: `Confirm ${name}` }).click();
  await expect.poll(category, TOAST).toBe('financing');

  await open(page, '/reports?report=pnl&period=this_fy');
  await expect(page.getByText('Presented in the format of SLFRS 18.')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Profit before financing and income taxes' })).toBeVisible();
  await expect(page.locator('.rp-check.is-ok')).toBeVisible();
  await page.getByText('See how last year changed with SLFRS 18').click();
  // Bank charges are financing now, as the person chose; before, they were finance costs.
  await expect(page.locator('.rs-year').getByRole('row', { name: new RegExp(`${name} Finance costs`) })).toContainText('(1,500.00)');
  const profit = await page.locator('.rs-year').getByRole('row', { name: /^Profit for the period/ }).getByRole('cell').allInnerTexts();
  expect(profit[1]).toBe(profit[2]);
  expect(Number(profit[2]!.replace(/,/g, ''))).toBeGreaterThan(0);
  await checkLayout(page, 'report-slfrs18');

  await open(page, '/reports/print?report=all&period=this_fy');
  await expect(page.getByRole('heading', { name: 'Restated comparative figures' })).toBeVisible();
  await expect(page.getByText(/format of the Sri Lanka Accounting Standard SLFRS 18/)).toBeVisible();
  // A company with one director and a secretary can sign too.
  await expect(page.locator('.fsp-signs > div')).toHaveText(['Director', 'Director / Secretary', 'Accountant']);
  await page.screenshot({ path: test.info().outputPath('print-slfrs18.png'), fullPage: true });

  const excel = await page.request.get('/api/reports/export?period=this_fy');
  expect(excel.ok()).toBe(true);
  expect((await excel.body()).length).toBeGreaterThan(5_000);
});
