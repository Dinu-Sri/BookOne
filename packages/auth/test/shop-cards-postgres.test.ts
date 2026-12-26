import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';

/**
 * Own web addresses and card payments of a brand website against Postgres (releases R3 and R4, migration 124), through the real actions
 * and the real notice route. PayHere's side is signed here with a made-up secret; Cloudflare is a stand-in that answers what its
 * documentation says.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Cards' }, session: { id: `cg-sess-${who.email}` } }) } } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));

type Any = Promise<Record<string, (...args: never[]) => Promise<any>>>;
const actions = () => import('../../../apps/web/src/app/actions/websites') as unknown as Any;
const cards = () => import('../../../apps/web/src/lib/shop-cards') as unknown as Any;
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();
const SECRET = 'zz-test-merchant-secret-7788';
const MERCHANT = '1219999';
const today = sriLankaToday();

describe.skipIf(!runPg)('card payments and own addresses of a brand website', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  const id = { brand: randomUUID(), shop: randomUUID(), conn: randomUUID(), site: randomUUID(), lamp: randomUUID() };
  let clearing = '';

  const inside = async <T>(fn: () => Promise<T>) => (await import('@bookone/db')).withTenantContext(tenantId, fn);
  const place = async (n: number, payment = 'payhere') => {
    const { makeCommerceService } = await import('../../../apps/web/src/lib/commerce-runtime');
    const { getWebsite } = await import('../../../apps/web/src/lib/storefront-sites');
    return inside(async () => {
      const service = await makeCommerceService();
      const site = (await getWebsite(tenantId, id.site))!;
      const actor = await service.siteActor(tenantId, id.conn);
      const lines = [{ productId: id.lamp, quantity: 1 }];
      const q = await service.quoteSiteCart(actor, lines, site.delivery, { ruleId: 'flat', district: 'Kandy' });
      if (!q.ok) throw new Error(q.message);
      const checkout = { checkoutId: `chk_0000000${n}`, customer: { name: 'ZZ-TEST Kamala Silva 😀', phone: '0771234567', email: 'shopper@example.com' }, address: { line1: '1 Main St', city: 'Kandy', district: 'Kandy' }, note: null, deliveryRuleId: 'flat', payment, lines, clientTotal: q.quote.total };
      const receipt = await service.placeSiteOrder(actor, { site: { id: site.id, name: site.siteName, delivery: site.delivery }, checkout: checkout as never });
      const order = (await service.siteOrder(actor, String((receipt as { orderNumber: string }).orderNumber)))!;
      return { id: order.id, number: order.externalId, total: order.total, order, checkout };
    });
  };
  const notice = async (orderId: string, amount: string, paymentId: string, o: { status?: string; secret?: string; merchant?: string } = {}) => {
    const merchant = o.merchant ?? MERCHANT;
    const status = o.status ?? '2';
    const body = new URLSearchParams({ merchant_id: merchant, order_id: orderId, payment_id: paymentId, payhere_amount: amount, payhere_currency: 'LKR', status_code: status, md5sig: md5(`${merchant}${orderId}${amount}LKR${status}${md5(o.secret ?? SECRET)}`) });
    const { POST } = await import('../../../apps/web/src/app/api/shops/payhere/notify/route');
    return (await POST(new Request('http://127.0.0.1/api/shops/payhere/notify', { method: 'POST', body }))).status;
  };
  const orderRow = async (orderId: string) => (await sql`SELECT status, document_id, review_reason, settlement_account_code AS account FROM commerce_orders WHERE id = ${orderId}`)[0]!;
  const payments = async (orderId: string) => (await sql`SELECT kind, payment_ref, outcome FROM storefront_payments WHERE order_id = ${orderId} ORDER BY received_at, payment_ref`).map((r) => `${r.kind} ${r.payment_ref} ${r.outcome}`);
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: ${r.error}`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.email = seed.companies.alpha.owner.email;
    tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true, pos: true, ecommerce: true })} WHERE id = ${tenantId}`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, '1', '18')`;
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${tenantId}, 'fifo', 'block')`;
    await sql`INSERT INTO brands (id, tenant_id, name) VALUES (${id.brand}, ${tenantId}, 'ZZ-TEST Brand')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type, brand_id) VALUES (${id.shop}, ${tenantId}, 'ZZ-TEST Shop', 'shop', ${id.brand})`;
    await sql`INSERT INTO inventory_products (id, tenant_id, name, sku, product_type, sell_price) VALUES (${id.lamp}, ${tenantId}, 'ZZ-TEST Lamp', 'ZZ-LAMP', 'physical', '1000.00')`;
    await sql`INSERT INTO commerce_connections (id, tenant_id, created_by_user_id, name, kind, environment, location_id, brand_id, posting_mode, payment_settings)
      VALUES (${id.conn}, ${tenantId}, ${seed.companies.alpha.owner.id}, 'ZZ-TEST site', 'bookone_site', 'live', ${id.shop}, ${id.brand}, 'posting', ${sql.json({ defaultAccountCode: null, methods: {}, seenMethods: [] })})`;
    await sql`INSERT INTO commerce_channel_products (tenant_id, connection_id, product_id) VALUES (${tenantId}, ${id.conn}, ${id.lamp})`;
    const delivery = { rules: [{ id: 'flat', kind: 'flat', label: 'Courier', fee: '100.00' }], cod: true, bankTransfer: false, postOn: 'confirm', holdHours: 48 };
    await sql`INSERT INTO storefront_sites (id, tenant_id, brand_id, connection_id, site_name, display_name, status, delivery_rules)
      VALUES (${id.site}, ${tenantId}, ${id.brand}, ${id.conn}, ${`zz-${id.site.slice(0, 8)}`}, 'ZZ-TEST Shop', 'live', ${sql.json(delivery)})`;
    await sql`INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, status, is_primary) VALUES (${tenantId}, ${id.site}, ${`zz-${id.site.slice(0, 8)}.bookone.lk`}, 'subdomain', 'active', true)`;
    const { createCommercialDocument } = await import('../../../apps/web/src/app/actions/commercial-docs');
    const bill = await createCommercialDocument({ documentType: 'purchase', partyName: 'ZZ-TEST Supplier', issueDate: today, locationId: id.shop, idempotencyKey: randomUUID(), lines: [{ productId: id.lamp, description: 'ZZ-TEST Lamp', quantity: 20, unitPrice: 400 }] } as never);
    expect(bill.ok, JSON.stringify(bill)).toBe(true);
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 60_000);

  it('saves the PayHere account: secret encrypted, a clearing account and a payout channel made for it', async () => {
    const { saveWebsiteCards } = await actions();
    const input = { enabled: true, merchantId: MERCHANT, secret: SECRET, sandbox: false, channelId: '' };
    expect((await saveWebsiteCards!(id.site as never, { ...input, merchantId: 'abc' } as never)).error).toMatch(/numbers only/);
    expect((await saveWebsiteCards!(id.site as never, { ...input, secret: '' } as never)).error).toMatch(/Enter the merchant secret/);
    const r = await saveWebsiteCards!(id.site as never, input as never);
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    const [g] = await sql`SELECT secret_enc, secret_tail, channel_id FROM storefront_gateways WHERE site_id = ${id.site}`;
    expect(g!.secret_enc).not.toContain(SECRET);
    expect(g!.secret_tail).toBe('7788');
    const [c] = await sql`SELECT a.code, c.kind FROM settlement_channels c JOIN accounts a ON a.id = c.clearing_account_id WHERE c.id = ${g!.channel_id}`;
    expect(c!.kind).toBe('gateway');
    clearing = String(c!.code);
    expect((await sql`SELECT payment_settings->'methods'->>'payhere' AS code FROM commerce_connections WHERE id = ${id.conn}`)[0]!.code).toBe(clearing);
    // Saving again without the secret keeps it, and makes no second channel. Test mode asks for its own secret.
    expect(await saveWebsiteCards!(id.site as never, { ...input, secret: '', channelId: g!.channel_id } as never)).toMatchObject({ ok: true });
    expect((await saveWebsiteCards!(id.site as never, { ...input, secret: '', sandbox: true, channelId: g!.channel_id } as never)).error).toMatch(/different secrets/);
    expect((await sql`SELECT count(*)::int AS n FROM settlement_channels WHERE tenant_id = ${tenantId}`)[0]!.n).toBe(1);
    // The secret is not in the audit trail.
    expect((await sql`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${tenantId} AND to_jsonb(audit_log)::text LIKE ${`%${SECRET}%`}`)[0]!.n).toBe(0);
  });

  it('signs the form for the payment page, and never puts the secret in it', async () => {
    const o = await place(1);
    const pay = await inside(async () => (await cards()).cardCheckout!(id.site as never, o.order as never, o.checkout as never, { shop: 'https://shop.example', bookOne: 'https://books.example' } as never));
    expect(pay.url).toBe('https://www.payhere.lk/pay/checkout');
    expect(pay.fields).toMatchObject({ merchant_id: MERCHANT, order_id: o.id, amount: o.total, currency: 'LKR', first_name: 'ZZ-TEST', last_name: 'Kamala Silva', notify_url: 'https://books.example/api/shops/payhere/notify', return_url: 'https://shop.example/paid' });
    expect(pay.fields.hash).toBe(md5(`${MERCHANT}${o.id}${o.total}LKR${md5(SECRET)}`));
    expect(JSON.stringify(pay)).not.toContain(SECRET);
  });

  it('a signed notice posts the order into the clearing account, once; a wrong signature does nothing', async () => {
    const o = await place(2);
    expect(await notice(o.id, o.total, 'PH-X', { secret: 'someone-else' })).toBe(200);
    expect(await notice(o.id, o.total, 'PH-X', { status: '0' })).toBe(200);
    expect(await notice(randomUUID(), o.total, 'PH-X')).toBe(200);
    expect(await payments(o.id)).toEqual([]);
    expect((await orderRow(o.id)).document_id).toBeNull();

    expect(await notice(o.id, o.total, 'PH-2')).toBe(200);
    expect(await notice(o.id, o.total, 'PH-2')).toBe(200);
    expect(await payments(o.id)).toEqual(['payment PH-2 booked']);
    const row = await orderRow(o.id);
    expect(row, row.review_reason).toMatchObject({ account: clearing });
    const [d] = await sql`SELECT d.total::text, d.balance_due::text AS due, d.status, d.brand_id, t.date::text AS day, d.transaction_id AS tx FROM business_documents d JOIN transactions t ON t.id = d.transaction_id WHERE d.id = ${row.document_id}`;
    expect(d).toMatchObject({ total: '1298.00', due: '0.00', brand_id: id.brand });
    expect(d!.day.slice(0, 10)).toBe(today);
    const money = await sql`SELECT coalesce(sum(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS n FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.tenant_id = ${tenantId} AND a.code = ${clearing}`;
    expect(money[0]!.n).toBe('1298.00');
    // Payouts sees the money waiting.
    const { listChannels, openItems } = await import('../../../apps/web/src/lib/settlements');
    const waiting = await inside(async () => openItems(tenantId, (await listChannels(tenantId))[0]!));
    expect(waiting).toMatchObject([{ order: o.number, amount: 129800 }]);
  });

  it('a second payment, a wrong amount and money for a cancelled order wait for staff and never reach the books', async () => {
    const o = await place(3);
    expect(await notice(o.id, '1.00', 'PH-3')).toBe(200);
    expect(await notice(o.id, o.total, 'PH-4')).toBe(200);
    expect(await notice(o.id, o.total, 'PH-5')).toBe(200);
    expect(await notice(o.id, o.total, 'PH-4', { status: '-3' })).toBe(200);
    expect(await payments(o.id)).toEqual(['payment PH-3 wrong_amount', 'payment PH-4 booked', 'payment PH-5 extra', 'chargeback PH-4 chargeback']);
    const late = await place(4);
    const { makeCommerceService } = await import('../../../apps/web/src/lib/commerce-runtime');
    await inside(async () => (await makeCommerceService()).cancelWebOrder({ tenantId, userId: seed.companies.alpha.owner.id, canWrite: true }, id.conn, late.id));
    expect(await notice(late.id, late.total, 'PH-6')).toBe(200);
    expect((await orderRow(late.id)).document_id).toBeNull();
    const issues = await inside(async () => (await cards()).cardIssues!(id.site as never));
    expect(issues.map((i: { kind: string }) => i.kind).sort()).toEqual(['chargeback', 'extra', 'late', 'wrong_amount']);
    const { resolveWebsitePayment } = await actions();
    for (const i of issues) expect(await resolveWebsitePayment!(id.site as never, i.id as never, 'Given back' as never)).toMatchObject({ ok: true });
    expect(await inside(async () => (await cards()).cardIssues!(id.site as never))).toEqual([]);
  });

  it('keeps the money of a company that is read-only, and lets staff post it later', async () => {
    const o = await place(5);
    const [was] = await sql`SELECT status FROM tenants WHERE id = ${tenantId}`;
    await sql`UPDATE tenants SET status = 'read_only', access_reason = 'operator' WHERE id = ${tenantId}`;
    expect(await notice(o.id, o.total, 'PH-7')).toBe(200);
    expect(await payments(o.id)).toEqual(['payment PH-7 null']);
    expect((await orderRow(o.id)).document_id).toBeNull();
    await sql`UPDATE tenants SET status = ${was!.status}, access_reason = NULL WHERE id = ${tenantId}`;
    expect(await notice(o.id, o.total, 'PH-7')).toBe(200);
    expect(await payments(o.id)).toEqual(['payment PH-7 booked']);
  });

  it('leaves the books clean, with every card payment explained', async () => {
    expect(await findings()).toEqual([]);
  }, 120_000);

  it('connects an own address: records, waiting, working, main address, removal', async () => {
    vi.stubEnv('CLOUDFLARE_SAAS_API_TOKEN', 'zz-token');
    vi.stubEnv('CLOUDFLARE_SAAS_ZONE_ID', 'a'.repeat(32));
    const calls: string[] = [];
    let answer: Record<string, unknown> = { id: 'cf-1', status: 'pending', ssl: { status: 'initializing' }, ownership_verification: { type: 'txt', name: '_cf-custom-hostname.www.zz-test.lk', value: 'proof' } };
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
      if (!String(url).startsWith('https://api.cloudflare.com/')) return realFetch(url, init);
      calls.push(`${init?.method ?? 'GET'} ${String(url).split('custom_hostnames')[1]}`);
      return new Response(JSON.stringify({ success: true, result: answer, errors: [] }), { status: 200 });
    });
    try {
      const { addWebsiteDomain, websiteDomainAction } = await actions();
      const name = `www.zz-${id.site.slice(0, 8)}.lk`;
      const hosts = async () => sql`SELECT id, host, kind, status, is_primary, verify_value, last_error FROM storefront_site_hosts WHERE site_id = ${id.site} AND status <> 'removed' ORDER BY kind`;
      expect((await addWebsiteDomain!(id.site as never, name.slice(4) as never)).error).toMatch(/^Enter www\./);
      expect(await addWebsiteDomain!(id.site as never, `https://${name}/` as never)).toMatchObject({ ok: true, host: name });
      expect((await addWebsiteDomain!(id.site as never, name as never)).error).toMatch(/already used by a BookOne website/);
      let own = (await hosts())[0]!;
      expect(own).toMatchObject({ kind: 'custom', status: 'pending', is_primary: false, verify_value: 'proof' });
      expect((await websiteDomainAction!(id.site as never, own.id as never, 'main' as never)).error).toMatch(/Only a working address/);
      const resolve = async () => (await sql`SELECT site_id FROM storefront_resolve_host(${name})`).length;
      expect(await resolve()).toBe(0);

      answer = { id: 'cf-1', status: 'active', ssl: { status: 'active' } };
      expect(await websiteDomainAction!(id.site as never, own.id as never, 'check' as never)).toMatchObject({ ok: true, message: 'The address works.' });
      expect(await resolve()).toBe(1);
      expect(await websiteDomainAction!(id.site as never, own.id as never, 'main' as never)).toMatchObject({ ok: true });
      expect((await hosts()).map((h) => h.is_primary)).toEqual([true, false]);

      // A domain that moved away stops being the main address at once.
      answer = { id: 'cf-1', status: 'moved', ssl: { status: 'active' } };
      await websiteDomainAction!(id.site as never, own.id as never, 'check' as never);
      expect((await hosts()).map((h) => [h.status, h.is_primary])).toEqual([['failed', false], ['active', true]]);
      expect(await resolve()).toBe(0);

      own = (await hosts())[0]!;
      expect(await websiteDomainAction!(id.site as never, own.id as never, 'remove' as never)).toMatchObject({ ok: true });
      expect(calls.at(-1)).toBe('DELETE /cf-1');
      expect((await hosts()).map((h) => h.kind)).toEqual(['subdomain']);
      expect(calls[0]).toBe('POST ');
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
