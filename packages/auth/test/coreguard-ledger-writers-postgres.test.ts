import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sriLankaToday } from '../../../apps/web/src/lib/opening-stock-date';

/**
 * What every ledger writer posts, kept as a snapshot (guide Step 7: no behaviour change while the writers move to ledger-core).
 * The first snapshot was taken from the old writers. Runs the real server actions; sign-in, permissions and Next.js are stubbed.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined }));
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
  ensureParty: async (input: { name: string; kind?: string; isVendor?: boolean }, actor?: { tenantId: string }) => {
    const sql = postgres((process.env.COREGUARD_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL)!, { max: 1 });
    const tenantId = actor?.tenantId ?? who.tenantId;
    const { name, kind = input.isVendor ? 'vendor' : 'customer' } = input;
    try {
      await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
      const [found] = await sql`SELECT id, name FROM parties WHERE tenant_id = ${tenantId} AND name = ${name}`;
      if (found) return found;
      const [row] = await sql`
        INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor)
        VALUES (${tenantId}, ${name}, ${kind}, ${kind === 'customer' ? '1' : '0'}, ${kind === 'vendor' ? '1' : '0'}) RETURNING id, name`;
      return row;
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
const DAY = '2026-04-12';

describe.skipIf(!runPg)('every ledger writer posts the same rows as before', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const seen = new Set<string>();
  const shop = randomUUID();
  const store = randomUUID();

  const party = async (name: string, kind: string) => {
    const [row] = await sql`
      INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor)
      VALUES (${who.tenantId}, ${name}, ${kind}, ${kind === 'customer' ? '1' : '0'}, ${kind === 'vendor' ? '1' : '0'}) RETURNING id`;
    return String(row!.id);
  };
  const tidy = (value: unknown) => {
    let text = JSON.stringify(value)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
      .replace(/Pilot Beta [0-9a-f]{8}/g, 'Pilot Beta');
    // From 00:00 to 05:30 in Sri Lanka the UTC day is still the day before, and some writers default to it (roadmap item 22).
    const days = [sriLankaToday(), new Date().toISOString().slice(0, 10)];
    for (const day of days) text = text.replaceAll(day, '<today>').replaceAll(day.replaceAll('-', ''), '<yyyymmdd>');
    for (const day of days) text = text.replaceAll(day.slice(0, 7).replace('-', ''), '<yyyymm>');
    return text;
  };
  /** Rows written since the last call, without ids and timestamps, as sorted text. */
  const written = async () => {
    const t = who.tenantId;
    const groups: Record<string, postgres.RowList<postgres.Row[]>> = {
      transactions: await sql`
        SELECT t.id, accounting_type, direction, party, t.description, amount, currency, payment_method, a.code AS payment, s.code AS source,
               t.brand_id IS NOT NULL AS brand, t.location_id IS NOT NULL AS location, book_domain, date, receipt_ref, category_code, category_name,
               category_confidence, category_source, invoice_ref, is_already_settled, t.notes, reverses_transaction_id IS NOT NULL AS reversal
          FROM transactions t JOIN accounts a ON a.id = t.payment_account_id LEFT JOIN accounts s ON s.id = t.transfer_source_account_id WHERE t.tenant_id = ${t}`,
      entries: await sql`
        SELECT id, memo, entry_date, is_balanced, book_domain, notes, transaction_id IS NOT NULL AS linked, brand_id IS NOT NULL AS brand,
               location_id IS NOT NULL AS location FROM journal_entries WHERE tenant_id = ${t}`,
      lines: await sql`
        SELECT l.id, je.memo AS entry, a.code, side, amount, l.memo, l.brand_id IS NOT NULL AS brand, l.location_id IS NOT NULL AS location
          FROM journal_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id WHERE l.tenant_id = ${t}`,
      movements: await sql`
        SELECT m.id, movement_type, p.sku, quantity, m.unit_cost, f.name AS "from", o.name AS "to", reference_type, transaction_id IS NOT NULL AS linked, memo, movement_date
          FROM inventory_movements m JOIN inventory_products p ON p.id = m.product_id
          LEFT JOIN locations f ON f.id = m.from_location_id LEFT JOIN locations o ON o.id = m.to_location_id WHERE m.tenant_id = ${t}`,
      layers: await sql`
        SELECT l.id, p.sku, qty_received, l.unit_cost, source_type, received_on FROM inventory_cost_layers l
          JOIN inventory_products p ON p.id = l.product_id WHERE l.tenant_id = ${t}`,
      consumptions: await sql`
        SELECT c.id, p.sku, qty, c.unit_cost, source_type FROM inventory_cost_layer_consumptions c
          JOIN inventory_products p ON p.id = c.product_id WHERE c.tenant_id = ${t}`,
      allocations: await sql`SELECT id, allocated_amount FROM settlement_allocations WHERE tenant_id = ${t}`,
      documents: await sql`SELECT id, document_type, document_number, status, total, paid_amount, balance_due FROM business_documents WHERE tenant_id = ${t}`,
      audit: await sql`SELECT id, action, table_name, record_id IS NOT NULL AS record, new_values, notes FROM audit_log WHERE tenant_id = ${t}`,
    };
    const out: Record<string, string[]> = {};
    for (const [name, rows] of Object.entries(groups)) {
      const fresh = rows.filter((r) => !seen.has(String(r.id))).map((r) => {
        seen.add(String(r.id));
        const { id: _id, ...rest } = r;
        return tidy(rest);
      });
      if (fresh.length) out[name] = fresh.sort();
    }
    return out;
  };
  /** The company's trial balance in cents, by account. */
  const trialBalance = async () =>
    (await sql`
      SELECT a.code || ' ' || sum(CASE side WHEN 'debit' THEN amount ELSE -amount END)::text AS b
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.tenant_id = ${who.tenantId} GROUP BY a.code ORDER BY a.code`).map((r) => r.b);
  const key = () => randomUUID();
  const submit = async (action: (data: never) => Promise<unknown>, values: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ idempotencyKey: key(), ...values })) data.set(k, v);
    try {
      const result = await action(data as never);
      throw new Error(`no redirect: ${JSON.stringify(result)}`);
    } catch (error) {
      if (!String((error as { digest?: string }).digest).startsWith('NEXT_REDIRECT')) throw error;
    }
  };
  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok ?? r.success, JSON.stringify(r)).toBe(true);
    return r;
  };
  const product = async (sku: string, openingQty: string) => {
    await submit((await actions('inventory')).createProductFromForm!, {
      sku, name: sku, productType: 'physical', unitCost: '250.00', sellPrice: '400.00', openingQty, openingLocationId: shop, sellable: 'on',
    });
    const [row] = await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = ${sku}`;
    return String(row!.id);
  };
  const document = async (input: Record<string, unknown>) =>
    ok((await actions('commercial-docs')).createCommercialDocument!({
      issueDate: DAY, locationId: shop, idempotencyKey: key(), ...input,
    } as never));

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
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'Shop', 'shop'), (${store}, ${who.tenantId}, 'Store', 'warehouse')`;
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

  it('Simple Entry and its reversal', async () => {
    const { recordEntry, reverseTransactionById } = await actions('record-entry');
    const base = {
      party: 'Dialog', description: 'Phone bill', amount: 1180.55, currency: 'LKR', paymentMethod: 'Bank',
      paymentAccount: { kind: 'code', value: '1100' }, date: DAY,
    };
    const post = (over: object) => ok(recordEntry!({ ...base, operationKey: key(), ...over } as never));
    const bill = await post({ direction: 'money_out' });
    await post({ direction: 'money_in', moneyInType: 'new_sale', party: 'Walk-in', description: 'Cash sale', locationId: shop });
    await post({ direction: 'move_money', description: 'Deposit', fromAccount: { kind: 'code', value: '1000' }, toAccount: { kind: 'code', value: '1100' } });
    await post({ direction: 'invoice_bill', invoiceType: 'customer_invoice', paymentMethod: 'Credit', party: 'Nimal', description: 'Sold on credit' });
    await post({ direction: 'money_in', moneyInType: 'customer_payment', party: 'Nimal', description: 'Paid his invoice', invoiceRef: 'X-1' });
    await post({ direction: 'invoice_bill', invoiceType: 'vendor_bill', paymentMethod: 'Credit', party: 'Supplier S', description: 'Bought on credit' });
    await ok(reverseTransactionById!(bill.transactionId as never, key() as never));
    expect(await written()).toMatchSnapshot();
  }, 60_000);

  it('opening balances and advances', async () => {
    const { postOpeningBalances } = await actions('opening-balances');
    await ok(postOpeningBalances!({
      effectiveDate: '2026-04-01', notes: 'Start', operationKey: key(),
      lines: [{ accountCode: '1100', debit: 500000, credit: 0 }, { accountCode: '3000', debit: 0, credit: 500000 }],
    } as never));
    const { issuePartyAdvance, applyPartyAdvance } = await actions('advances');
    const customer = await party('Customer C', 'customer');
    const supplier = await party('Supplier S2', 'vendor');
    const staff = await party('Staff T', 'staff');
    const issue = async (kind: string, partyId: string) =>
      (await ok(issuePartyAdvance!({ kind, partyId, amount: 1000, date: DAY, cashCode: '1100', notes: 'Ahead', idempotencyKey: key() } as never))).data.id;
    const c = await issue('customer', customer);
    const s = await issue('supplier', supplier);
    const t = await issue('staff', staff);
    const { createDocument } = await actions('documents');
    await ok(createDocument!({
      documentType: 'customer_invoice', partyName: 'Customer C', issueDate: DAY, description: 'Work', quantity: 1, unitPrice: 600, accountCode: '4000', operationKey: key(),
    } as never));
    const [doc] = await sql`SELECT id FROM business_documents WHERE tenant_id = ${who.tenantId} ORDER BY created_at DESC LIMIT 1`;
    const apply = (advanceId: string, expectedVersion: number, over: object) =>
      ok(applyPartyAdvance!({ advanceId, expectedVersion, operationKey: key(), ...over } as never));
    await apply(c, 1, { kind: 'apply', amount: 600, documentId: doc!.id });
    await apply(c, 2, { kind: 'refund', amount: 400 });
    await apply(s, 1, { kind: 'refund', amount: 1000 });
    await apply(t, 1, { kind: 'expense_settle', amount: 750.25 });
    await apply(t, 2, { kind: 'return_cash', amount: 249.75 });
    expect(await written()).toMatchSnapshot();
  }, 60_000);

  it('documents, receipts and supplier payments', async () => {
    const { createDocument, allocateDocumentPayment, receiveCustomerPayments, payVendorBills } = await actions('documents');
    const create = async (documentType: string, partyName: string, accountCode: string) => {
      await ok(createDocument!({ documentType, partyName, issueDate: DAY, description: 'Goods', quantity: 2, unitPrice: 250.25, accountCode, notes: 'N', operationKey: key() } as never));
      const [row] = await sql`SELECT id FROM business_documents WHERE tenant_id = ${who.tenantId} ORDER BY created_at DESC LIMIT 1`;
      return String(row!.id);
    };
    const one = await create('customer_invoice', 'Customer D', '4000');
    const two = await create('customer_invoice', 'Customer D', '4000');
    const bill = await create('vendor_bill', 'Supplier D', '6800');
    await ok(allocateDocumentPayment!({ documentId: one, paymentDate: DAY, paymentAccountCode: '1000', amount: 100.1, operationKey: key() } as never));
    await ok(receiveCustomerPayments!({
      paymentDate: DAY, paymentAccountCode: '1100', idempotencyKey: key(), allocations: [{ documentId: one, amount: 400.4 }, { documentId: two, amount: 1 }],
    } as never));
    await ok(payVendorBills!({ paymentDate: DAY, paymentAccountCode: '1100', operationKey: key(), allocations: [{ documentId: bill, amount: 500.5 }] } as never));
    expect(await written()).toMatchSnapshot();
  }, 60_000);

  it('products, stock adjustments and transfers', async () => {
    const inventory = await actions('inventory');
    const a = await product('SKU-A', '10');
    const stockDoc = (values: Record<string, string>) =>
      submit(inventory.createStockDocFromForm!, { docDate: sriLankaToday(), lineCount: '1', line_0_productId: a, ...values });
    await stockDoc({ docType: 'adjustment', fromLocationId: shop, line_0_quantity: '-3', reason: 'Broken' });
    await stockDoc({ docType: 'adjustment', fromLocationId: shop, line_0_quantity: '2.5' });
    await stockDoc({ docType: 'transfer', fromLocationId: shop, toLocationId: store, line_0_quantity: '4' });
    await ok(inventory.createStockTransfer!({ fromLocationId: store, toLocationId: shop, lines: [{ productId: a, quantity: 1 }], operationKey: key() } as never));
    expect(await written()).toMatchSnapshot();
  }, 60_000);

  it('sales, purchases and returns', async () => {
    const p = await product('SKU-B', '20');
    const line = (quantity: number, unitPrice: number) => ({ productId: p, description: 'SKU-B', quantity, unitPrice });
    const invoice = await document({ documentType: 'sales_invoice', partyName: 'Customer E', invoiceKind: 'tax_invoice', headerDiscount: 10, lines: [line(3, 400)] });
    await document({ documentType: 'pos_sale', partyName: 'Walk-in', paymentAccountCode: '1200', lines: [line(1, 400)] });
    await document({ documentType: 'sales_return', partyName: 'Customer E', sourceDocumentId: invoice.id, lines: [line(1, 400)] });
    const tomorrow = { issueDate: '2026-04-13' };
    const bill = await document({ ...tomorrow, documentType: 'purchase', partyName: 'Supplier E', invoiceKind: 'tax_invoice', freightAmount: 12.5, lines: [line(5, 260), { description: 'Delivery', quantity: 1, unitPrice: 99.99 }] });
    await document({ ...tomorrow, documentType: 'cash_purchase', partyName: 'Supplier E', paymentAccountCode: '1000', lines: [line(2, 255)] });
    await document({ ...tomorrow, documentType: 'purchase_return', partyName: 'Supplier E', sourceDocumentId: bill.id, lines: [line(1, 260)] });
    await sql`INSERT INTO purchase_settings (tenant_id, post_grni_on_receipt) VALUES (${who.tenantId}, '1')`;
    const order = await document({ ...tomorrow, documentType: 'purchase_order', partyName: 'Supplier E', lines: [line(4, 250)] });
    await document({ ...tomorrow, documentType: 'goods_receipt', partyName: 'Supplier E', sourceDocumentId: order.id, lines: [line(4, 250)] });
    await sql`UPDATE purchase_settings SET require_bill_approval = '1' WHERE tenant_id = ${who.tenantId}`;
    const pending = await document({ ...tomorrow, documentType: 'purchase', partyName: 'Supplier E', lines: [line(2, 245)] });
    await ok((await actions('commercial-docs')).approvePurchaseDocument!(pending.id as never, key() as never));
    expect(await written()).toMatchSnapshot();
  }, 120_000);

  it('hire deposits and charges', async () => {
    const sale = await document({ documentType: 'sales_invoice', partyName: 'Customer F', lines: [{ description: 'Tent hire', quantity: 1, unitPrice: 5000, accountCode: '4400' }] });
    await sql`INSERT INTO rental_events (tenant_id, document_id, hire_from, hire_to) VALUES (${who.tenantId}, ${sale.id}, '2026-04-12', '2026-04-14')`;
    // The charges invoice asks for no location, so it needs a company with one.
    await sql`UPDATE locations SET voided_at = now() WHERE id = ${store}`;
    const rental = await actions('rental-money');
    await ok(rental.collectRentalDeposit!({ documentId: sale.id, amount: 1000, operationKey: key() } as never));
    await ok(rental.refundRentalDeposit!({ documentId: sale.id, amount: 250, operationKey: key() } as never));
    await ok(rental.invoiceHireCharges!({ documentId: sale.id, damageCharge: 300, lateFee: 50, applyDeposit: true, operationKey: key() } as never));
    expect(await written()).toMatchSnapshot();
    expect(await trialBalance()).toMatchSnapshot();
  }, 60_000);

  it('incorporation carries the business balances into the new company', async () => {
    const alpha = { ...who };
    who.id = seed.companies.beta.owner.id;
    who.tenantId = seed.companies.beta.tenantId;
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`UPDATE tenants SET entity_kind = 'sole_prop', capability_tier = 'full' WHERE id = ${who.tenantId}`;
    const { recordEntry } = await actions('record-entry');
    const base = {
      party: 'Client', description: 'Sole work', amount: 900.1, currency: 'LKR', paymentMethod: 'Bank',
      paymentAccount: { kind: 'code', value: '1100' }, date: DAY, bookDomain: 'business',
    };
    await ok(recordEntry!({ ...base, operationKey: key(), direction: 'money_in', moneyInType: 'new_sale' } as never));
    await ok(recordEntry!({ ...base, operationKey: key(), direction: 'invoice_bill', invoiceType: 'customer_invoice', paymentMethod: 'Credit', amount: 50 } as never));
    await ok((await actions('entity-lifecycle')).incorporateSoleToCompany!({ companyName: `Beta ${seed.runId} Pvt Ltd`, operationKey: key() } as never));
    const [made] = await sql`SELECT id FROM tenants WHERE name = ${`Beta ${seed.runId} Pvt Ltd`}`;
    who.tenantId = String(made!.id);
    seed.extraTenantIds = [who.tenantId];
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    // The customer balance moved to a customer of the new company (guard G10).
    expect((await sql`
      SELECT p.name, p.tenant_id = l.tenant_id AS own FROM journal_lines l JOIN accounts a ON a.id = l.account_id
        JOIN parties p ON p.id = l.party_id WHERE l.tenant_id = ${who.tenantId} AND a.code = '1300'`).map((r) => ({ ...r }))).toEqual([{ name: 'Client', own: true }]);
    const rows = await written();
    delete rows.audit;
    expect(rows).toMatchSnapshot();
    Object.assign(who, alpha);
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
  }, 60_000);

  it('opening balances of customers, one line for each, and a merged customer', async () => {
    const { postOpeningBalances } = await actions('opening-balances');
    const [one, two] = [await party('Opening One', 'customer'), await party('Opening Two', 'customer')];
    const input = (lines: object[]) => ({ effectiveDate: '2026-04-02', operationKey: key(), lines: [...lines, { accountCode: '3000', debit: 0, credit: 70 }] });
    const unnamed = await postOpeningBalances!(input([{ accountCode: '1300', debit: 70, credit: 0 }]) as never);
    expect(unnamed.error).toContain('choose the customer');
    const run = await ok(postOpeningBalances!(input([
      { accountCode: '1300', partyId: one, debit: 40, credit: 0 }, { accountCode: '1300', partyId: two, debit: 30, credit: 0 },
    ]) as never));
    const lines = (tx: string) => sql`
      SELECT l.party_id, l.side, l.amount FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
       WHERE e.transaction_id = ${tx} AND l.party_id IS NOT NULL ORDER BY l.amount`;
    const [entry] = await sql`SELECT transaction_id AS tx FROM journal_entries WHERE id = ${run.data.journalId}`;
    expect((await lines(entry!.tx)).map((l) => l.party_id)).toEqual([two, one]);
    // "Two" was a duplicate of "One": the reversal goes to the customer that is left.
    await sql`UPDATE parties SET merged_into_id = ${one}, voided_at = now() WHERE id = ${two}`;
    const back = await ok((await actions('record-entry')).reverseTransactionById!(entry!.tx as never, key() as never));
    expect((await lines(back.reversalTransactionId)).map((l) => [l.party_id, l.side, l.amount])).toEqual([[one, 'credit', '30.00'], [one, 'credit', '40.00']]);
  }, 60_000);

  it('the same form sent twice posts once', async () => {
    const before = await trialBalance();
    /** Sends the request, then again with the same key: the same answer and nothing more in the books. */
    const twice = async (name: string, send: (k: string) => Promise<any>) => {
      const k = key();
      const first = await ok(send(k));
      const after = await trialBalance();
      expect(after, name).not.toEqual(before);
      expect(await ok(send(k)), name).toEqual(first);
      expect(await trialBalance(), name).toEqual(after);
      return first;
    };
    const { recordEntry, reverseTransactionById } = await actions('record-entry');
    const entry = {
      direction: 'money_out', party: 'Once', description: 'Once', amount: 77.77, currency: 'LKR', paymentMethod: 'Bank',
      paymentAccount: { kind: 'code', value: '1100' }, date: DAY,
    };
    const posted = await twice('Simple Entry', (operationKey) => recordEntry!({ ...entry, operationKey } as never));
    expect((await recordEntry!(entry as never)).error).toContain('Reload the page');

    const [hire] = await sql`SELECT document_id AS id FROM rental_events WHERE tenant_id = ${who.tenantId}`;
    const { collectRentalDeposit } = await actions('rental-money');
    await twice('hire deposit', (operationKey) => collectRentalDeposit!({ documentId: hire!.id, amount: 30, operationKey } as never));

    const movements = async () => Number((await sql`SELECT count(*) AS n FROM inventory_movements WHERE tenant_id = ${who.tenantId}`)[0]!.n);
    const tent = await product('TENT-1', '5');
    const start = await movements();
    const adjustment = { docType: 'adjustment', docDate: DAY, fromLocationId: shop, lineCount: '1', line_0_productId: tent, line_0_quantity: '-1', idempotencyKey: key() };
    const { createStockDocFromForm } = await actions('inventory');
    await submit(createStockDocFromForm!, adjustment);
    await submit(createStockDocFromForm!, adjustment);
    expect(await movements()).toBe(start + 1);

    // Hire: out and back, each sent twice. Two good, one missing.
    await sql`UPDATE inventory_products SET product_type = 'rental' WHERE id = ${tent}`;
    await sql`INSERT INTO locations (tenant_id, name, location_type) VALUES (${who.tenantId}, 'Out on hire', 'on_rent')`;
    const [booking] = await sql`
      INSERT INTO rental_booking_lines (tenant_id, document_id, product_id, location_id, qty, hire_from, hire_to, status)
      VALUES (${who.tenantId}, ${hire!.id}, ${tent}, ${shop}, 3, '2026-04-12', '2026-04-14', 'reserved') RETURNING id`;
    const { dispatchRentalLine, returnRentalLine } = await actions('rental-bookings');
    const out = key();
    await ok(dispatchRentalLine!(booking!.id as never, out as never));
    await ok(dispatchRentalLine!(booking!.id as never, out as never));
    expect(await movements()).toBe(start + 2);
    const back = { bookingLineId: booking!.id, goodQty: 1, damagedQty: 0, missingQty: 1, goodDestination: 'warehouse', operationKey: key() };
    await ok(returnRentalLine!(back as never));
    await ok(returnRentalLine!(back as never));
    expect(await movements()).toBe(start + 4);
    // The missing one leaves the books at its cost: expense 5150, stock lot and on-hand together, once.
    const writeOff = await sql`
      SELECT a.code, l.side, l.amount, e.id AS entry FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id
       WHERE e.tenant_id = ${who.tenantId} AND e.id IN (SELECT x.journal_entry_id FROM journal_lines x JOIN accounts y ON y.id = x.account_id WHERE y.code = '5150') ORDER BY a.code`;
    expect(writeOff.map((l) => [l.code, l.side, l.amount])).toEqual([['5100', 'credit', '250.00'], ['5150', 'debit', '250.00']]);
    const [left] = await sql`
      SELECT (SELECT sum(qty_remaining)::float FROM inventory_cost_layers WHERE product_id = ${tent} AND voided_at IS NULL) AS lots,
             (SELECT sum(qty_on_hand)::float FROM inventory_stock_levels WHERE product_id = ${tent}) AS on_hand,
             (SELECT transaction_id IS NOT NULL FROM inventory_movements WHERE product_id = ${tent} AND reference_type = 'rental_return') AS linked`;
    expect({ ...left }).toEqual({ lots: 3, on_hand: 3, linked: true });
    const { REGISTRY, runChecks } = await import('../../coreguard/src');
    const findings = (await runChecks(sql, who.tenantId, REGISTRY.filter((c) => /^CG-I/.test(c.id)), { costingMethod: 'fifo' })).flatMap((r) => r.findings.map((f) => `${r.checkId} ${f.message} ${JSON.stringify(f.subject)}`));
    expect(findings).toEqual([]);

    const documents = await actions('documents');
    const bill = { documentType: 'vendor_bill', partyName: 'Supplier Once', issueDate: DAY, description: 'Once', quantity: 1, unitPrice: 80, accountCode: '6800' };
    await twice('vendor bill', (operationKey) => documents.createDocument!({ ...bill, operationKey } as never));
    const [open] = await sql`SELECT id FROM business_documents WHERE tenant_id = ${who.tenantId} ORDER BY created_at DESC LIMIT 1`;
    const pay = { paymentDate: DAY, paymentAccountCode: '1100', allocations: [{ documentId: open!.id, amount: 20 }] };
    await twice('supplier payment', (operationKey) => documents.payVendorBills!({ ...pay, operationKey } as never));
    // The same key with another amount is refused (BUG-0032), and a refused payment is not remembered.
    const payKey = key();
    expect((await documents.payVendorBills!({ ...pay, allocations: [{ documentId: open!.id, amount: 500 }], operationKey: payKey } as never)).ok).toBe(false);
    await ok(documents.payVendorBills!({ ...pay, operationKey: payKey } as never));
    expect((await documents.payVendorBills!({ ...pay, allocations: [{ documentId: open!.id, amount: 21 }], operationKey: payKey } as never)).error).toContain('already saved');

    // Sales invoice, POS sale and bill approval.
    const item = await product('ONCE-1', '10');
    const buyer = await party('Buyer Once', 'customer');
    const maker = await party('Maker Once', 'vendor');
    const { createCommercialDocument, approvePurchaseDocument } = await actions('commercial-docs');
    const invoice = {
      documentType: 'sales_invoice', partyId: buyer, partyName: 'Buyer Once', issueDate: DAY, locationId: shop,
      lines: [{ productId: item, description: 'Item', quantity: 1, unitPrice: 400 }],
    };
    let saleKey = '';
    await twice('sales invoice', (idempotencyKey) => createCommercialDocument!({ ...invoice, idempotencyKey: (saleKey = idempotencyKey) } as never));
    const changed = { ...invoice, lines: [{ ...invoice.lines[0], quantity: 2 }], idempotencyKey: saleKey };
    expect((await createCommercialDocument!(changed as never)).error).toContain('already saved');
    expect((await createCommercialDocument!(invoice as never)).error).toContain('Reload the page');
    await twice('POS sale', (idempotencyKey) =>
      createCommercialDocument!({ ...invoice, documentType: 'pos_sale', paymentAccountCode: '1000', posMode: 'sale', idempotencyKey } as never));
    await sql`UPDATE purchase_settings SET require_bill_approval = '1' WHERE tenant_id = ${who.tenantId}`;
    const waiting = await ok(createCommercialDocument!({
      documentType: 'purchase', partyId: maker, partyName: 'Maker Once', issueDate: DAY, locationId: shop, idempotencyKey: key(),
      lines: [{ productId: item, description: 'Item', quantity: 1, unitPrice: 250 }],
    } as never));
    await twice('bill approval', (operationKey) => approvePurchaseDocument!(waiting.id as never, operationKey as never));

    // A bank line keeps its key until the entry made from it is reversed.
    const { bankLineKey } = await import('../../../apps/web/src/lib/bank-line-key');
    const line = randomUUID();
    const lineKey = await bankLineKey(who.tenantId, line, 'entry');
    const made = await ok(recordEntry!({ ...entry, description: 'Bank line', operationKey: lineKey } as never));
    expect(await bankLineKey(who.tenantId, line, 'entry')).toBe(lineKey);
    await ok(reverseTransactionById!(made.transactionId as never, key() as never));
    expect(await bankLineKey(who.tenantId, line, 'entry')).not.toBe(lineKey);

    const k = key();
    const undone = await ok(reverseTransactionById!(posted.transactionId as never, k as never));
    expect(await ok(reverseTransactionById!(posted.transactionId as never, k as never))).toEqual(undone);
    expect((await reverseTransactionById!(posted.transactionId as never, key() as never)).error).toBe('This transaction already has a reversing entry.');
  }, 60_000);
});
