/**
 * Departments after posting and from outside (v2.101.0, guard G33; docs/DEPARTMENTS_DESIGN.md DP3): an amount moves between
 * departments without changing its account, and a supplier bill from the Document Inbox reaches the department it names.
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
const sales = { id: randomUUID(), name: `Sales ${tag}`, code: `S${tag}` };
const workshop = { id: randomUUID(), name: `Workshop ${tag}`, code: `W${tag}` };
const supplier = `Repair supplier ${tag}`;

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  for (const d of [sales, workshop]) await sql`INSERT INTO departments (id, tenant_id, name, code) VALUES (${d.id}, ${tenantId}, ${d.name}, ${d.code})`;
  await sql`INSERT INTO department_settings (tenant_id, mode) VALUES (${tenantId}, 'optional') ON CONFLICT (tenant_id) DO UPDATE SET mode = 'optional', required_since = NULL`;
  await sql`INSERT INTO agent_bridge_settings (tenant_id, enabled, draft_only, posting_disabled) VALUES (${tenantId}, '1', '0', '0')
    ON CONFLICT (tenant_id) DO UPDATE SET enabled = '1', draft_only = '0', posting_disabled = '0'`;
  await sql`INSERT INTO parties (tenant_id, name, is_vendor) VALUES (${tenantId}, ${supplier}, '1')`;
});
// The other specs share this company: departments and AI tools off again.
test.afterAll(async () => {
  await sql`UPDATE department_settings SET mode = 'off' WHERE tenant_id = ${tenantId}`;
  await sql`UPDATE agent_bridge_settings SET enabled = '0', draft_only = '1', posting_disabled = '1' WHERE tenant_id = ${tenantId}`;
  await sql.end({ timeout: 5 });
});

async function choose(page: Page, id: string, option: string | RegExp) {
  await page.locator(`#${id}`).click();
  await page.getByRole('option', { name: option }).first().click();
}
const linesOf = async (description: string) =>
  (
    await sql<{ code: string; side: string; amount: string; department: string | null }[]>`
      SELECT a.code, l.side, l.amount::text, d.name AS department FROM transactions t JOIN journal_entries e ON e.transaction_id = t.id JOIN journal_lines l ON l.journal_entry_id = e.id
        JOIN accounts a ON a.id = l.account_id LEFT JOIN departments d ON d.id = l.department_id
       WHERE t.tenant_id = ${tenantId} AND t.description = ${description} ORDER BY l.side, d.name`
  ).map((l) => [l.code, l.side, Number(l.amount), l.department]);

test('an amount moves between departments, and the account keeps its total', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);
  const accounts = await sql<{ code: string; type: string }[]>`
    SELECT code, type FROM accounts WHERE tenant_id = ${tenantId} AND voided_at IS NULL AND type IN ('expense', 'liability') AND coreguard.general_journal_refusal(tenant_id, id) IS NULL ORDER BY code`;
  const expense = accounts.find((a) => a.type === 'expense')!.code;

  await open(page, '/journal/new');
  await page.locator('#journal-reason').fill(`Rent ${tag}`);
  await choose(page, 'journal-account-1', new RegExp(`^${expense} `));
  await page.locator('#journal-dr-1').fill('1200');
  await choose(page, 'journal-account-2', new RegExp(`^${accounts.find((a) => a.type === 'liability')!.code} `));
  await page.locator('#journal-cr-2').fill('1200');
  await choose(page, 'journal-department-1', new RegExp(sales.name));
  await page.getByRole('button', { name: 'Post entry' }).click();
  await page.waitForURL(/\/journal\?period=/, TOAST);

  await open(page, '/journal');
  await page.getByRole('link', { name: 'Move between departments' }).click();
  await expect(page.locator('#move-account')).toBeVisible(TOAST);
  await page.waitForLoadState('networkidle');
  await checkLayout(page, 'move-empty');
  await choose(page, 'move-account', new RegExp(`^${expense} `));
  const preview = page.getByRole('region', { name: 'Before and after' });
  await expect(preview.getByRole('row', { name: new RegExp(sales.name) })).toContainText('1,200.00', TOAST);
  await choose(page, 'move-from', new RegExp(sales.name));
  await choose(page, 'move-to-1', new RegExp(workshop.name));
  await page.locator('#move-amount-1').fill('5000');
  await expect(preview).toContainText('This is more than');
  await checkLayout(page, 'move-too-much');
  await page.locator('#move-amount-1').fill('500');
  await expect(preview).not.toContainText('This is more than');
  await expect(preview.getByRole('row', { name: new RegExp(sales.name) })).toContainText('700.00');
  await expect(preview.getByRole('row', { name: new RegExp(workshop.name) })).toContainText('500.00');
  const why = `Half for the workshop ${tag}`;
  await page.locator('#move-reason').fill(why);
  await checkLayout(page, 'move-ready');
  // The amounts themselves are on the screen, not cut off by the card (found in the pictures, 2026-12-25).
  for (const width of [1920, 1366, 768]) {
    await page.setViewportSize({ width, height: 900 });
    const card = (await preview.boundingBox())!;
    const after = (await preview.getByRole('columnheader', { name: 'After' }).boundingBox())!;
    expect(after.x + after.width, `After at ${width}`).toBeLessThanOrEqual(card.x + card.width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Move amount' }).click();
  await page.waitForURL(/\/journal\?period=/, TOAST);
  expect(await linesOf(why)).toEqual([[expense, 'credit', 500, sales.name], [expense, 'debit', 500, workshop.name]]);
  await page.waitForLoadState('networkidle');
  await checkLayout(page, 'journal-after-move');
});

test('a bill from the Document Inbox reaches the department it names', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);
  await open(page, '/purchase/inbox');
  await page.locator('#inbox-file').setInputFiles({ name: `bill-${tag}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`) });
  await page.getByRole('button', { name: 'Receive document' }).click();
  await page.waitForURL(/\/purchase\/inbox\/[0-9a-f-]{36}/, TOAST);
  await expect(page.locator('#facts-department')).toBeVisible(TOAST);
  await page.waitForLoadState('networkidle');
  await page.locator('#facts-supplier').fill(supplier);
  await page.locator('#facts-number').fill(`B-${tag}`);
  await page.locator('#facts-date').fill(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10));
  await page.locator('#facts-net').fill('800');
  await page.locator('#facts-gross').fill('800');
  await page.locator('#facts-desc').fill(`Repair ${tag}`);
  await choose(page, 'facts-department', new RegExp(workshop.name));
  // Not known yet: BookOne asks, and offers no preview or approval until a person answers.
  await page.locator('#facts-paid').selectOption('unknown');
  await page.locator('#facts-kind').selectOption('service_expense');
  await checkLayout(page, 'inbox-facts');
  await page.getByRole('button', { name: 'Save facts and continue' }).click();
  // The saved facts answer the file reader's other questions; one is left.
  await expect(page.getByRole('button', { name: 'Answer' })).toHaveCount(1, TOAST);
  await expect(page.getByText('Is this invoice still unpaid?')).toBeVisible(TOAST);
  await expect(page.getByRole('button', { name: 'Calculate preview' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Answer' }).click();
  await page.getByRole('button', { name: 'Calculate preview' }).click(TOAST);
  await expect(page.getByRole('button', { name: 'Approve this exact revision' })).toBeVisible(TOAST);
  await expect(page.getByText(`department ${workshop.code}`)).toBeVisible();
  await checkLayout(page, 'inbox-proposal');
  await page.getByRole('button', { name: 'Approve this exact revision' }).click();
  await page.getByRole('button', { name: 'Commit purchase bill once' }).click(TOAST);
  await expect
    .poll(
      () => sql<{ name: string | null; amount: string }[]>`
        SELECT d.name, l.amount::numeric(12,2)::text AS amount FROM business_documents b JOIN business_document_lines x ON x.document_id = b.id AND x.description = ${`Repair ${tag}`}
          JOIN journal_entries e ON e.transaction_id = b.transaction_id JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id AND a.type = 'expense'
          LEFT JOIN departments d ON d.id = l.department_id WHERE b.tenant_id = ${tenantId}`.then((r) => r.map((x) => [x.name, x.amount])),
      { timeout: 60_000 },
    )
    .toEqual([[workshop.name, '800.00']]);
});
