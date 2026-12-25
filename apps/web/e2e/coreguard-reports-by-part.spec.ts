/**
 * Reports by location, brand and department on the real app (docs/DEPARTMENTS_DESIGN.md DP2): two shops with their own
 * expenses, side by side and one at a time, in the ledger list, in print and in Excel.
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
const tag = randomUUID().slice(0, 6);
const kandy = { id: randomUUID(), name: `Kandy shop ${tag}` };
const galle = { id: randomUUID(), name: `Galle shop ${tag}` };

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  for (const shop of [kandy, galle]) await sql`INSERT INTO locations (id, tenant_id, name) VALUES (${shop.id}, ${tenantId}, ${shop.name})`;
});
// The other specs share this company: no form may ask for these shops afterwards.
test.afterAll(async () => {
  await sql`UPDATE locations SET status = 'archived', voided_at = now() WHERE id IN (${kandy.id}, ${galle.id})`;
  await sql.end({ timeout: 5 });
});

async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole('option', { name: option }).first().click();
}

async function spend(page: Page, shop: string, amount: string) {
  const what = `Rent ${shop}`;
  await open(page, '/');
  await page.getByPlaceholder('Supplier name').fill('Landlord');
  await page.getByPlaceholder('1,500.00').fill(amount);
  await page.getByPlaceholder(/Office supplies/).fill(what);
  if (await page.locator('#entry-brand').count()) await choose(page, 'entry-brand', /.+/);
  await choose(page, 'entry-location', shop);
  await page.locator('.entry-submit-bar button[type=submit]').click();
  await expect
    .poll(async () => (await sql`SELECT 1 FROM transactions WHERE tenant_id = ${tenantId} AND description = ${what}`).length, TOAST)
    .toBe(1);
}

/** The amount of a line under a column of the side-by-side table. */
async function amountOf(page: Page, line: string, column: string) {
  const table = page.locator('.sp-table');
  const at = (await table.locator('thead th').evaluateAll((ths, name) => ths.findIndex((t) => t.textContent!.trim() === name), column)) - 1;
  return (await table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: line, exact: true }) }).first().locator('td').nth(at).textContent())!.trim();
}

test('reports: two shops side by side, one at a time, in the ledger, in print and in Excel', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);
  await spend(page, kandy.name, '2500');
  await spend(page, galle.name, '1000');

  // 1. Side by side: each shop has its own amount, and the whole agrees with the ledger.
  await open(page, '/reports?report=split&by=location&period=this_month');
  await expect(page.getByRole('heading', { name: 'Profit or loss by location' })).toBeVisible(TOAST);
  expect(await amountOf(page, 'Profit for the period', kandy.name)).toBe('(2,500.00)');
  expect(await amountOf(page, 'Profit for the period', galle.name)).toBe('(1,000.00)');
  await expect(page.locator('.rp-check.is-ok')).toBeVisible();
  await checkLayout(page, 'split-location');
  await page.locator('.sp-toggle').last().click();
  await expect(page.locator('.sp-account').first()).toBeVisible();
  await checkLayout(page, 'split-open');
  // The columns that stay in place cover no shop: the first shop's profit is what a person sees there.
  for (const width of [1920, 1366, 768]) {
    await page.setViewportSize({ width, height: 1024 });
    const covered = await page.locator('.sp-table .fs-total td').first().evaluate((td) => {
      td.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = td.getBoundingClientRect();
      return document.elementFromPoint(r.right - 12, r.top + r.height / 2) !== td;
    });
    expect(covered, `the first shop at ${width}`).toBe(false);
    // On a tablet the total scrolls with the shops instead of lying over them.
    expect(await page.locator('.sp-table .sp-total').first().evaluate((el) => getComputedStyle(el).position), `${width}`).toBe(width > 1100 ? 'sticky' : 'static');
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // 2. One shop only.
  await open(page, '/reports?report=pnl&period=this_month');
  await choose(page, 'rp-location', kandy.name);
  await page.waitForURL(/location=/, TOAST);
  await expect(page.getByText(`Only ${kandy.name}`)).toBeVisible(TOAST);
  await expect(page.locator('.fs-table').getByText('(2,500.00)').last()).toBeVisible(TOAST);
  await checkLayout(page, 'pnl-one-shop');

  // 3. The ledger list keeps the choice.
  await open(page, `/reports?report=ledger&period=this_month&location=${galle.id}`);
  await expect(page.locator('.rp-table tbody tr')).toHaveCount(1, TOAST);
  await expect(page.locator('.rp-table tbody tr')).toContainText('1,000.00');
  await checkLayout(page, 'ledger-one-shop');

  // 4. Print and Excel.
  await open(page, '/reports/print?report=split&by=location&period=this_month');
  await expect(page.getByRole('heading', { name: 'Profit or loss by location' }).first()).toBeVisible(TOAST);
  await expect(page.locator('.fsp-page').first()).toContainText(kandy.name);
  await page.screenshot({ path: test.info().outputPath('split-print.png'), fullPage: true });
  for (const query of [`by=location`, `location=${kandy.id}`]) {
    const file = await page.request.get(`/api/reports/export?period=this_month&${query}`);
    expect(file.status(), query).toBe(200);
    expect((await file.body()).subarray(0, 2).toString(), query).toBe('PK');
  }
});
