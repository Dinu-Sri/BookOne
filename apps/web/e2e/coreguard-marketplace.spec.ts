/**
 * The services marketplace on the real app (v2.103.0, migration 120, guard G28; docs/PARTNER_PROGRAMME_DESIGN.md section 12): a
 * partner applies, sets itself up and writes a listing; BookOne approves it and opens the marketplace; a company orders, pays on
 * the provider's own PayHere page (its server's signed notice is played here) and by bank transfer; delivery, review, a dispute,
 * a refund, the books of both sides, and BookOne's fee statement. Pilot Alpha buys and bills the fee, Pilot Beta sells with VAT.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import postgres from 'postgres';
import sharp from 'sharp';
import { encryptSecret, mfaKeys, newTotpSecret } from '../../../packages/auth/src/totp';
import { encryptField, hashField, partnerDataKeys } from '../../../packages/partners/src/crypto';
import { cleanMarket, makeSeller, moveOrdersToLastMonth } from '../../../scripts/coreguard/market-pilot';
import { makeSignIn } from '../../../scripts/coreguard/reseller-pilot';
import { freshCode, login, rememberAuthenticator } from './login';
import { answer, checkLayout, open, toast, TOAST } from './partner-e2e';

const env = (name: string) => process.env[name] ?? '';
const owner = { email: env('COREGUARD_BROWSER_OWNER_EMAIL'), password: env('COREGUARD_BROWSER_OWNER_PASSWORD') };
const buyerId = env('COREGUARD_BROWSER_TENANT_A');
const sellerId = env('COREGUARD_BROWSER_TENANT_B');
const databaseUrl = env('COREGUARD_ADMIN_DATABASE_URL') || env('DATABASE_URL');

test.skip(!owner.email || !databaseUrl || !buyerId || !sellerId, 'BLOCKED: browser seed env is missing.');

// A missing control fails within a minute instead of at the end of the test.
test.use({ actionTimeout: 45_000 });

let sql: postgres.Sql;
let billingBefore: string | null = null;
let vatBefore: { registered: string | null; rate: string | null } | undefined;
const partnerId = randomUUID();
const tag = partnerId.slice(0, 8);
const provider = `E2E Services ${tag}`;
const listing = `Network set-up ${tag}`;
const quoted = `Office cabling ${tag}`;
const person = (kind: string) => ({ name: `E2E ${kind} ${tag}`, email: `${kind}-${tag}@bookone.test`, password: `Market-${tag}-${kind}!`, authId: randomUUID() });
const seller = person('provider');
const operator = person('market');
/** A made-up merchant for this test only; nothing is sent to PayHere. */
const MERCHANT = { id: '1999999', secret: `e2e-${tag}-not-a-real-secret` };

test.beforeAll(async () => {
  sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  billingBefore = (await sql<{ id: string | null }[]>`SELECT billing_tenant_id AS id FROM platform_billing_settings WHERE id = 1`)[0]?.id ?? null;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${buyerId} WHERE id = 1`;
  await sql`UPDATE agent_bridge_settings SET enabled = '0' WHERE tenant_id = ${buyerId}`;
  vatBefore = (await sql<{ registered: string | null; rate: string | null }[]>`SELECT vat_registered AS registered, vat_rate_percent::text AS rate FROM sales_settings WHERE tenant_id = ${sellerId}`)[0];
  if (vatBefore) await sql`UPDATE sales_settings SET vat_registered = '1', vat_rate_percent = 18 WHERE tenant_id = ${sellerId}`;
  else await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${sellerId}, '1', 18)`;
});
test.afterAll(async () => {
  await sql`UPDATE marketplace_settings SET is_open = false WHERE id = 1`;
  await cleanMarket(sql, partnerId);
  await sql`DELETE FROM service_company_settings WHERE tenant_id = ${buyerId}`;
  await sql`UPDATE platform_billing_settings SET billing_tenant_id = ${billingBefore} WHERE id = 1`;
  await sql`UPDATE sales_settings SET vat_registered = ${vatBefore?.registered ?? '0'}, vat_rate_percent = coalesce(${vatBefore?.rate ?? null}::numeric, vat_rate_percent) WHERE tenant_id = ${sellerId}`;
  await sql`UPDATE users SET role = 'owner' WHERE email = ${operator.email}`;
  await sql`UPDATE agent_bridge_settings SET enabled = '0', draft_only = '1', posting_disabled = '1' WHERE tenant_id = ${buyerId}`;
  await sql.end({ timeout: 5 });
});

async function withAuthenticator(p: typeof seller) {
  const secret = newTotpSecret();
  await makeSignIn(sql, p, await hashPassword(p.password), { id: randomUUID(), secretEnc: encryptSecret(secret, p.authId, mfaKeys().encryption) });
  rememberAuthenticator(p.email, secret);
}

const confirm = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
const pick = async (page: Page, label: string, option: RegExp) => {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option }).click();
};
const orderIdOf = (page: Page) => new URL(page.url()).pathname.split('/').pop()!;
const orderRow = async (id: string) => (await sql<{ status: string; number: string }[]>`SELECT status, number FROM service_orders WHERE id = ${id}`)[0]!;
const md5 = (s: string) => createHash('md5').update(s).digest('hex').toUpperCase();

test('a company orders a service, pays the provider directly, and BookOne bills only its fee', async ({ page, browser }) => {
  test.setTimeout(900_000);
  await withAuthenticator(seller);
  await withAuthenticator(operator);
  const home = randomUUID();
  const desk0 = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO tenants (id, name, slug, entity_kind) VALUES (${home}, ${`${operator.name} desk`}, ${`e2e-market-${tag}`}, 'company')`;
    await tx`INSERT INTO users (id, tenant_id, name, email, password_hash, role) VALUES (${desk0}, ${home}, ${operator.name}, ${operator.email}, 'not-a-login', 'super_admin')`;
    await tx`INSERT INTO tenant_memberships (tenant_id, user_id) VALUES (${home}, ${desk0})`;
  });
  const keys = partnerDataKeys();
  const nic = `${Date.now()}`.slice(-9) + 'V';
  const account = `88${Date.now()}`.slice(0, 12);
  await makeSeller(sql, {
    partnerId, name: provider, owner: seller, companyId: sellerId,
    nicEnc: encryptField(nic, 'nic', partnerId, keys.encryption), nicHash: hashField(nic, 'nic', keys.hashing),
    accountEnc: encryptField(account, 'account_no', partnerId, keys.encryption), accountHash: hashField(account, 'account_no', keys.hashing),
  });
  await login(page, owner.email, owner.password);
  const origin = new URL(page.url()).origin;
  const as = async (p: typeof seller) => {
    const next = await (await browser.newContext({ baseURL: origin })).newPage();
    await login(next, p.email, p.password);
    return next;
  };

  // 1. While the marketplace is closed, a company sees nothing of it.
  await open(page, '/services');
  expect(new URL(page.url()).pathname).toBe('/');

  // 2. The partner applies. BookOne approves the role; it sets itself up: its company with VAT, and its own PayHere account.
  const hub = await as(seller);
  await open(hub, '/hub/services');
  const apply = hub.getByRole('form', { name: 'Offer services' });
  await expect(apply).toContainText('BookOne never holds the money');
  await checkLayout(hub, 'hub-services-apply');
  await apply.getByRole('checkbox', { name: 'We accept these terms' }).check();
  await apply.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(toast(hub)).toContainText(/BookOne reviews it/, TOAST);
  await sql`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e', terms_id = (SELECT id FROM programme_terms WHERE role = 'provider' ORDER BY version DESC LIMIT 1)
             WHERE partner_id = ${partnerId} AND role = 'provider'`;
  await open(hub, '/hub/services?tab=setup');
  const setup = hub.getByRole('form', { name: 'Set-up' });
  await setup.getByLabel('About you').fill('Networks for shops and offices since 2010.');
  await setup.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toast(hub)).toContainText('Saved', TOAST);
  await expect(setup).toContainText('Registered for VAT', TOAST);
  // Its logo, made in this test: a blue square. The company sees it on every service.
  const logo = hub.getByRole('region', { name: 'Logo' });
  await logo.locator('input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: await sharp({ create: { width: 300, height: 200, channels: 3, background: '#1677c9' } }).png().toBuffer() });
  await expect(logo.locator('img')).toBeVisible(TOAST);
  const connect = hub.getByRole('form', { name: 'Connect PayHere' });
  await connect.getByLabel('Merchant ID').fill(MERCHANT.id);
  await connect.getByLabel('Merchant secret').fill(MERCHANT.secret);
  await pick(hub, 'Account', /test account/);
  await connect.getByLabel('Code from your authenticator app').fill('000000');
  await connect.getByRole('button', { name: 'Connect' }).click();
  await expect(toast(hub)).toContainText(/code/i, TOAST);
  await connect.getByLabel('Code from your authenticator app').fill(await freshCode(seller.email));
  await connect.getByRole('button', { name: 'Connect' }).click();
  await expect(toast(hub)).toContainText(/BookOne checks it/, TOAST);
  await checkLayout(hub, 'hub-services-setup');
  const [kept] = await sql<{ secret: string }[]>`SELECT secret_enc AS secret FROM partner_gateway_accounts WHERE partner_id = ${partnerId}`;
  expect(kept!.secret).not.toContain(MERCHANT.secret);

  // 3. It writes two listings and sends them to BookOne.
  const write = async (title: string, kind: RegExp | null, price: string | null) => {
    await open(hub, '/hub/services?tab=listings');
    await hub.getByRole('link', { name: 'New listing' }).click();
    const form = hub.getByRole('form', { name: 'Listing' });
    await pick(hub, 'Category', /Managed IT/);
    if (kind) await pick(hub, 'Price', kind);
    if (price) await form.getByLabel('Price before VAT').fill(price);
    await form.getByLabel('Name of the service').fill(title);
    await form.getByLabel('In one sentence').fill('Router, cables and Wi-Fi for up to ten people.');
    await form.getByLabel('What the customer gets').fill('We visit you, plan the network and set it up.\nYou get a plan of the cables and the passwords in a sealed envelope.');
    await form.getByLabel('Included (optional)', { exact: true }).fill('Two visits');
    await form.getByLabel('Question 1').fill('How many people work there?');
    await form.getByRole('checkbox', { name: 'Must answer' }).check();
    return form;
  };
  const form = await write(listing, null, '10000');
  await checkLayout(hub, 'hub-listing-new');
  await form.getByRole('button', { name: 'Send for review' }).click();
  await hub.waitForURL(/\/hub\/services\/listings\/[0-9a-f-]{36}$/, TOAST);
  await expect(hub.getByText('BookOne is reviewing it.')).toBeVisible(TOAST);
  const second = await write(quoted, /By quote/, null);
  await second.getByRole('button', { name: 'Send for review' }).click();
  await hub.waitForURL(/\/hub\/services\/listings\/[0-9a-f-]{36}$/, TOAST);
  await open(hub, '/hub/services?tab=listings');
  await expect(hub.getByRole('row', { name: new RegExp(listing) })).toBeVisible();
  await checkLayout(hub, 'hub-listings');

  // 4. The operator checks the gateway and both listings, sends one back first, and opens the marketplace.
  const desk = await as(operator);
  await open(desk, '/control-room/marketplace');
  await checkLayout(desk, 'desk-listings');
  await desk.getByRole('link', { name: listing }).click();
  await expect(desk.getByRole('heading', { name: new RegExp(provider) })).toBeVisible(TOAST);
  await checkLayout(desk, 'desk-listing-review');
  await desk.getByRole('button', { name: 'Ask for changes' }).click();
  await answer(desk, 'Say how many visits are included.', 'Send back');
  await expect(toast(desk)).toContainText(/Sent back/, TOAST);
  await open(hub, '/hub/services?tab=listings');
  await hub.getByRole('link', { name: listing }).click();
  await expect(hub.getByText('BookOne asks for a change: Say how many visits are included.')).toBeVisible(TOAST);
  await hub.getByLabel('Included (optional)', { exact: true }).fill('Two visits, one to plan and one to build.');
  await hub.getByRole('button', { name: 'Send for review' }).click();
  await expect(hub.getByText('BookOne is reviewing it.')).toBeVisible(TOAST);
  for (const title of [listing, quoted]) {
    await open(desk, '/control-room/marketplace');
    await desk.getByRole('link', { name: title }).click();
    await desk.getByRole('button', { name: 'Approve', exact: true }).click();
    await confirm(desk, 'Approve');
    await expect(toast(desk)).toContainText(/is live/, TOAST);
  }
  await open(desk, '/control-room/marketplace?tab=providers');
  await expect(desk.getByRole('row', { name: new RegExp(provider) })).toBeVisible();
  await checkLayout(desk, 'desk-providers');
  await desk.getByRole('region', { name: 'Payment gateways to check' }).locator('.ux-row').filter({ hasText: provider }).getByRole('button', { name: 'Approve' }).click();
  await confirm(desk, 'Approve');
  await expect(toast(desk)).toContainText('Connected', TOAST);
  await open(desk, '/control-room/marketplace?tab=categories');
  await checkLayout(desk, 'desk-categories');
  await open(desk, '/control-room/marketplace?tab=settings');
  await pick(desk, 'Marketplace', /Open for every company/);
  await desk.getByRole('form', { name: 'Settings' }).getByRole('button', { name: 'Save' }).click();
  await confirm(desk, 'Open it');
  await expect(toast(desk)).toContainText(/The marketplace is open/, TOAST);
  await checkLayout(desk, 'desk-settings');

  // 5. The company finds the service in its menu and orders it with its answers.
  await open(page, '/services');
  await page.getByLabel('Search', { exact: true }).fill(tag);
  // Services is a section of its own, with a card for each service: provider, logo and price. Filters and sorting are kept in the address.
  await expect(page.getByRole('link', { name: 'Find a service', exact: true }).first()).toBeAttached();
  const cards = page.locator('.svc-card');
  await expect(cards).toHaveCount(2, TOAST);
  const card = cards.filter({ hasText: listing });
  await expect(card).toContainText(provider);
  await expect(card).toContainText('10,000');
  await expect(card.locator('img')).toBeVisible();
  await checkLayout(page, 'services-find');
  await pick(page, 'How it is priced', /By quote/);
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(quoted);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(cards).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  // A dropdown closes when somebody presses beside it, and so does the list of companies at the top.
  const sort = page.getByRole('combobox', { name: 'Sort by', exact: true });
  await sort.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.mouse.click(700, 890);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await page.getByLabel('Search', { exact: true }).fill(tag);
  await page.getByRole('link', { name: listing }).click();
  await expect(page.getByRole('heading', { name: listing })).toBeVisible(TOAST);
  await expect(page.locator('body')).not.toContainText(seller.email);
  const order = page.getByRole('form', { name: 'Order' });
  await expect(order.getByRole('button', { name: 'Order', exact: true })).toBeDisabled();
  await order.getByLabel('How many people work there?').fill('Eight');
  await order.getByRole('checkbox', { name: 'We accept the marketplace terms' }).check();
  await checkLayout(page, 'services-listing');
  await order.getByRole('button', { name: 'Order', exact: true }).click();
  await page.waitForURL(/\/services\/orders\/[0-9a-f-]{36}$/, TOAST);
  const first = orderIdOf(page);
  const { number } = await orderRow(first);
  await expect(page.getByRole('region', { name: 'Payments' })).toContainText('11,800.00', TOAST);

  // 6. It pays by card. The browser goes to PayHere with the signed amount; a notice with a wrong signature counts for nothing.
  let sent: URLSearchParams | null = null;
  await page.route('https://sandbox.payhere.lk/**', async (route) => {
    sent = new URLSearchParams(route.request().postData() ?? '');
    await route.fulfill({ contentType: 'text/html', body: '<p>PayHere</p>' });
  });
  await page.getByRole('button', { name: /^Pay / }).click();
  const pay = page.getByRole('form', { name: /^Pay / });
  await pay.getByLabel('First name').fill('Nimal');
  await pay.getByLabel('Last name').fill('Perera');
  await pay.getByLabel('Phone').fill('0771234567');
  await pay.getByLabel('Address').fill('1 Galle Road');
  await pay.getByLabel('City').fill('Colombo');
  await checkLayout(page, 'order-pay');
  await pay.getByRole('button', { name: 'Go to the payment page' }).click();
  await expect.poll(() => sent?.get('merchant_id'), TOAST).toBe(MERCHANT.id);
  const asked = sent! as URLSearchParams;
  expect(asked.get('amount')).toBe('11800.00');
  expect(asked.get('hash')).toBe(md5(`${MERCHANT.id}${asked.get('order_id')}11800.00LKR${md5(MERCHANT.secret)}`));
  const notice = (secret: string, amount = '11800.00') => {
    const f = { merchant_id: MERCHANT.id, order_id: asked.get('order_id')!, payment_id: `PH-${tag}`, payhere_amount: amount, payhere_currency: 'LKR', status_code: '2' };
    return { ...f, md5sig: md5(`${f.merchant_id}${f.order_id}${amount}LKR2${md5(secret)}`) };
  };
  const tell = (f: Record<string, string>) => fetch(`${origin}/api/services/payhere/notify`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f) });
  expect((await tell(notice('wrong'))).status).toBe(200);
  expect((await orderRow(first)).status).toBe('awaiting_payment');
  await tell(notice(MERCHANT.secret));
  await tell(notice(MERCHANT.secret));
  expect((await orderRow(first)).status).toBe('paid');
  expect((await sql`SELECT count(*)::int AS n FROM service_payments p JOIN service_charges c ON c.id = p.charge_id WHERE c.order_id = ${first}`)[0]!.n).toBe(1);
  await page.unroute('https://sandbox.payhere.lk/**');

  // 7. The provider posts it to its books, starts and delivers. The customer writes, accepts and reviews, and keeps the bill.
  await open(hub, `/hub/services/orders/${first}`);
  await checkLayout(hub, 'hub-order-paid');
  await hub.getByRole('button', { name: 'Post to your books' }).click();
  await expect(hub.getByRole('region', { name: 'Payments' })).toContainText(/invoice /, TOAST);
  const [doc] = await sql<{ tenant: string; subtotal: string; total: string; balance: string; status: string }[]>`
    SELECT d.tenant_id AS tenant, d.subtotal::text, d.total::text, d.balance_due::text AS balance, d.status FROM service_charges c JOIN business_documents d ON d.id = c.invoice_document_id WHERE c.order_id = ${first}`;
  expect({ ...doc }).toMatchObject({ tenant: sellerId, subtotal: '10000.00', total: '11800.00', balance: '0.00' });
  await hub.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(hub.getByRole('button', { name: 'Deliver', exact: true })).toBeVisible(TOAST);
  await hub.getByRole('button', { name: 'Deliver', exact: true }).click();
  const deliver = hub.getByRole('form', { name: 'Deliver' });
  await deliver.getByLabel('What you deliver').fill('The network runs. The plan of the cables is attached.');
  await deliver.locator('input[type=file]').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
  await deliver.getByRole('button', { name: 'Deliver', exact: true }).click();
  await expect.poll(async () => (await orderRow(first)).status, TOAST).toBe('delivered');
  await open(page, `/services/orders/${first}`);
  await expect(page.getByRole('link', { name: 'plan.pdf' })).toBeVisible();
  const file = await page.request.get((await page.getByRole('link', { name: 'plan.pdf' }).getAttribute('href'))!);
  expect(file.status()).toBe(200);
  expect((await desk.request.get((await page.getByRole('link', { name: 'plan.pdf' }).getAttribute('href'))!)).status()).not.toBe(200);
  await page.getByRole('textbox', { name: 'Message' }).fill('Thank you, it works well.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Messages and history' })).toContainText('Thank you, it works well.', TOAST);
  await checkLayout(page, 'order-delivered');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await confirm(page, 'Accept');
  await expect(page.getByRole('button', { name: 'Write a review' })).toBeVisible(TOAST);
  await page.getByRole('button', { name: 'Write a review' }).click();
  const review = page.getByRole('form', { name: 'How was the service?' });
  await review.getByLabel('A few words (optional)').fill('On time and tidy.');
  await review.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByRole('button', { name: 'Write a review' })).toHaveCount(0, TOAST);
  // Without the Document Inbox the screen says where to enter the bill; with it, BookOne adds it there.
  await expect(page.getByRole('region', { name: 'Payments' })).toContainText(/Enter invoice .+ in Purchases/);
  await sql`INSERT INTO agent_bridge_settings (tenant_id, enabled, draft_only, posting_disabled) VALUES (${buyerId}, '1', '0', '0')
            ON CONFLICT (tenant_id) DO UPDATE SET enabled = '1', draft_only = '0', posting_disabled = '0'`;
  await open(page, `/services/orders/${first}`);
  await page.getByRole('button', { name: 'Add the bill to our books' }).click();
  await page.waitForURL(/\/purchase\/inbox\/[0-9a-f-]{36}/, TOAST);
  await expect(page.locator('#facts-gross')).toHaveValue(/^11,?800(\.00)?$/, TOAST);
  await expect(page.locator('#facts-tax')).toHaveValue(/^1,?800(\.00)?$/);
  await checkLayout(page, 'bill-in-inbox');
  await open(hub, '/hub/services?tab=reviews');
  await hub.getByRole('button', { name: 'Reply' }).click();
  await answer(hub, 'Thank you!', 'Reply');
  await expect(hub.getByText('You: Thank you!')).toBeVisible(TOAST);

  // 8. A service by quote, paid by bank transfer: the slip, the provider's confirmation with its code.
  await open(page, '/services');
  await page.getByLabel('Search', { exact: true }).fill(tag);
  await page.getByRole('link', { name: quoted }).click();
  const ask = page.getByRole('form', { name: 'Order' });
  await ask.getByLabel('How many people work there?').fill('Twenty');
  await ask.getByRole('checkbox', { name: 'We accept the marketplace terms' }).check();
  await ask.getByRole('button', { name: 'Ask for a quote' }).click();
  await page.waitForURL(/\/services\/orders\/[0-9a-f-]{36}$/, TOAST);
  const other = orderIdOf(page);
  await open(hub, `/hub/services/orders/${other}`);
  await hub.getByRole('button', { name: 'Send a quote' }).click();
  await hub.locator('#quote-what-0').fill('Cables and sockets');
  await hub.locator('#quote-amount-0').fill('5000');
  await hub.locator('.support-ticket').getByRole('form', { name: /quote/i }).getByRole('button', { name: /Send/ }).click();
  await expect.poll(async () => (await orderRow(other)).status, TOAST).toBe('quoted');
  await open(page, `/services/orders/${other}`);
  await checkLayout(page, 'order-quoted');
  await page.getByRole('button', { name: /^Accept LKR/ }).click();
  await page.getByRole('button', { name: /^Pay / }).click();
  await pick(page, 'How', /Bank transfer/);
  const slip = page.getByRole('form', { name: /^Pay / });
  await expect(slip).toContainText(account);
  await slip.locator('input[type=file]').setInputFiles({ name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF') });
  await checkLayout(page, 'order-pay-bank');
  await slip.getByRole('button', { name: 'Send the slip' }).click();
  await expect(page.getByRole('link', { name: 'slip.pdf' })).toBeVisible(TOAST);
  expect((await orderRow(other)).status).toBe('awaiting_payment');
  await open(hub, `/hub/services/orders/${other}`);
  await hub.getByRole('button', { name: 'Confirm a payment' }).click();
  const money = hub.getByRole('form', { name: 'Confirm a payment' });
  await expect(money.getByLabel('Amount')).toHaveValue('5900.00');
  await money.getByLabel('Reference on your statement').fill('BOC 7781');
  await money.getByLabel('Code from your authenticator app').fill(await freshCode(seller.email));
  await checkLayout(hub, 'hub-order-confirm');
  await money.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(async () => (await orderRow(other)).status, TOAST).toBe('paid');
  await open(hub, `/hub/services/orders/${other}`);
  await hub.getByRole('button', { name: 'Post to your books' }).click();
  await expect(hub.getByRole('region', { name: 'Payments' })).toContainText(/invoice /, TOAST);

  // 9. A dispute: the provider answers, BookOne decides, the provider refunds half and its credit note is posted.
  await open(page, `/services/orders/${other}`);
  await page.getByRole('button', { name: 'Open a dispute' }).click();
  const dispute = page.getByRole('form', { name: /dispute/i });
  await dispute.getByLabel('What happened, and what you want').fill('Only half of the sockets work. We want half of the money back.');
  await dispute.getByRole('button', { name: /dispute/i }).click();
  await expect(page.getByRole('region', { name: 'Dispute' })).toBeVisible(TOAST);
  await open(hub, `/hub/services/orders/${other}`);
  await hub.getByRole('button', { name: 'Answer the dispute' }).click();
  await hub.getByLabel('Your answer').fill('We agree to half.');
  await hub.getByRole('form', { name: /dispute/i }).getByRole('button', { name: /Send|Answer/ }).click();
  await expect(hub.getByRole('region', { name: 'Dispute' })).toContainText('We agree to half.', TOAST);
  await open(desk, '/control-room/marketplace?tab=disputes');
  await checkLayout(desk, 'desk-disputes');
  await desk.getByRole('tabpanel', { name: /Disputes/ }).getByRole('link').first().click();
  await desk.getByRole('button', { name: 'Take the dispute' }).click();
  await desk.getByRole('button', { name: 'Decide', exact: true }).click();
  const decide = desk.getByRole('form', { name: /Decide/ });
  await pick(desk, 'Outcome', /refunds a part/);
  await decide.getByLabel('Why, and by when').fill('Half of the work was done. Refund LKR 2,950 within seven days.');
  await checkLayout(desk, 'desk-order-dispute');
  await decide.getByRole('button', { name: /Decide|Send/ }).click();
  await expect(desk.getByRole('region', { name: 'Dispute' })).toContainText('Half of the work was done.', TOAST);
  await open(hub, `/hub/services/orders/${other}`);
  await hub.getByRole('button', { name: 'Record a refund' }).click();
  const refund = hub.getByRole('form', { name: 'Record a refund' });
  await refund.getByLabel('Amount, with VAT').fill('2950');
  await refund.getByLabel('Reference', { exact: true }).fill('BOC 7790');
  await refund.getByRole('button', { name: 'Record refund' }).click();
  await expect(hub.getByRole('region', { name: 'Payments' })).toContainText('BOC 7790', TOAST);
  await hub.getByRole('button', { name: 'Post to your books' }).click();
  await expect(hub.getByRole('region', { name: 'Payments' })).toContainText(/credit note /, TOAST);
  await checkLayout(hub, 'hub-order-refunded');
  const [credit] = await sql<{ type: string; subtotal: string; total: string }[]>`
    SELECT d.document_type AS type, d.subtotal::text, d.total::text FROM service_refunds r JOIN service_charges c ON c.id = r.charge_id JOIN business_documents d ON d.id = r.credit_document_id WHERE c.order_id = ${other}`;
  expect({ ...credit }).toEqual({ type: 'sales_return', subtotal: '2500.00', total: '2950.00' });

  // 10. A month later BookOne bills its fee: 10% of 10,000 and of the 2,500 that stayed. The provider pays it.
  await moveOrdersToLastMonth(sql, partnerId);
  await open(desk, '/control-room/marketplace?tab=fees');
  await desk.getByRole('button', { name: 'Issue what is due now' }).click();
  await expect(toast(desk)).toContainText(/statement.* sent/, TOAST);
  const line = desk.getByRole('region', { name: 'Marketplace fees' }).getByRole('row', { name: new RegExp(provider) });
  await expect(line).toBeVisible(TOAST);
  const [fee] = await sql<{ id: string; subtotal: string; total: string; doc: string }[]>`SELECT id, subtotal::text, total::text, document_number AS doc FROM platform_fee_statements WHERE partner_id = ${partnerId}`;
  expect(fee!.subtotal).toBe('1250.00');
  await open(hub, '/hub/payouts?tab=fees');
  await checkLayout(hub, 'hub-fees');
  await hub.getByRole('link', { name: fee!.doc }).click();
  await expect(hub.getByRole('heading', { name: `Marketplace fees ${fee!.doc}` })).toBeVisible(TOAST);
  await expect(hub.locator('body')).toContainText(number);
  await checkLayout(hub, 'hub-fee-statement');
  await open(desk, '/control-room/marketplace?tab=fees');
  await pick(desk, 'Statement', new RegExp(fee!.doc));
  await desk.getByLabel('Reference (optional)').fill('BOC 9001');
  await checkLayout(desk, 'desk-fees');
  await desk.getByRole('button', { name: 'Record payment' }).click();
  await expect(toast(desk)).toContainText(/recorded/, TOAST);
  await expect(line).toContainText('Paid', TOAST);

  // 11. The owner takes Services out of the menu; the orders stay reachable.
  await open(page, '/services/orders?tab=menu');
  await expect(page.locator('a[href="/services"]:not(.button)').first()).toBeAttached();
  await page.getByRole('button', { name: 'Hide it' }).click();
  await expect(toast(page)).toContainText(/out of the menu/, TOAST);
  await open(page, '/services?tab=orders'); // The address before v2.104.0.
  expect(new URL(page.url()).pathname).toBe('/services/orders');
  await expect(page.getByRole('row', { name: new RegExp(number) })).toBeVisible();
  // Gone from the menu; the page keeps its own button to the services.
  await expect(page.locator('a[href="/services"]:not(.button)')).toHaveCount(0);
  await checkLayout(page, 'services-orders');
});
