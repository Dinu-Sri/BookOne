import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';

/**
 * Payouts of gateways and couriers against Postgres (docs/ECOMMERCE_SETTLEMENT_DESIGN.md, roadmap 8), through the real actions with the
 * real permission checks: a delivered cash-on-delivery order leaves its cash with the courier, a web refund and a chargeback come off
 * the gateway, a payout empties the clearing account to the cent, is undone once, and nothing reverses behind its back.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Payouts' }, session: { id: `cg-sess-${who.email}` } }) } } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const today = sriLankaToday();

describe.skipIf(!runPg)('payouts of gateways and couriers', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  let userId: string;
  const shop = randomUUID();
  const site = randomUUID();
  const channel: Record<'gateway' | 'courier', string> = { gateway: '', courier: '' };
  const sales: Record<string, { id: string; tx: string; order: string }> = {};

  const code = (order: string) => sales[order]!;
  const entryOf = async (tx: string) =>
    (await sql`SELECT a.code, l.side, l.amount::text FROM journal_entries je JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id
      WHERE je.transaction_id = ${tx} ORDER BY a.code, l.side`).map((r) => `${r.code} ${r.side} ${r.amount}`);
  const open = async (kind: 'gateway' | 'courier') => {
    const { listChannels, openItems } = await import('../../../apps/web/src/lib/settlements');
    const { withTenantContext } = await import('@bookone/db');
    return withTenantContext(tenantId, async () => openItems(tenantId, (await listChannels(tenantId)).find((c) => c.id === channel[kind])!));
  };
  const orderAction = async (order: string, op: string): Promise<URLSearchParams> => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ connectionId: site, orderId: code(order).order, op })) fd.set(k, v);
    try {
      await (await actions('commerce')).webOrderActionFromForm!(fd as never);
    } catch (e) {
      const to = String((e as { digest?: string }).digest ?? '');
      if (!to.startsWith('NEXT_REDIRECT')) throw e;
      return new URL(to.split(';')[1]!, 'http://x').searchParams;
    }
    throw new Error('no redirect');
  };
  /** An invoiced web order of `net` rupees with 18 % VAT; paid through the gateway, or cash on delivery and still open. */
  const webOrder = async (order: string, net: number, method: 'payhere' | 'cod', carrier = 'Domex') => {
    const r = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'sales_invoice', partyName: 'ZZ-TEST Web customer', issueDate: today, locationId: shop, invoiceKind: 'tax_invoice', idempotencyKey: randomUUID(),
      ...(method === 'payhere' ? { paymentAccountCode: '1210' } : {}), lines: [{ description: 'ZZ-TEST lamp', quantity: 1, unitPrice: net, accountCode: '4000' }],
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const total = (net * 1.18).toFixed(2);
    const id = randomUUID();
    const shipments = [{ id: randomUUID(), carrier, trackingNumber: 'T1', trackingUrl: null, shippedAt: new Date().toISOString(), deliveredAt: null }];
    const snapshot = { externalOrderId: order, currency: 'LKR', customer: { name: 'ZZ-TEST Web customer' }, lines: [], total, payment: { status: method === 'cod' ? 'pending' : 'paid', method } };
    await sql`INSERT INTO commerce_orders (id, tenant_id, connection_id, external_id, status, total, payload_hash, snapshot_json, placed_at, document_id, document_number, settlement_account_code, fulfilment)
      VALUES (${id}, ${tenantId}, ${site}, ${order}, 'posted', ${total}, ${order}, ${sql.json(snapshot)}, now(), ${r.id}, ${order}, ${method === 'payhere' ? '1210' : null}, ${sql.json({ status: 'shipped', stock: 'consumed', shipments })})`;
    await sql`INSERT INTO commerce_order_lines (tenant_id, order_id, connection_id, external_line_id, sku, quantity, unit_price, refunded_amount, restocked_qty)
      VALUES (${tenantId}, ${id}, ${site}, 'L1', 'LAMP', '1', ${total}, '0', '0')`;
    sales[order] = { id: r.id, tx: String((await sql`SELECT transaction_id FROM business_documents WHERE id = ${r.id}`)[0]!.transaction_id), order: id };
  };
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
    userId = seed.companies.alpha.owner.id;
    tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true, pos: true, ecommerce: true })} WHERE id = ${tenantId}`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, '1', '18')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${tenantId}, 'ZZ-TEST Shop', 'shop')`;
    const { classifiedSeedValues } = await import('@bookone/accounting');
    for (const [c, name, type] of [['1210', 'PayHere clearing', 'asset'], ['1220', 'Domex clearing', 'asset'], ['1230', 'Spare clearing', 'asset'], ['6450', 'Delivery', 'expense'], ['6600', 'Bank charges', 'expense'], ['1100', 'Bank', 'asset']] as const) {
      const s = classifiedSeedValues({ code: c, name, type } as never);
      await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side, subtype, purpose, is_group, is_system, is_contra, cash_flow_class, liquidity, reconcilable, control_role, is_active, version)
        SELECT ${tenantId}, ${s.code}, ${s.name}, ${s.type}, ${s.normalSide}, ${s.subtype}, ${s.purpose}, '0', '0', ${s.isContra}, ${s.cashFlowClass}, ${s.liquidity}, ${s.reconcilable}, ${s.controlRole}, '1', 1
         WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE tenant_id = ${tenantId} AND code = ${c})`;
    }
    await sql`INSERT INTO commerce_connections (id, tenant_id, created_by_user_id, name, kind, environment, location_id, posting_mode, payment_settings)
      VALUES (${site}, ${tenantId}, ${userId}, 'ZZ-TEST site', 'custom', 'test', ${shop}, 'posting', ${sql.json({ defaultAccountCode: '1210', methods: {}, seenMethods: [] })})`;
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

  const channelInput = (kind: 'gateway' | 'courier', clearingCode: string, more = {}) => ({ kind, name: kind === 'gateway' ? 'PayHere' : 'Domex', clearingCode, feeCode: kind === 'gateway' ? '6600' : '6450', bankCode: '1100', feeRate: kind === 'gateway' ? 3 : null, feeVat: 18, overdueDays: 7, startsOn: today, active: true, ...more });

  it('sets up a gateway and a courier, each with its own clearing account', async () => {
    const { saveSettlementChannel } = await actions('settlements');
    for (const [kind, account] of [['gateway', '1210'], ['courier', '1220']] as const) {
      const r = await saveSettlementChannel!(channelInput(kind, account) as never);
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      channel[kind] = r.id;
    }
    expect((await saveSettlementChannel!(channelInput('gateway', '1210', { name: 'Again' }) as never)).error).toMatch(/PayHere already uses this clearing account/);
    expect((await saveSettlementChannel!(channelInput('gateway', '1100') as never)).error).toMatch(/from 1201 to 1299/);
    expect((await saveSettlementChannel!(channelInput('gateway', '1230', { feeRate: 101 }) as never)).error).toMatch(/0 to 100/);
  });

  it('a delivered cash-on-delivery order is paid by its courier, who then owes the cash (EC-03)', async () => {
    await webOrder('COD-1', 1000, 'cod');
    expect((await orderAction('COD-1', 'delivered')).get('err')).toBeNull();
    const [inv] = await sql`SELECT balance_due::text AS due, status FROM business_documents WHERE id = ${code('COD-1').id}`;
    expect(inv).toMatchObject({ due: '0.00', status: 'paid' });
    const items = await open('courier');
    expect(items).toMatchObject([{ kind: 'cod', order: 'COD-1', amount: 118000 }]);
    expect(await entryOf(items[0]!.transactionId)).toEqual(['1220 debit 1180.00', '1300 credit 1180.00']);
    // A courier that is not in Payouts leaves the invoice open, as before.
    await webOrder('COD-2', 100, 'cod', 'Another courier');
    expect((await orderAction('COD-2', 'delivered')).get('err')).toBeNull();
    expect((await sql`SELECT balance_due::text AS due FROM business_documents WHERE id = ${code('COD-2').id}`)[0]!.due).toBe('118.00');
  });

  it('a refund of a paid web order and a chargeback come off what the gateway owes (EC-04)', async () => {
    await webOrder('WEB-1', 2000, 'payhere');
    await webOrder('WEB-2', 500, 'payhere');
    await webOrder('WEB-3', 100, 'payhere');
    const refunded = await orderAction('WEB-2', 'refund');
    expect(refunded.get('err')).toBeNull();
    const [back] = await sql`SELECT total::text, tax_total::text AS vat, transaction_id FROM business_documents WHERE source_document_id = ${code('WEB-2').id} AND document_type = 'sales_return'`;
    expect(back).toMatchObject({ total: '590.00', vat: '90.00' });
    expect(await entryOf(String(back!.transaction_id))).toEqual(['1210 credit 590.00', '2200 debit 90.00', '4100 debit 500.00']);
    const { recordChargeback } = await actions('settlements');
    const ask = { channelId: channel.gateway, order: 'web-3', amount: 118, date: today, reason: 'Card reported stolen', operationKey: randomUUID() };
    expect((await recordChargeback!({ ...ask, amount: 200 } as never)).error).toMatch(/at most 118\.00/);
    expect((await recordChargeback!({ ...ask, order: 'COD-1', operationKey: randomUUID() } as never)).error).toMatch(/No order COD-1 was paid through PayHere/);
    const made = await recordChargeback!({ ...ask, operationKey: randomUUID() } as never);
    expect(made, JSON.stringify(made)).toMatchObject({ ok: true });
    expect((await recordChargeback!({ ...ask, amount: 1, operationKey: randomUUID() } as never)).error).toMatch(/at most 0\.00/);
    const items = (await open('gateway')).map((i) => `${i.kind} ${i.amount}`).sort();
    expect(items).toEqual(['charge 11800', 'charge 236000', 'charge 59000', 'chargeback 11800', 'refund 59000']);
  });

  let payoutId = '';
  let payoutTx = '';
  const draft = async (more = {}) => {
    const { savePayoutDraft } = await actions('settlements');
    return savePayoutDraft!({
      channelId: channel.gateway, reference: 'PO-1', settledOn: today, bankCode: '1100', feeNet: 70.8, feeVat: 12.74, feeInvoiceNumber: 'PH-9', net: 2276.46, transactionIds: (await open('gateway')).map((i) => i.transactionId), operationKey: randomUUID(), ...more,
    } as never);
  };

  it('a draft must agree with the bank to the cent, and posts one entry', async () => {
    expect((await draft({ net: 2276.45 })).error).toMatch(/The difference is -0\.01/);
    expect((await draft({ feeInvoiceNumber: null })).error).toMatch(/tax invoice/);
    expect((await draft({ transactionIds: [randomUUID()] })).error).toMatch(/no longer open/);
    const r = await draft();
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    payoutId = r.id;
    // Its orders are in the draft now, so no other payout can take them.
    expect((await draft({ transactionIds: [code('WEB-1').tx] })).error).toMatch(/no longer open/);
    expect(await open('gateway')).toEqual([]);
    const { postPayout } = await actions('settlements');
    const operationKey = randomUUID();
    const posted = await postPayout!({ id: payoutId, version: 1, operationKey } as never);
    expect(posted, JSON.stringify(posted)).toMatchObject({ ok: true });
    payoutTx = posted.transactionId;
    expect(await entryOf(payoutTx)).toEqual(['1100 debit 2276.46', '1210 credit 2360.00', '2300 debit 12.74', '6600 debit 70.80']);
    expect((await postPayout!({ id: payoutId, version: 1, operationKey } as never)).ok).toBe(false);
    expect((await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${tenantId} AND source_kind = 'settlement'`)[0]!.n).toBe(1);
  });

  it('nothing reverses a payout, or a sale in it, behind its back', async () => {
    const { reverseTransactionById } = await actions('record-entry');
    expect((await reverseTransactionById!(payoutTx as never, randomUUID() as never)).error).toBe('This is payout PO-1 of PayHere. Undo it in E-commerce → Payouts.');
    expect((await reverseTransactionById!(code('WEB-1').tx as never, randomUUID() as never)).error).toMatch(/payout PO-1 of PayHere/);
  });

  it('is undone with a reason, frees its orders, and is entered again', async () => {
    const { undoPayout, postPayout } = await actions('settlements');
    const ask = { id: payoutId, version: 2, date: today, reason: 'Wrong fee', operationKey: randomUUID() };
    expect((await undoPayout!({ ...ask, reason: ' ' } as never)).error).toMatch(/Say why/);
    expect(await undoPayout!(ask as never)).toEqual({ ok: true });
    expect(await open('gateway')).toHaveLength(5);
    const again = await draft({ feeNet: 70, feeVat: 0, feeInvoiceNumber: null, net: 2290 });
    expect(again, JSON.stringify(again)).toMatchObject({ ok: true });
    expect(await postPayout!({ id: again.id, version: 1, operationKey: randomUUID() } as never)).toMatchObject({ ok: true });
    const { payoutDetail } = await import('../../../apps/web/src/lib/settlements');
    const { withTenantContext } = await import('@bookone/db');
    const page = await withTenantContext(tenantId, () => payoutDetail(tenantId, again.id));
    expect(page).toMatchObject({ payout: { status: 'posted', banked: false, net: 229000 }, warning: expect.stringMatching(/Agreed: 3\.00 %/) });
  });

  it('a courier keeps its fee with VAT; the clearing accounts are empty and CoreGuard is clean', async () => {
    const { postPayout, cancelPayoutDraft } = await actions('settlements');
    const cod = { channelId: channel.courier, transactionIds: (await open('courier')).map((i) => i.transactionId), feeNet: 100, feeVat: 18, feeInvoiceNumber: 'CR-1', net: 1062 };
    const first = await draft({ ...cod, reference: 'CR-A' });
    expect(await cancelPayoutDraft!({ id: first.id, version: 1 } as never)).toEqual({ ok: true });
    const r = await draft({ ...cod, reference: 'CR-A' });
    expect(await postPayout!({ id: r.id, version: 1, operationKey: randomUUID() } as never)).toMatchObject({ ok: true });
    const left = await sql`SELECT a.code, sum(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END)::text AS amount FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.tenant_id = ${tenantId} AND a.code IN ('1210', '1220') GROUP BY a.code ORDER BY a.code`;
    expect(left.map((x) => `${x.code} ${x.amount}`)).toEqual(['1210 0.00', '1220 0.00']);
    expect(await findings()).toEqual([]);
  });
});
