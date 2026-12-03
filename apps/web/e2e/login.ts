import type { Page } from '@playwright/test';

/**
 * Sign in and wait until the app has settled. After a sign-in the auth client loads the target page in full while the
 * router also moves there; the URL changes before that load ends, and a page.goto() in between is interrupted by it.
 */
export async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await Promise.all([page.waitForEvent('load', { timeout: 30_000 }), page.getByTestId('login-submit').click()]);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
}
