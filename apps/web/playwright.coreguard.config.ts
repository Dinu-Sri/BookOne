import { defineConfig } from '@playwright/test';

const baseURL = process.env.AUTH_URL ?? 'http://127.0.0.1:3000';

export default defineConfig({
  testDir: './e2e',
  testMatch: [/coreguard-(custom-bank|bank-recon|commerce)\.spec\.ts/, /coreguard-(health|third-party|partner-payouts|partner-slice-3b|access-grants|support|resellers|reseller-daily|marketplace|server|shop-money|deferred-and-currency|departments|department-moves|accounting-standard|reports-by-part|sri-lanka-day)\.spec\.ts/],
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm exec next start -H 127.0.0.1 -p 3000',
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      AUTH_URL: baseURL,
      BETTER_AUTH_URL: baseURL,
      // The shop app's key, so coreguard-shop-money can place an order as a shop does.
      STOREFRONT_SERVICE_KEY: process.env.STOREFRONT_SERVICE_KEY ?? 'shop-key-for-ci-only-0123456789abcdef',
      AUTH_SECRET: process.env.AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET ?? 'test-secret-for-ci-only',
    },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
