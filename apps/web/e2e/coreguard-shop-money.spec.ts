/**
 * Money of a brand website on the real app (v2.105.0, migrations 123 and 124, guards G23 and G25): the owner turns card payments on, a
 * shopper's order posts when PayHere's signed notice arrives, money that fits no order waits for staff, the payout empties the clearing
 * account, and an own web address shows its records. In a company of its own, so no other spec's figures change.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';
import { classifiedSeedValues } from '@bookone/accounting';
import { cleanupPilotSeed, insertPilotOpeningStock, seedPilotCompanies, type PilotSeed } from '../../../scripts/coreguard/seed';
import { login } from './login';
import { answer, checkLayout, open, toast, TOAST } from './partner-e2e';

const databaseUrl = process.env.COREGUARD_ADMIN_DATABASE_URL || process.env.DATABASE_URL || '';
const app = process.env.AUTH_URL ?? 'http://127.0.0.1:3000';
const shopKey = process.env.STOREFRONT_SERVICE_KEY ?? 'shop-key-for-ci-only-0123456789abcdef';
test.skip(!databaseUrl || !process.env.COREGUARD_BROWSER_TENANT_A, 'BLOCKED: browser seed env is missing.');

let sql: postgres.Sql;
let seed: PilotSeed;
let tenantId = '';
const id = { brand: randomUUID(), shop: randomUUID(), lamp: randomUUID(), conn: randomUUID(), site: randomUUID() };
const name = `shop-${id.site.slice(0, 8)}`;
const host = `${name}.bookone.lk`;
const MERCHANT = '1218888';
const SECRET = `e2e-${randomUUID()}`;
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();

test.beforeAll(async () => {
  test.setTimeout(180_000);
  seed = await seedPilotCompanies(databaseUrl);
  tenantId = seed.companies.alpha.tenantId;
  const userId = seed.companies.alpha.owner.id;
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
  await sql`UPDATE tenants SET modules = modules || ${sql.json({ sales: true, purchase: true, inventory: true, ecommerce: true })} WHERE id = ${tenantId}`;
  await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, '1', '18') ON CONFLICT DO NOTHING`;
  await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${tenantId}, 'fifo', 'block') ON CONFLICT DO NOTHING`;
  for (const [c, n, type] of [['1100', 'Bank', 'asset'], ['6600', 'Bank charges', 'expense']] as const) {
    const s = classifiedSeedValues({ code: c, name: n, type } as never) as unknown as Record<string, string>;
    await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side, subtype, purpose, is_group, is_system, is_contra, cash_flow_class, liquidity, reconcilable, control_role, is_active, version)
      SELECT ${tenantId}, ${s.code!}, ${s.name!}, ${s.type!}, ${s.normalSide!}, ${s.subtype ?? null}, ${s.purpose ?? null}, '0', '0', ${s.isContra ?? '0'}, ${s.cashFlowClass ?? null}, ${s.liquidity ?? null}, ${s.reconcilable ?? '0'}, ${s.controlRole ?? null}, '1', 1
       WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE tenant_id = ${tenantId} AND code = ${c})`;
  }
  await sql`INSERT INTO brands (id, tenant_id, name) VALUES (${id.brand}, ${tenantId}, 'Lanka Lamps')`;
  await sql`INSERT INTO locations (id, tenant_id, name, code, location_type, status, brand_id) VALUES (${id.shop}, ${tenantId}, 'Lamp shop', 'LAMP', 'shop', 'active', ${id.brand})`;
  await sql`INSERT INTO inventory_products (id, tenant_id, sku, name, product_type, unit, unit_cost, sell_price, sellable, is_active) VALUES (${id.lamp}, ${tenantId}, 'LAMP-1', 'Brass lamp', 'physical', 'each', '400.00', '1000.00', '1', '1')`;
  await sql`INSERT INTO inventory_stock_levels (tenant_id, product_id, location_id, qty_on_hand) VALUES (${tenantId}, ${id.lamp}, ${id.shop}, '10')`;
  await insertPilotOpeningStock(sql, { tenantId, userId, locationId: id.shop, items: [{ productId: id.lamp, qty: '10' }], fifoLots: true });
  await sql`INSERT INTO commerce_connections (id, tenant_id, created_by_user_id, name, kind, environment, location_id, brand_id, posting_mode) VALUES (${id.conn}, ${tenantId}, ${userId}, 'Lanka Lamps', 'bookone_site', 'live', ${id.shop}, ${id.brand}, 'posting')`;
  await sql`INSERT INTO commerce_channel_products (tenant_id, connection_id, product_id) VALUES (${tenantId}, ${id.conn}, ${id.lamp})`;
  const delivery = { rules: [{ id: 'flat', kind: 'flat', label: 'Courier', fee: '100.00' }], cod: true, bankTransfer: false, postOn: 'confirm', holdHours: 48 };
  await sql`INSERT INTO storefront_sites (id, tenant_id, brand_id, connection_id, site_name, display_name, status, delivery_rules) VALUES (${id.site}, ${tenantId}, ${id.brand}, ${id.conn}, ${name}, 'Lanka Lamps', 'live', ${sql.json(delivery)})`;
  await sql`INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, status, is_primary) VALUES (${tenantId}, ${id.site}, ${host}, 'subdomain', 'active', true)`;
  // An own address as Cloudflare left it after the first look (the call itself is tested in shop-cards-postgres.test.ts).
  await sql`INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, status, cloudflare_hostname_id, verify_name, verify_value, last_error, last_check_at)
    VALUES (${tenantId}, ${id.site}, ${`www.${name}.lk`}, 'custom', 'pending', 'cf-e2e', ${`_cf-custom-hostname.www.${name}.lk`}, ${randomUUID()}, 'The records are not found yet. A new record can take a few hours to appear.', now())`;
});
test.afterAll(async () => {
  await sql?.end({ timeout: 5 });
  if (seed) await cleanupPilotSeed(databaseUrl, seed);
});

async function choose(page: Page, field: string, option: string | RegExp) {
  await page.locator(`#${field}`).click();
  await page.getByRole('option', { name: option }).first().click();
}
const shop = async (route: string, body: unknown) => {
  const r = await fetch(`${app}/api/storefront/v1/${route}`, { method: 'POST', headers: { authorization: `Bearer ${shopKey}`, 'x-storefront-host': host, 'x-storefront-client-ip': '203.0.113.7', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return (await r.json()) as Record<string, any>;
};
async function cardOrder(n: number) {
  const lines = [{ productId: id.lamp, quantity: n }];
  const { quote } = await shop('quote', { lines, deliveryRuleId: 'flat', district: 'Kandy' });
  const r = await shop('checkout', {
    checkoutId: randomUUID(), lines, deliveryRuleId: 'flat', payment: 'payhere', clientTotal: quote.total,
    customer: { name: 'Kamala Silva', phone: '0771234567', email: 'shopper@example.com' }, address: { line1: '1 Temple Road', city: 'Kandy', district: 'Kandy' },
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return { number: String(r.orderNumber), fields: r.pay.fields as Record<string, string>, url: String(r.pay.url) };
}
/** What PayHere's server sends. */
async function notice(orderId: string, amount: string, ref: string) {
  const body = new URLSearchParams({ merchant_id: MERCHANT, order_id: orderId, payment_id: ref, payhere_amount: amount, payhere_currency: 'LKR', status_code: '2', md5sig: md5(`${MERCHANT}${orderId}${amount}LKR2${md5(SECRET)}`) });
  expect((await fetch(`${app}/api/shops/payhere/notify`, { method: 'POST', body })).status).toBe(200);
}
const paidState = (number: string) => shop('track', { orderNumber: number, phone: '0771234567' }).then((r) => r.order.paid as boolean);

test('card payments, payouts and own addresses of a brand website', async ({ page }) => {
  test.setTimeout(420_000);
  await login(page, seed.companies.alpha.owner.email, seed.companies.alpha.owner.password);

  // 1. The owner turns card payments on; the secret is never sent back.
  await open(page, `/ecommerce/websites/${id.site}#delivery`);
  await choose(page, 'card-on', 'On');
  await page.locator('#card-merchant').fill(MERCHANT);
  await page.locator('#card-secret').fill(SECRET);
  await choose(page, 'card-mode', /^Live/);
  await page.getByRole('button', { name: 'Save card payments' }).click();
  await expect(toast(page)).toContainText('Card payments are on.', TOAST);
  await expect(page.locator('#card-channel')).toContainText('PayHere (');
  // The same address again would not load the page anew.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#card-secret')).toHaveValue('');
  await expect(page.locator('#card-secret')).toHaveAttribute('placeholder', `Saved, ends in ${SECRET.slice(-4)}`);
  expect(await page.content()).not.toContain(SECRET);

  // 2. A shopper's order waits for the money, whatever the browser says, and posts when PayHere confirms it.
  const first = await cardOrder(1);
  expect(first.url).toBe('https://www.payhere.lk/pay/checkout');
  expect(first.fields.merchant_secret).toBeUndefined();
  expect(await paidState(first.number)).toBe(false);
  await notice(first.fields.order_id!, '1.00', 'E2E-LOW');
  expect(await paidState(first.number)).toBe(false);
  await notice(first.fields.order_id!, first.fields.amount!, 'E2E-1');
  expect(await paidState(first.number)).toBe(true);
  const second = await cardOrder(2);
  await notice(second.fields.order_id!, second.fields.amount!, 'E2E-2');

  // 3. The wrong amount waits for staff.
  await page.reload();
  await page.waitForLoadState('networkidle');
  const issues = page.getByRole('region', { name: 'Card payments to look at' });
  await expect(issues).toContainText('The amount is not the order’s');
  await checkLayout(page, 'website-cards');
  await issues.getByRole('button', { name: 'Mark done' }).click();
  await answer(page, 'Given back in PayHere', 'Mark done');
  await expect(toast(page)).toContainText('Marked done.', TOAST);
  await expect(issues).toHaveCount(0);

  // 4. Payouts: the money waits, the report picks the orders, and the payout posts to the cent.
  await open(page, '/ecommerce/payouts');
  const awaiting = page.getByRole('region', { name: 'Awaiting' });
  await expect(awaiting).toContainText('PayHere');
  await checkLayout(page, 'payouts-awaiting');
  await awaiting.getByRole('link', { name: 'Enter payout' }).click();
  const total = Number(first.fields.amount) + Number(second.fields.amount);
  await page.locator('#po-reference').fill('PO-E2E');
  await choose(page, 'po-bank', /1100/);
  const csv = `Order ID,Amount,Fee\n${first.number},${first.fields.amount},30.00\n${second.number},${second.fields.amount},60.00\nUNKNOWN-9,10.00,0.00\n`;
  await page.getByLabel('Report file').setInputFiles({ name: 'payhere.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('2 of 3 rows match an open order.')).toBeVisible(TOAST);
  await page.getByRole('button', { name: 'Use matched rows' }).click();
  await expect(page.locator('#po-fee')).toHaveValue(/90\.00/);
  await page.locator('#po-net').fill((total - 91).toFixed(2));
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await page.locator('#po-net').fill((total - 90).toFixed(2));
  await checkLayout(page, 'payout-form');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page).toHaveURL(/\/ecommerce\/payouts\/[0-9a-f-]{36}/, TOAST);
  await checkLayout(page, 'payout-draft');
  await page.getByRole('tab', { name: 'What it posts' }).click();
  await expect(page.getByRole('region', { name: 'Entry' })).toContainText('1100');
  await page.getByRole('button', { name: 'Post payout' }).click();
  await expect(toast(page)).toContainText('Payout PO-E2E posted.', TOAST);
  const left = async () =>
    (await sql`SELECT coalesce(sum(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS n FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN settlement_channels c ON c.clearing_account_id = a.id WHERE c.tenant_id = ${tenantId}`)[0]!.n;
  expect(Number(await left())).toBe(0);
  await page.getByRole('button', { name: 'Undo payout' }).click();
  await answer(page, 'Wrong bank', 'Undo payout');
  await expect(toast(page)).toContainText('Payout PO-E2E undone.', TOAST);
  expect(Number(await left())).toBeCloseTo(total, 2);

  // 5. A chargeback comes off the gateway.
  await open(page, '/ecommerce/payouts');
  await page.getByRole('button', { name: 'Record chargeback' }).click();
  const form = page.getByRole('form', { name: 'Record chargeback' });
  await form.locator('#cb-order').fill(second.number);
  await form.locator('#cb-amount').fill('500');
  await form.locator('#cb-reason').fill('Card dispute');
  await checkLayout(page, 'chargeback');
  await form.getByRole('button', { name: 'Record chargeback' }).click();
  await expect(toast(page)).toContainText('Chargeback recorded as debit note', TOAST);
  expect(Number(await left())).toBeCloseTo(total - 500, 2);
  await page.getByRole('tab', { name: /Channels/ }).click();
  await page.getByRole('button', { name: 'Change' }).click();
  await checkLayout(page, 'payout-channel');

  // 6. An own address shows the records to add; it cannot be the main address before it works.
  await open(page, `/ecommerce/websites/${id.site}#domains`);
  const records = page.getByRole('region', { name: `DNS records of www.${name}.lk` });
  await expect(records).toContainText('customers.');
  await expect(records).toContainText(`_cf-custom-hostname.www.${name}.lk`);
  await expect(page.getByRole('button', { name: 'Make main address' })).toHaveCount(0);
  await checkLayout(page, 'website-domains');
});
