/** "Today" on the real app is the day in Sri Lanka (roadmap item 22): at 00:30 on 1 April the UTC day is still 31 March. */
import { expect, test } from '@playwright/test';
import { login } from './login';
import { open } from './partner-e2e';

test.skip(!process.env.COREGUARD_BROWSER_OWNER_EMAIL, 'BLOCKED: browser seed env is missing.');
test.use({ timezoneId: 'Asia/Colombo' });

test('just after midnight, forms and lists use the new day', async ({ page }) => {
  await login(page, process.env.COREGUARD_BROWSER_OWNER_EMAIL!, process.env.COREGUARD_BROWSER_OWNER_PASSWORD!);
  await page.clock.setFixedTime(new Date('2026-03-31T19:00:00Z'));

  await open(page, '/sales/invoices');
  await page.locator('.date-range-menu, .period-trigger').first().click();
  await page.getByRole('dialog', { name: 'Select period' }).getByRole('button', { name: 'This month' }).click();
  await expect(page).toHaveURL(/from=2026-04-01/);
  await expect(page).toHaveURL(/to=2026-04-01/);

  await open(page, '/');
  await expect(page.locator('#entry-date')).toContainText('1 Apr 2026', { timeout: 30_000 });
});
