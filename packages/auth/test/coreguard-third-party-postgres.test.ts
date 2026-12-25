import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** GC-001 events E25a to E25c3 and E25e1 through the real server actions, with the amounts of the answer key (draft, B1). BR-2 and BR-3. */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
const job = vi.hoisted(() => ({ slug: 'sales', denied: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async (key: string) => {
    if (job.denied.includes(key)) throw new Error('You do not have permission to do that.');
  },
  requireWriteOrRedirect: async () => undefined,
  getMyAccess: async () => ({ jobSlug: job.slug, allows: (key: string) => !job.denied.includes(key) }),
}));
vi.mock('@/lib/module-access', () => ({ assertModuleWrite: async () => undefined, requireModuleWriteOrRedirect: async () => undefined }));
vi.mock('@/lib/dimension-scope', () => ({
  assertDimensionScope: async () => undefined,
  columnInScope: () => undefined,
  currentDimensionScope: async () => ({}),
  dimensionScopeForUser: async () => ({}),
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));
vi.mock('@/app/actions/inventory-settings', () => ({
  getInventorySettings: async () => (await import('../../../apps/web/src/lib/tenant-settings')).loadInventorySettings(who.tenantId),
}));
vi.mock('@/app/actions/purchase-settings', () => ({
  getPurchaseSettings: async () => (await import('../../../apps/web/src/lib/tenant-settings')).loadPurchaseSettings(who.tenantId),
}));
vi.mock('@/app/actions/parties', () => ({
  ensureParty: async (input: { name: string }) => {
    const sql = postgres((process.env.COREGUARD_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL)!, { max: 1 });
    try {
      await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
      return (await sql`SELECT id, name FROM parties WHERE tenant_id = ${who.tenantId} AND name = ${input.name}`)[0];
    } finally {
      await sql.end({ timeout: 5 });
    }
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const DAY = '2026-06-10';
const key = () => randomUUID();

describe.skipIf(!runPg)('someone else pays the invoice (BR-2) and money before an invoice (BR-3)', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let led: string;
  const shop = randomUUID();
  const people: Record<string, string> = {};
  const proof = (name = 'letter.pdf') => `tenants/${who.tenantId}/receipts/${who.id}/${randomUUID()}-${name}`;

  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok ?? r.success, JSON.stringify(r)).toBe(true);
    return r;
  };
  const document = async (input: Record<string, unknown>) =>
    ok((await actions('commercial-docs')).createCommercialDocument!({ issueDate: DAY, locationId: shop, idempotencyKey: key(), invoiceKind: 'tax_invoice', ...input } as never));
  const invoice = (partyName: string, quantity: number) =>
    document({ documentType: 'sales_invoice', partyName, lines: [{ productId: led, description: 'LED-9W', quantity, unitPrice: 400 }] });
  const back = (partyName: string, sourceDocumentId: string, quantity: number, over: object = {}) =>
    document({ documentType: 'sales_return', partyName, sourceDocumentId, issueDate: '2026-06-12', lines: [{ productId: led, description: 'LED-9W', quantity, unitPrice: 400 }], ...over });
  const receive = async (documentId: string, amount: number, over: object = {}) =>
    (await actions('documents')).receiveCustomerPayments!({ paymentDate: DAY, paymentAccountCode: '1100', idempotencyKey: key(), allocations: [{ documentId, amount }], ...over } as never);
  const refund = async (creditNoteId: string, payeePartyId: string, amount: number, over: object = {}) =>
    (await actions('third-party-payments')).refundCustomerCredit!({ creditNoteId, payeePartyId, amount, date: '2026-06-14', paymentAccountCode: '1100', operationKey: key(), ...over } as never);
  const doc = async (id: string) => ({ ...(await sql`SELECT total, paid_amount, balance_due, status FROM business_documents WHERE id = ${id}`)[0] });
  const posted = async () => (await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${who.tenantId}`)[0]!.n;
  const last = async () =>
    (await sql`SELECT a.code, l.side, l.amount, p.name FROM journal_lines l JOIN accounts a ON a.id = l.account_id LEFT JOIN parties p ON p.id = l.party_id
      WHERE l.journal_entry_id = (SELECT id FROM journal_entries WHERE tenant_id = ${who.tenantId} ORDER BY created_at DESC LIMIT 1) ORDER BY a.code`).map((l) => [l.code, l.side, l.amount, l.name]);
  const findings = async () => {
    const { REGISTRY, runChecks } = await import('../../coreguard/src');
    return (await runChecks(sql, who.tenantId, REGISTRY.filter((c) => /^CG-A/.test(c.id)), { costingMethod: 'fifo' })).flatMap((r) => [...(r.error ? [r.error] : []), ...r.findings.map((f) => f.message)]);
  };
  const details = { reason: 'parent_company', reference: 'NH/PAY/2026/014', note: "Parent company settles its subsidiary's invoice" };

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${who.tenantId}, 'fifo', 'block')`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${who.tenantId}, '1', '18')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'Shop', 'shop')`;
    for (const name of ['CUS-001', 'CUS-003', 'CUS-004', 'CUS-005']) {
      people[name] = String((await sql`INSERT INTO parties (tenant_id, name, kind, is_customer) VALUES (${who.tenantId}, ${name}, 'customer', '1') RETURNING id`)[0]!.id);
    }
    const data = new FormData();
    for (const [k, v] of Object.entries({ idempotencyKey: key(), sku: 'LED-9W', name: 'LED-9W', productType: 'physical', unitCost: '250.00', sellPrice: '400.00', openingQty: '1000', openingLocationId: shop, sellable: 'on' })) data.set(k, v);
    await (await actions('inventory')).createProductFromForm!(data as never).catch((e) => {
      if (!String(e.digest).startsWith('NEXT_REDIRECT')) throw e;
    });
    led = String((await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = 'LED-9W'`)[0]!.id);
    // Opening stock is dated today; the events of the answer key are in June.
    await sql`UPDATE inventory_cost_layers SET received_on = '2026-04-01' WHERE tenant_id = ${who.tenantId}`.catch(() => undefined);
  }, 60_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 60_000);

  let inv: string;
  let note: string;

  it('E25a: paid by another company without saying why: refused, nothing posted', async () => {
    inv = (await invoice('CUS-003', 150)).id;
    expect(await doc(inv)).toMatchObject({ total: '70800.00', balance_due: '70800.00' });
    const before = await posted();
    const result = await receive(inv, 70800, { paidBy: { partyId: people['CUS-004'] } });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/reason and a reference/);
    expect(await posted()).toBe(before);
  });

  it('E25b: with reason and reference it is accepted; the debt and the receivable stay with the customer', async () => {
    const result = await ok(receive(inv, 70800, { paidBy: { partyId: people['CUS-004'], ...details } }));
    expect(await last()).toEqual([['1100', 'debit', '70800.00', null], ['1300', 'credit', '70800.00', 'CUS-003']]);
    expect(await doc(inv)).toEqual({ total: '70800.00', paid_amount: '70800.00', balance_due: '0.00', status: 'paid' });
    const facts = await (await actions('documents')).loadPaymentPrintFacts!(result.paymentIds as never);
    expect(facts.partyName).toBe('CUS-003');
    expect(facts.receivedFrom).toBe('CUS-004');
    expect(facts.onBehalf).toEqual(['Payment received from CUS-004 on your behalf — ref NH/PAY/2026/014']);
    expect(await (await actions('third-party-payments')).listDocumentPayments!(inv as never)).toEqual([
      expect.objectContaining({ date: DAY, amount: 70800, payerName: 'CUS-004', thirdParty: true, reference: 'NH/PAY/2026/014', reason: 'Parent company' }),
    ]);
  });

  it('E25c1 to E25c3: the credit goes back to who paid, not to the customer', async () => {
    note = (await back('CUS-003', inv, 5)).id;
    expect(await doc(note)).toMatchObject({ total: '2360.00', balance_due: '2360.00' });
    const options = await (await actions('third-party-payments')).getRefundOptions!(note as never);
    expect(options.payees.map((p: any) => [p.name, p.amount, p.needsApproval])).toEqual([['CUS-004', 2360, false], ['CUS-003', 2360, true]]);

    const before = await posted();
    job.denied = ['sales.third_party_refund.approve'];
    const refused = await refund(note, people['CUS-003']!, 2360);
    expect(refused.error).toMatch(/CUS-004/);
    expect(await posted()).toBe(before);

    await ok(refund(note, people['CUS-004']!, 2360));
    expect(await last()).toEqual([['1100', 'credit', '2360.00', null], ['1300', 'debit', '2360.00', 'CUS-003']]);
    expect(await doc(note)).toMatchObject({ paid_amount: '2360.00', balance_due: '0.00' });
    expect(await findings()).toEqual([]);
    job.denied = [];
  });

  it('a refund to someone else needs the permission, a reason and a proof, and is logged', async () => {
    const second = (await back('CUS-003', inv, 10)).id;
    const why = { approvalReason: 'The parent company asked for it in writing' };
    job.denied = ['sales.third_party_refund.approve'];
    expect((await refund(second, people['CUS-003']!, 4720, { ...why, attachmentRef: proof() })).error).toMatch(/owner or an admin/);
    job.denied = [];
    expect((await refund(second, people['CUS-003']!, 4720, { attachmentRef: proof() })).error).toMatch(/reason/);
    expect((await refund(second, people['CUS-003']!, 4720, why)).error).toMatch(/proof/);
    expect((await refund(second, people['CUS-003']!, 4720, { ...why, attachmentRef: `tenants/${randomUUID()}/receipts/${who.id}/${randomUUID()}-x.pdf` })).error).toMatch(/proof/);
    expect((await refund(second, people['CUS-001']!, 4720, { ...why, attachmentRef: proof() })).error).toMatch(/customer or who paid/);
    await ok(refund(second, people['CUS-003']!, 4720, { ...why, attachmentRef: proof() }));
    const [log] = await sql`SELECT al.notes, sa.third_party_attachment_id IS NOT NULL AS proof FROM audit_log al JOIN settlement_allocations sa ON sa.id = al.record_id
      WHERE al.tenant_id = ${who.tenantId} AND al.action = 'APPROVE_THIRD_PARTY_REFUND'`;
    expect({ ...log }).toEqual({ notes: why.approvalReason, proof: true });
    expect(await findings()).toEqual([]);
  });

  it('the payer gets back no more than it paid, and the same form twice refunds once', async () => {
    const mixed = (await invoice('CUS-003', 10)).id;
    await ok(receive(mixed, 1000, { paidBy: { partyId: people['CUS-004'], ...details } }));
    await ok(receive(mixed, 3720));
    const cn = (await back('CUS-003', mixed, 10)).id;
    expect((await refund(cn, people['CUS-004']!, 1000.01)).error).toMatch(/1,000\.00/);
    const operationKey = key();
    const first = await ok(refund(cn, people['CUS-004']!, 1000, { operationKey }));
    expect(await ok(refund(cn, people['CUS-004']!, 1000, { operationKey }))).toEqual(first);
    expect((await refund(cn, people['CUS-004']!, 1)).error).toMatch(/0\.00/);
    await ok(refund(cn, people['CUS-003']!, 3720));
    expect(await doc(cn)).toMatchObject({ balance_due: '0.00' });
    expect(await findings()).toEqual([]);
  });

  it('a return refunded in cash is refused when someone else paid the invoice', async () => {
    const result = await (await actions('commercial-docs')).createCommercialDocument!({
      issueDate: '2026-06-12', locationId: shop, idempotencyKey: key(), invoiceKind: 'tax_invoice', documentType: 'sales_return', partyName: 'CUS-003',
      sourceDocumentId: inv, paymentAccountCode: '1000', lines: [{ productId: led, description: 'LED-9W', quantity: 1, unitPrice: 400 }],
    } as never);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/someone else paid/i);
  });

  it('company settings: others may not pay, or a proof is required', async () => {
    const other = (await invoice('CUS-001', 1)).id;
    const paidBy = { partyId: people['CUS-004'], ...details };
    await sql`UPDATE sales_settings SET allow_third_party_payments = '0' WHERE tenant_id = ${who.tenantId}`;
    expect((await receive(other, 100, { paidBy })).error).toMatch(/Sales settings/);
    await sql`UPDATE sales_settings SET allow_third_party_payments = '1', third_party_attachment_since = now() WHERE tenant_id = ${who.tenantId}`;
    if (!(await sql`UPDATE company_profiles SET business_sector = 'gems_jewellery' WHERE tenant_id = ${who.tenantId} RETURNING id`).length) {
      await sql`INSERT INTO company_profiles (tenant_id, legal_name, business_sector) VALUES (${who.tenantId}, 'Alpha', 'gems_jewellery')`;
    }
    expect((await receive(other, 100, { paidBy })).error).toMatch(/proof/);
    await ok(receive(other, 100, { paidBy: { ...paidBy, attachmentRef: proof() } }));
    expect(await findings()).toEqual([]);

    // Turning the requirement off in this sector: owner or admin, confirmed, logged. Turning it on again dates it.
    const save = async (values: Record<string, string>) => {
      const data = new FormData();
      for (const [k, v] of Object.entries({ vatRegistered: 'on', allowThirdPartyPayments: 'on', ...values })) data.set(k, v);
      try {
        await (await actions('sales-settings')).saveSalesSettingsFromForm!(data as never);
        return 'no redirect';
      } catch (e) {
        return String((e as Error).message);
      }
    };
    const setting = async () => (await sql`SELECT require_third_party_attachment AS r FROM sales_settings WHERE tenant_id = ${who.tenantId}`)[0]!.r;
    expect(await save({ requireThirdPartyAttachment: 'no' })).toMatch(/err=/);
    expect(await save({ requireThirdPartyAttachment: 'no', confirmNoAttachment: 'on' })).toMatch(/err=/);
    expect(await setting()).toBe(null);
    job.slug = 'owner';
    expect(await save({ requireThirdPartyAttachment: 'no' })).toMatch(/err=/);
    expect(await save({ requireThirdPartyAttachment: 'no', confirmNoAttachment: 'on' })).toMatch(/flash=saved/);
    expect(await setting()).toBe('0');
    expect((await sql`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = ${who.tenantId} AND action = 'THIRD_PARTY_ATTACHMENT_OFF'`)[0]!.n).toBe(1);
    await ok(receive(other, 100, { paidBy }));
    expect(await save({ requireThirdPartyAttachment: 'sector' })).toMatch(/flash=saved/);
    expect(await setting()).toBe(null);
    expect(await findings(), 'the payment without a proof was fine when it was made').toEqual([]);
  });

  it('a reversed payment opens the invoice again and no longer counts as paid by someone else', async () => {
    const again = (await invoice('CUS-001', 2)).id;
    const number = String((await sql`SELECT document_number AS n FROM business_documents WHERE id = ${again}`)[0]!.n);
    const paid = await ok(receive(again, 944, { paymentDate: '2026-06-20', paidBy: { partyId: people['CUS-004'], ...details, attachmentRef: proof() } }));
    await ok((await actions('record-entry')).reverseTransactionById!(paid.paymentIds[0] as never, key() as never));
    expect(await doc(again)).toMatchObject({ balance_due: '944.00', status: 'open' });
    expect(await (await actions('third-party-payments')).listDocumentPayments!(again as never)).toEqual([]);
    expect(await (await actions('documents')).loadPaymentPrintFacts!(paid.paymentIds as never)).toMatchObject({ rows: [], total: 0 });
    // Paid on 20 June and undone today: open on 15 June, paid on 25 June, open again now.
    const openOn = async (asOf: string) => JSON.stringify(await (await actions('commercial-docs')).getArAgingSummary!(asOf as never)).includes(number);
    expect([await openOn('2026-06-15'), await openOn('2026-06-25'), await openOn(sriLankaToday())]).toEqual([true, false, true]);
  });

  it('E25e1: money from a customer who owes nothing is an advance in a VAT-registered company', async () => {
    const recordEntry = (await actions('record-entry')).recordEntry!;
    const entry = { party: 'CUS-005', description: 'Money on account', amount: 23600, currency: 'LKR', paymentMethod: 'Bank', paymentAccount: { kind: 'code', value: '1100' }, date: '2026-06-16', direction: 'money_in', moneyInType: 'customer_payment' };
    const before = await posted();
    const refused = await recordEntry({ ...entry, operationKey: key() } as never);
    expect(refused.error).toMatch(/Advances/);
    expect(await posted()).toBe(before);
    await sql`UPDATE sales_settings SET vat_registered = '0' WHERE tenant_id = ${who.tenantId}`;
    await ok(recordEntry({ ...entry, operationKey: key() } as never));
  });
});
