/**
 * Departments on the real app (v2.99.0, migration 115, guard G32; docs/DEPARTMENTS_DESIGN.md DP1): the owner makes the list, turns it
 * on, and the forms ask for a department; the ledger keeps it on income and expense lines only.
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
const tag = randomUUID().slice(0, 6);
const sales = `Sales ${tag}`;
const workshop = `Workshop ${tag}`;
const repairs = `Repairs ${tag}`;

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
});
// The other specs share this company: departments off again, and no defaults left.
test.afterAll(async () => {
  await sql`UPDATE department_settings SET mode = 'off', required_since = NULL WHERE tenant_id = ${tenantId}`;
  await sql`UPDATE accounts SET requires_department_since = NULL WHERE tenant_id = ${tenantId} AND requires_department_since IS NOT NULL`;
  await sql`UPDATE locations SET default_department_id = NULL WHERE tenant_id = ${tenantId} AND default_department_id IS NOT NULL`;
  await sql`UPDATE tenant_memberships SET default_department_id = NULL WHERE tenant_id = ${tenantId} AND default_department_id IS NOT NULL`;
  await sql.end({ timeout: 5 });
});

/** Chooses in a registry SelectField by its id. */
async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole('option', { name: option }).first().click();
}
const linesOf = (description: string) => sql<{ type: string; department: string | null }[]>`
  SELECT a.type, d.name AS department FROM transactions t JOIN journal_entries e ON e.transaction_id = t.id JOIN journal_lines l ON l.journal_entry_id = e.id
    JOIN accounts a ON a.id = l.account_id LEFT JOIN departments d ON d.id = l.department_id
   WHERE t.tenant_id = ${tenantId} AND t.description = ${description} ORDER BY a.type`;

test('departments: the list, the setting, and the forms that ask', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);

  // 1. Off: no form shows the field.
  await open(page, '/sales/invoices/new');
  await expect(page.locator('#department')).toHaveCount(0);

  // 2. The list, with a sub-department. A name is used once.
  await open(page, '/company/departments');
  const add = async (name: string, partOf?: string) => {
    await page.getByRole('button', { name: 'New department' }).click();
    const form = page.getByRole('form', { name: 'New department' });
    await form.getByLabel('Name').fill(name);
    if (partOf) await choose(page, 'dep-parent', partOf);
    await form.getByRole('button', { name: 'Add', exact: true }).click();
  };
  await add(sales);
  await expect(toast(page)).toContainText('Department added', TOAST);
  await expect(page.getByRole('row', { name: new RegExp(sales) })).toBeVisible();
  await add(sales.toUpperCase());
  await expect(toast(page)).toContainText('already has this name', TOAST);
  await checkLayout(page, 'departments-new');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await add(workshop);
  await expect(page.getByRole('row', { name: new RegExp(workshop) })).toBeVisible(TOAST);
  await add(repairs, workshop);
  await expect(page.getByRole('row', { name: new RegExp(repairs) })).toBeVisible(TOAST);
  await page.getByRole('button', { name: `Archive ${workshop}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(toast(page)).toContainText('Archive its sub-departments first', TOAST);
  await checkLayout(page, 'departments-list');

  // 3. Always needed.
  await page.getByRole('tab', { name: 'Settings' }).click();
  await choose(page, 'dep-mode', 'On, always needed');
  await checkLayout(page, 'departments-settings');
  await page.getByRole('form', { name: 'Department settings' }).getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toContainText('Saved', TOAST);
  await page.getByRole('tab', { name: 'Usual departments' }).click();
  await checkLayout(page, 'departments-usual');
  await page.getByRole('tab', { name: 'Accounts' }).click();
  await checkLayout(page, 'departments-accounts');

  // 4. A journal entry asks, then keeps the department on the expense line only.
  const accounts = await sql<{ code: string; type: string }[]>`
    SELECT code, type FROM accounts WHERE tenant_id = ${tenantId} AND voided_at IS NULL AND type IN ('expense', 'liability') AND coreguard.general_journal_refusal(tenant_id, id) IS NULL ORDER BY code`;
  const reason = `Department entry ${tag}`;
  await open(page, '/journal/new');
  await page.locator('#journal-reason').fill(reason);
  await choose(page, 'journal-account-1', new RegExp(`^${accounts.find((a) => a.type === 'expense')!.code} `));
  await page.locator('#journal-dr-1').fill('1200');
  await choose(page, 'journal-account-2', new RegExp(`^${accounts.find((a) => a.type === 'liability')!.code} `));
  await page.locator('#journal-cr-2').fill('1200');
  await expect(page.getByText('Not for this account')).toBeVisible();
  await page.getByRole('button', { name: 'Post entry' }).click();
  await expect(page.locator('#journal-entry .form-error')).toContainText('Choose a department', TOAST);
  await checkLayout(page, 'journal-department');
  // Nothing may stick out, and nothing may be squeezed until it cannot be read.
  for (const width of [1366, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of ['journal-account-1', 'journal-department-1']) {
      expect((await page.locator(`#${id}`).boundingBox())!.width, `${id} at ${width}`).toBeGreaterThan(140);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await choose(page, 'journal-department-1', new RegExp(repairs));
  await page.getByRole('button', { name: 'Post entry' }).click();
  await page.waitForURL(/\/journal\?period=/, TOAST);
  expect(await linesOf(reason)).toEqual([{ type: 'expense', department: repairs }, { type: 'liability', department: null }].map((r) => expect.objectContaining(r)));

  // 5. Simple Entry: the same.
  const what = `Office rent ${tag}`;
  await open(page, '/');
  await expect(page.locator('#entry-department')).toBeVisible(TOAST);
  await page.getByPlaceholder('Supplier name').fill('Landlord');
  await page.getByPlaceholder('1,500.00').fill('2500');
  await page.getByPlaceholder(/Office supplies/).fill(what);
  for (const id of ['entry-brand', 'entry-location']) {
    if (await page.locator(`#${id}`).count()) await choose(page, id, /.+/);
  }
  await checkLayout(page, 'simple-entry-department');
  await page.locator('.entry-submit-bar button[type=submit]').click();
  await expect(page.locator('.entry-result.error')).toContainText('Choose a department', TOAST);
  await choose(page, 'entry-department', new RegExp(sales));
  await page.locator('.entry-submit-bar button[type=submit]').click();
  await expect.poll(async () => (await linesOf(what)).map((l) => [l.type, l.department]), TOAST).toEqual([['asset', null], ['expense', sales]]);

  // 6. The documents show the field, and it fits.
  for (const [name, url] of [['invoice', '/sales/invoices/new'], ['sales-return', '/sales/returns/new'], ['bill', '/purchase/bills/new']] as const) {
    await open(page, url);
    await expect(page.locator('#department')).toBeVisible(TOAST);
    await checkLayout(page, `${name}-department`);
  }
  await open(page, '/sales/invoices/new');
  await page.locator('#department').click();
  await expect(page.getByRole('option', { name: `${workshop} › ${repairs}` })).toBeVisible();
  await page.keyboard.press('Escape');

  // 7. A line of the invoice can belong to another department.
  const search = page.getByPlaceholder('Type SKU, name, or free-text description…');
  await search.fill(`Repair work ${tag}`);
  await search.press('Enter');
  await expect(page.locator('#line-department-0')).toContainText('As the document', TOAST);
  await choose(page, 'line-department-0', new RegExp(repairs));
  await expect(page.locator('input[name=line_0_departmentId]')).not.toHaveValue('');
  await checkLayout(page, 'invoice-line-department');
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.getByRole('button', { name: 'Remove line' })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1440, height: 900 });
});
