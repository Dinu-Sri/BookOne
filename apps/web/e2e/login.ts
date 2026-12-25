import type { Page } from '@playwright/test';
import { totpCode, totpStep } from '../../../packages/auth/src/totp';

/** Authenticator keys set up in this run, by email: the helper plays the person's phone (two-factor sign-in, v2.76.0). */
const keys = new Map<string, { secret: string; lastStep: number }>();

/** A person a test gave an authenticator in the database (a partner owner must have one before the role goes live). */
export function rememberAuthenticator(email: string, secret: string) {
  keys.set(email, { secret, lastStep: 0 });
}

export async function freshCode(email: string): Promise<string> {
  const key = keys.get(email)!;
  // A code is never accepted twice: wait for the next 30-second step after the last one used.
  while (totpStep(Date.now()) <= key.lastStep) await new Promise((r) => setTimeout(r, 1000));
  key.lastStep = totpStep(Date.now());
  return totpCode(key.secret, Date.now());
}

/**
 * Sign in and wait until the app has settled. After a sign-in the auth client loads the target page in full while the
 * router also moves there; the URL changes before that load ends, and a page.goto() in between is interrupted by it.
 * A Control Room operator must use two-factor sign-in: the first time, the helper sets up the authenticator from the key
 * the page shows; later, it enters a code from that key.
 */
export async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await Promise.all([page.waitForEvent('load', { timeout: 30_000 }), page.getByTestId('login-submit').click()]);
  // Either the app opens, or (after the page reloads) the two-factor step asks for setup or a code.
  const setUp = page.getByRole('button', { name: 'Set up the authenticator' });
  const codeField = page.locator('#two-factor-code');
  const next = await Promise.race([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 }).then(() => 'app' as const, () => null),
    setUp.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'setup' as const, () => null),
    codeField.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'code' as const, () => null),
  ]);
  if (next === 'setup') {
    await setUp.click();
    const key = page.locator('.two-factor-key code');
    await key.waitFor({ state: 'visible' });
    keys.set(email, { secret: ((await key.textContent()) ?? '').replace(/\s/g, ''), lastStep: 0 });
    await page.locator('#two-factor-setup-code').fill(await freshCode(email));
    await page.getByRole('button', { name: 'Turn on', exact: true }).click();
    await page.getByRole('button', { name: /I have saved them/ }).click();
  } else if (next === 'code') {
    if (!keys.has(email)) throw new Error(`${email} has two-factor sign-in from an earlier run: remove its authenticator first.`);
    await codeField.fill(await freshCode(email));
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  }
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.waitForLoadState('load');
}
