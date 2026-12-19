import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Oracle, type Books, type Command } from '../../coreguard/src/golden/oracle';

/**
 * Guide Step 10, properties P01 to P13: random commands through the real actions, compared with an independent model.
 * Every run is one database transaction that is rolled back, so runs cannot disturb each other and a failing run can be made smaller.
 * COREGUARD_PROPERTY_RUNS and COREGUARD_PROPERTY_SEED change the number of runs and the seed; a failure prints the seed.
 * COREGUARD_PROPERTY_PATH (printed as `path`) starts at the failing run; use it with -t and the seed.
 * COREGUARD_PROPERTY_SHRINK=1 looks for the smallest failing run.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const numRuns = Number(process.env.COREGUARD_PROPERTY_RUNS || 200);
const seed = Number(process.env.COREGUARD_PROPERTY_SEED || 20261203);
/** Making a failing run smaller repeats it many times, so it is only done when asked for. */
const config = { numRuns, seed, endOnFailure: process.env.COREGUARD_PROPERTY_SHRINK !== '1', ...(process.env.COREGUARD_PROPERTY_PATH ? { path: process.env.COREGUARD_PROPERTY_PATH } : {}) } as const;

const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Properties' }, session: { id: `cg-sess-${who.email}` } }) } } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const DAY = '2026-06-10';
const SIZE = { customers: 3, suppliers: 2, products: 2 };
const rupees = (cents: number) => cents / 100;

/** A command as drawn. Amounts of payments are a share of what is open, so that most of them are possible. */
type Step =
  | { kind: 'buy'; supplier: number; product: number; qty: number; price: number; vat: boolean; cash: boolean }
  | { kind: 'sell'; customer: number; product: number; qty: number; price: number; off: number; cash: boolean }
  | { kind: 'receive'; pick: number; share: number; payer: number | null }
  | { kind: 'pay'; pick: number; share: number }
  | { kind: 'writeOff'; product: number; qty: number }
  | { kind: 'spend'; amount: number }
  | { kind: 'transfer'; amount: number };

const price = fc.oneof(fc.integer({ min: 100, max: 5_000_000 }), fc.integer({ min: 0, max: 9 }).map((n) => 125 + n * 25));
const product = fc.nat(SIZE.products - 1);
const buy = fc.record({ kind: fc.constant('buy' as const), supplier: fc.nat(SIZE.suppliers - 1), product, qty: fc.integer({ min: 1, max: 20 }), price, vat: fc.boolean(), cash: fc.boolean() });
const sell = fc.record({ kind: fc.constant('sell' as const), customer: fc.nat(SIZE.customers - 1), product, qty: fc.integer({ min: 1, max: 12 }), price, off: fc.integer({ min: 0, max: 60 }), cash: fc.boolean() });
const receive = fc.record({ kind: fc.constant('receive' as const), pick: fc.nat(9), share: fc.integer({ min: 1, max: 110 }), payer: fc.option(fc.nat(SIZE.customers - 1)) });
const pay = fc.record({ kind: fc.constant('pay' as const), pick: fc.nat(9), share: fc.integer({ min: 1, max: 110 }) });
const writeOff = fc.record({ kind: fc.constant('writeOff' as const), product, qty: fc.integer({ min: 1, max: 6 }) });
const spend = fc.record({ kind: fc.constant('spend' as const), amount: fc.integer({ min: 1, max: 9_999_999 }) });
const transfer = fc.record({ kind: fc.constant('transfer' as const), amount: fc.integer({ min: 1, max: 9_999_999 }) });
const step: fc.Arbitrary<Step> = fc.oneof({ weight: 4, arbitrary: buy }, { weight: 4, arbitrary: sell }, { weight: 3, arbitrary: receive }, { weight: 2, arbitrary: pay }, writeOff, spend, transfer);
/** Starts with goods, so that sales are possible. */
const steps = (max: number) => fc.tuple(buy, fc.array(step, { minLength: 1, maxLength: max })).map(([first, rest]): Step[] => [first, ...rest]);

describe.skipIf(!runPg)('properties', () => {
  let sql: postgres.Sql;
  let adminUrl: string;
  let pilot: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  let other: { tenantId: string; product: string };
  const products: string[] = [];
  const customers: string[] = [];
  const suppliers: string[] = [];
  const ROLLBACK = new Error('rollback');

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    adminUrl = assertPilotTargets().databaseUrl;
    sql = (await import('postgres')).default(adminUrl, { max: 1, onnotice: () => {} });
    pilot = await seedPilotCompanies(adminUrl);
    tenantId = pilot.companies.alpha.tenantId;
    const newProduct = async (tenant: string, sku: string) =>
      String(
        (
          await sql`INSERT INTO inventory_products (tenant_id, sku, name, product_type, unit_cost, sell_price, tax_status)
            VALUES (${tenant}, ${sku}, ${sku}, 'physical', 0, 0, 'standard') RETURNING id`
        )[0]!.id,
      );
    for (const tenant of [tenantId, pilot.companies.beta.tenantId]) {
      await sql`SELECT set_config('app.current_tenant_id', ${tenant}, false)`;
      await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true, pos: true, rental: true, hr: true })} WHERE id = ${tenant}`;
      await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${tenant}, 'fifo', 'block')`;
      await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenant}, '1', '18')`;
    }
    other = { tenantId: pilot.companies.beta.tenantId, product: await newProduct(pilot.companies.beta.tenantId, 'B-1') };
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    for (let i = 0; i < SIZE.products; i++) products.push(await newProduct(tenantId, `P-${i}`));
    const party = async (name: string, kind: string) =>
      String(
        (
          await sql`INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor)
            VALUES (${tenantId}, ${name}, ${kind}, ${kind === 'customer' ? '1' : '0'}, ${kind === 'vendor' ? '1' : '0'}) RETURNING id`
        )[0]!.id,
      );
    for (let i = 0; i < SIZE.customers; i++) customers.push(await party(`Customer ${i}`, 'customer'));
    for (let i = 0; i < SIZE.suppliers; i++) suppliers.push(await party(`Supplier ${i}`, 'vendor'));
    who.email = pilot.companies.alpha.owner.email;
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
    if (pilot) await cleanupPilotSeed(adminUrl, pilot);
  }, 120_000);

  /** Runs `body` in one transaction of the company and rolls it back. */
  async function inRun(body: () => Promise<void>): Promise<void> {
    const { db, withTenantContext } = await import('@bookone/db');
    await withTenantContext(tenantId, () =>
      db().transaction(async () => {
        await body();
        throw ROLLBACK;
      }),
    ).catch((error) => {
      if (error !== ROLLBACK) throw error;
    });
  }
  const read = async (query: string, args: string[] = [tenantId]): Promise<Record<string, unknown>[]> => {
    const { pgClient } = await import('@bookone/db');
    return (await pgClient().unsafe(query, args)) as unknown as Record<string, unknown>[];
  };

  /** One company as the test drives it: the model beside the real actions. */
  function company() {
    const oracle = new Oracle(SIZE);
    const invoices: string[] = [];
    const bills: string[] = [];
    const document = async (body: Record<string, unknown>, key: string) =>
      (await actions('commercial-docs')).createCommercialDocument!({ idempotencyKey: key, ...body } as never);

    /** What was drawn, made concrete with what is open now. Null: there is nothing to pay. */
    const concrete = (s: Step): Command | null => {
      if (s.kind === 'sell') {
        return { kind: 'sell', customer: s.customer, product: s.product, qty: s.qty, price: s.price, discount: Math.floor((s.qty * s.price * s.off) / 100), cash: s.cash };
      }
      if (s.kind !== 'receive' && s.kind !== 'pay') return s;
      const docs = s.kind === 'receive' ? oracle.invoices : oracle.bills;
      if (!docs.length) return null;
      const n = s.pick % docs.length;
      const amount = Math.max(1, Math.ceil((docs[n]!.open * s.share) / 100));
      return s.kind === 'receive' ? { kind: 'receive', invoice: n, amount, payer: s.payer } : { kind: 'pay', bill: n, amount };
    };

    const perform = async (c: Command, key: string, date = DAY): Promise<{ ok: boolean; error?: string; transactionId?: string }> => {
      const result = (r: any) => ({ ok: Boolean(r.ok ?? r.success), error: r.error as string | undefined, transactionId: r.transactionId as string | undefined });
      switch (c.kind) {
        case 'buy': {
          const r = await document(
            {
              documentType: c.cash ? 'cash_purchase' : 'purchase', partyName: `Supplier ${c.supplier}`, issueDate: date, supplierInvoiceNumber: key.slice(0, 30), invoiceKind: c.vat ? 'tax_invoice' : 'commercial',
              ...(c.cash ? { paymentAccountCode: '1000' } : {}), lines: [{ productId: products[c.product], description: 'Goods', quantity: c.qty, unitPrice: rupees(c.price) }],
            },
            key,
          );
          if (r.ok && !c.cash && !bills.includes(r.id)) bills.push(r.id);
          return result(r);
        }
        case 'sell': {
          const r = await document(
            {
              documentType: c.cash ? 'pos_sale' : 'sales_invoice', partyName: `Customer ${c.customer}`, issueDate: date, invoiceKind: 'tax_invoice', ...(c.cash ? { paymentAccountCode: '1000' } : {}),
              lines: [{ productId: products[c.product], description: 'Goods', quantity: c.qty, unitPrice: rupees(c.price), discountAmount: rupees(c.discount) }],
            },
            key,
          );
          if (r.ok && !c.cash && !invoices.includes(r.id)) invoices.push(r.id);
          return result(r);
        }
        case 'receive': {
          const third = c.payer !== null && c.payer !== oracle.invoices[c.invoice]!.party;
          return result(
            await (await actions('documents')).receiveCustomerPayments!({
              paymentDate: date, paymentAccountCode: '1100', idempotencyKey: key, allocations: [{ documentId: invoices[c.invoice], amount: rupees(c.amount) }],
              ...(third ? { paidBy: { partyId: customers[c.payer!], reason: 'parent_company', reference: 'REF 1' } } : {}),
            } as never),
          );
        }
        case 'pay':
          return result(
            await (await actions('documents')).payVendorBills!({
              paymentDate: date, paymentAccountCode: '1100', operationKey: key, allocations: [{ documentId: bills[c.bill], amount: rupees(c.amount) }],
            } as never),
          );
        case 'writeOff': {
          const data = new FormData();
          const values = { idempotencyKey: key, docType: 'adjustment', docDate: date, reason: 'Damaged', lineCount: '1', line_0_productId: products[c.product]!, line_0_quantity: String(-c.qty) };
          for (const [k, v] of Object.entries(values)) data.set(k, v);
          try {
            await (await actions('inventory')).createStockDocFromForm!(data as never);
            return { ok: true };
          } catch (error: any) {
            return String(error?.digest).startsWith('NEXT_REDIRECT') ? { ok: true } : { ok: false, error: error.message };
          }
        }
        default:
          return result(
            await (await actions('record-entry')).recordEntry!({
              operationKey: key, currency: 'LKR', party: 'Various', description: c.kind, date, paymentMethod: 'Bank', paymentAccount: { kind: 'code', value: '1100' }, amount: rupees(c.amount),
              ...(c.kind === 'spend'
                ? { direction: 'money_out', categoryOverride: '6100' }
                : { direction: 'move_money', fromAccount: { kind: 'code', value: '1000' }, toAccount: { kind: 'code', value: '1100' } }),
            } as never),
          );
      }
    };

    /** Does each step in BookOne and in the model; both must accept it or both refuse it. */
    const run = async (list: readonly Step[]) => {
      const log: { command: Command; key: string; ok: boolean; transactionId?: string }[] = [];
      for (const s of list) {
        const command = concrete(s);
        if (!command) continue;
        const key = randomUUID();
        const real = await perform(command, key);
        // All of a run is one transaction, so all lots would have the same time and no first or last.
        await read('UPDATE inventory_cost_layers SET created_at = clock_timestamp() WHERE tenant_id = $1 AND created_at = now()');
        const model = oracle.apply(command);
        if (real.ok !== model) {
          throw new Error(`${JSON.stringify(command)}: the model says ${model ? 'yes' : 'no'}, BookOne says ${real.ok ? 'yes' : `no (${real.error})`}`);
        }
        log.push({ command, key, ok: real.ok, transactionId: real.transactionId });
      }
      return log;
    };
    return { oracle, invoices, bills, perform, run };
  }

  async function books(): Promise<Books> {
    const live = 'journal_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id WHERE l.tenant_id = $1 AND je.voided_at IS NULL';
    const value = "(SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) * 100)::bigint::text AS cents";
    const ledger = await read(`SELECT a.code, ${value} FROM ${live} GROUP BY 1`);
    const perParty = await read(`SELECT a.code, l.party_id, ${value} FROM ${live} AND a.code IN ('1300', '2100') GROUP BY 1, 2`);
    const layers = await read(
      `SELECT product_id, SUM(qty_remaining)::text AS qty, SUM(round(qty_remaining * unit_cost * 100))::bigint::text AS cents
         FROM inventory_cost_layers WHERE tenant_id = $1 AND voided_at IS NULL GROUP BY 1`,
    );
    const of = (code: string, ids: string[], sign: number) => ids.map((id) => sign * Number(perParty.find((r) => r.code === code && r.party_id === id)?.cents ?? 0) + 0);
    return {
      ledger: Object.fromEntries(ledger.map((r) => [String(r.code), Number(r.cents)] as const).filter(([, v]) => v !== 0).sort()),
      receivable: of('1300', customers, 1),
      payable: of('2100', suppliers, -1),
      stock: products.map((id) => {
        const row = layers.find((r) => r.product_id === id);
        return { qty: Number(row?.qty ?? 0), value: Number(row?.cents ?? 0) };
      }),
    };
  }

  /** Without CG-L13: the app's login may not read the hash chain. The golden replay runs it. */
  async function findings(): Promise<string[]> {
    const { REGISTRY } = await import('../../coreguard/src');
    const out: string[] = [];
    for (const check of REGISTRY.filter((c) => c.scope === 'tenant' && c.id !== 'CG-L13' && /^CG-[ALIT]/.test(c.id))) for (const row of await read(check.sql)) out.push(`${check.id} ${check.toFinding(row).message}`);
    return out;
  }
  /** The other company as it is inside this transaction. */
  async function otherCompany(): Promise<string> {
    await read("SELECT set_config('app.current_tenant_id', $1, false)", [other.tenantId]);
    const out: unknown[] = [];
    for (const t of ['transactions', 'journal_lines', 'business_documents', 'inventory_movements', 'inventory_cost_layers', 'settlement_allocations', 'inventory_stock_levels']) {
      out.push(...(await read(`SELECT '${t}' AS t, count(*)::text AS n FROM ${t} WHERE tenant_id = $1`, [other.tenantId])));
    }
    await read("SELECT set_config('app.current_tenant_id', $1, false)", [tenantId]);
    return JSON.stringify(out);
  }

  const property = (name: string, body: () => Promise<void>) => it(name, body, Math.max(900_000, numRuns * 6_000));

  property('P01, P02, P10, P11, P12: after any commands the books are the model, every check is silent and the other company is untouched', async () => {
    await fc.assert(
      fc.asyncProperty(steps(8), (list) =>
        inRun(async () => {
          const before = await otherCompany();
          const c = company();
          await c.run(list);
          expect(await books()).toEqual(c.oracle.books());
          expect(await findings()).toEqual([]);
          expect(await otherCompany()).toBe(before);
          // P11: in less out is what is on hand, per product, and no lot gave more than it had.
          const moved = await read(
            `SELECT (SELECT SUM(l.qty_remaining) FROM inventory_cost_layers l WHERE l.product_id = p.id)::text AS lots,
                    (SELECT SUM(s.qty_on_hand) FROM inventory_stock_levels s WHERE s.product_id = p.id)::text AS on_hand,
                    (SELECT SUM(l.qty_received) FROM inventory_cost_layers l WHERE l.product_id = p.id)::text AS received,
                    (SELECT SUM(u.qty) FROM inventory_cost_layer_consumptions u JOIN inventory_cost_layers l ON l.id = u.layer_id WHERE l.product_id = p.id)::text AS used,
                    (SELECT count(*) FROM inventory_cost_layers l WHERE l.product_id = p.id AND (l.qty_remaining < 0 OR l.qty_remaining > l.qty_received))::text AS bad
               FROM inventory_products p WHERE p.tenant_id = $1`,
          );
          for (const m of moved) {
            expect(Number(m.bad)).toBe(0);
            expect(Number(m.lots)).toBe(Number(m.on_hand));
            expect(Number(m.received) - Number(m.used)).toBe(Number(m.on_hand));
          }
        }),
      ),
      config,
    );
  });

  property('P03: an entry and its reversal leave every balance where it was', async () => {
    await fc.assert(
      fc.asyncProperty(steps(3), fc.oneof(spend, transfer), (list, last) =>
        inRun(async () => {
          const c = company();
          await c.run(list);
          const before = await books();
          const [entry] = await c.run([last]);
          const r = await (await actions('record-entry')).reverseTransactionById!(entry!.transactionId as never, randomUUID() as never);
          expect(r).toMatchObject({ success: true });
          expect(await books()).toEqual(before);
        }),
      ),
      config,
    );
  });

  property('P04: the order of postings of one day does not change the trial balance', async () => {
    const list = fc.array(fc.oneof(buy, spend, transfer), { minLength: 2, maxLength: 5 });
    await fc.assert(
      fc.asyncProperty(list.chain((l) => fc.tuple(fc.constant(l), fc.shuffledSubarray(l, { minLength: l.length }))), async ([a, b]) => {
        const seen: Books[] = [];
        for (const order of [a, b]) {
          await inRun(async () => {
            await company().run(order);
            seen.push(await books());
          });
        }
        expect(seen[1]).toEqual(seen[0]);
      }),
      config,
    );
  });

  property('P05: prices times k give balances times k, within the rounding of VAT', async () => {
    const trade = fc.tuple(buy, fc.array(fc.oneof(buy, sell), { minLength: 1, maxLength: 4 })).map(([first, rest]) => [first, ...rest]);
    await fc.assert(
      fc.asyncProperty(trade, fc.integer({ min: 2, max: 9 }), async (list, k) => {
        const seen: Books[] = [];
        for (const factor of [1, k]) {
          await inRun(async () => {
            // No discount: the rounded discount itself would not scale.
            await company().run(list.map((s) => (s.kind === 'sell' ? { ...s, price: s.price * factor, off: 0 } : { ...s, price: s.price * factor })));
            seen.push(await books());
          });
        }
        const [one, many] = seen as [Books, Books];
        for (const code of new Set([...Object.keys(one.ledger), ...Object.keys(many.ledger)])) {
          const rounding = ['1000', '1300', '2100', '2200', '2300'].includes(code) ? (list.length * (k + 1)) / 2 : 0;
          expect(Math.abs((many.ledger[code] ?? 0) - k * (one.ledger[code] ?? 0)), code).toBeLessThanOrEqual(rounding);
        }
      }),
      config,
    );
  });

  property('P06: any quantity, price, discount and VAT rate gives an exactly balanced entry and a document that adds up', async () => {
    const qty = fc.oneof(fc.integer({ min: 1, max: 400 }).map((n) => n / 200), fc.integer({ min: 1, max: 99_999 }).map((n) => n / 1000));
    const unit = fc.oneof(fc.integer({ min: 1, max: 999 }).map(rupees), fc.integer({ min: 1, max: 99_999_999 }).map(rupees));
    const line = fc.record({ qty, unit, off: fc.integer({ min: 0, max: 99 }) });
    await fc.assert(
      fc.asyncProperty(fc.array(line, { minLength: 1, maxLength: 4 }), fc.constantFrom('0', '8', '12.5', '15', '18', '18.75'), fc.boolean(), (lines, rate, sale) =>
        inRun(async () => {
          await read('UPDATE sales_settings SET vat_rate_percent = $2 WHERE tenant_id = $1', [tenantId, rate]);
          const r = await (await actions('commercial-docs')).createCommercialDocument!({
            idempotencyKey: randomUUID(), documentType: sale ? 'sales_invoice' : 'purchase', partyName: sale ? 'Customer 0' : 'Supplier 0', issueDate: DAY, invoiceKind: 'tax_invoice', supplierInvoiceNumber: 'S-1',
            lines: lines.map((l) => ({ description: 'Service', quantity: l.qty, unitPrice: l.unit, discountAmount: Math.floor(l.qty * l.unit * l.off) / 100, accountCode: sale ? '4000' : '6100' })),
          } as never);
          if (!r.ok) {
            // Nothing to post is the only reason to refuse it.
            expect(lines.every((l) => l.qty * l.unit < 0.02), r.error).toBe(true);
            return;
          }
          const [d] = await read(
            `SELECT (d.subtotal * 100)::bigint::text AS net, (d.tax_total * 100)::bigint::text AS vat, (d.total * 100)::bigint::text AS total, (d.balance_due * 100)::bigint::text AS due,
                    (SELECT SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
                      WHERE e.transaction_id = d.transaction_id)::text AS difference,
                    (SELECT (SUM(l.amount) * 100)::bigint FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id
                      WHERE e.transaction_id = d.transaction_id AND a.code IN ('1300', '2100'))::text AS control
               FROM business_documents d WHERE d.tenant_id = $1 AND d.id = $2`,
            [tenantId, r.id],
          );
          expect(Number(d!.difference)).toBe(0);
          expect(Number(d!.net) + Number(d!.vat)).toBe(Number(d!.total));
          expect([Number(d!.due), Number(d!.control)]).toEqual([Number(d!.total), Number(d!.total)]);
        }),
      ),
      config,
    );
  });

  it('P07: every posting builder gives balanced, positive lines, or an error', async () => {
    const a = await import('@bookone/accounting');
    const money = fc.integer({ min: 0, max: 100_000_000 }).map(rupees);
    const line = fc.record({
      description: fc.constant('x'), quantity: fc.integer({ min: 0, max: 99_999 }).map(rupees), unitPrice: money, unitCost: money, discountAmount: money, productType: fc.constantFrom('physical', 'service'),
    });
    const bucket = fc.record({ amount: money, isInventory: fc.boolean(), expenseAccountCode: fc.constantFrom('6100', '6800') });
    const rate = fc.constantFrom(0, 8, 12.5, 18, 18.75);
    await fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 4 }), fc.array(bucket, { maxLength: 4 }), money, money, rate, (lines, lineBuckets, total, extra, vatRatePercent) => {
        const goods = { total: lineBuckets.length ? Math.round(lineBuckets.reduce((s, b) => s + b.amount * 100, 0)) / 100 : total, expenseAccountCode: '6800', vatRatePercent, lineBuckets };
        const builders: (() => { side: string; amount: number; accountCode: string }[])[] = [
          () => a.buildSalesInvoicePosting({ lines, headerDiscount: extra, vatRatePercent }).lines,
          () => a.buildSalesReturnPosting({ lines, headerDiscount: extra, vatRatePercent }).lines,
          () => a.buildVendorBillPosting({ ...goods, landedExtra: extra }),
          () => a.buildCashPurchasePosting({ ...goods, landedExtra: extra, paymentAccountCode: '1000' }),
          () => a.buildPurchaseReturnPosting({ ...goods, inventoryCost: extra }),
          () => a.buildGrnPosting({ inventoryAmount: total }),
          () => a.buildStockAdjustmentPosting({ quantityDelta: -3, unitCost: total }),
          () => a.buildOpeningStockPosting({ quantity: 3, unitCost: total }),
        ];
        for (const [i, build] of builders.entries()) {
          let built;
          try {
            built = build();
          } catch (error) {
            expect(error).toBeInstanceOf(Error);
            continue;
          }
          expect(built.reduce((s, l) => s + (l.side === 'debit' ? 1 : -1) * Math.round(l.amount * 100), 0), `builder ${i}`).toBe(0);
          for (const l of built) {
            expect(l.amount >= 0 && Math.abs(l.amount * 100 - Math.round(l.amount * 100)) < 0.001, `builder ${i}: ${JSON.stringify(l)}`).toBe(true);
            expect(['debit', 'credit']).toContain(l.side);
          }
        }
      }),
      { ...config, numRuns: numRuns * 10 },
    );
  });

  // 18 % of 2.75 is 0.495: two returns of 0.50 are one cent more than the 0.99 of the invoice. 18 % of 2.80 is 0.504: one cent less than 1.01.
  it.each([['sales_return', 2.75], ['purchase_return', 2.75], ['sales_return', 2.8], ['purchase_return', 2.8]] as const)('P06 %s at %s: the last of several returns is never refused for a cent of VAT, and the balance ends at zero', async (returnType, unitPrice) => {
    await inRun(async () => {
      const { createCommercialDocument } = await actions('commercial-docs');
      const sale = returnType === 'sales_return';
      const body = (documentType: string, quantity: number, sourceDocumentId?: string) =>
        ({
          idempotencyKey: randomUUID(), documentType, sourceDocumentId, partyName: sale ? 'Customer 0' : 'Supplier 0', issueDate: DAY, invoiceKind: 'tax_invoice', supplierInvoiceNumber: 'S-9',
          lines: [{ description: 'Service', quantity, unitPrice, accountCode: sale ? '4000' : '6100' }],
        }) as never;
      const source = await createCommercialDocument!(body(sale ? 'sales_invoice' : 'purchase', 2));
      expect(source).toMatchObject({ ok: true });
      for (let i = 0; i < 2; i++) expect(await createCommercialDocument!(body(returnType, 1, source.id))).toMatchObject({ ok: true });
      const b = await books();
      expect([b.receivable[0], b.payable[0], b.ledger['2200'] ?? 0, b.ledger['2300'] ?? 0]).toEqual([0, 0, 0, 0]);
      expect(await findings()).toEqual([]);
    });
  }, 120_000);

  property('P08, P13: repeating any command with its own key, at any later moment, changes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(steps(5), fc.array(fc.tuple(fc.nat(9), fc.nat(9)), { minLength: 1, maxLength: 5 }), (list, again) =>
        inRun(async () => {
          const c = company();
          const log: Awaited<ReturnType<typeof c.run>> = [];
          for (const [i, s] of list.entries()) {
            const done = (await c.run([s])).filter((d) => d.ok);
            log.push(...done);
            // P08: at once. P13: any earlier command, between the others.
            const earlier = again.filter(([at]) => log.length > 0 && at % list.length === i).map(([, which]) => log[which % log.length]!);
            for (const d of [...done, ...earlier]) await c.perform(d.command, d.key);
          }
          expect(await books()).toEqual(c.oracle.books());
        }),
      ),
      config,
    );
  });

  property('P09: a command dated in a locked month is refused and changes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(steps(3), fc.oneof(buy, sell, spend, transfer, writeOff, receive, pay), (list, last) =>
        inRun(async () => {
          const c = company();
          await c.run(list);
          const before = await books();
          expect(await (await actions('period-close')).closeMonth!('2026-05' as never)).toMatchObject({ ok: true });
          const docs = last.kind === 'receive' ? c.oracle.invoices : c.oracle.bills;
          const open = docs.findIndex((d) => d.open > 0);
          if ((last.kind === 'receive' || last.kind === 'pay') && open < 0) return;
          const command = { ...last, discount: 0, invoice: open, bill: open, payer: null, ...(last.kind === 'sell' || last.kind === 'writeOff' ? { qty: 1 } : {}), ...('amount' in last ? {} : { amount: 1 }) };
          const r = await c.perform(command as unknown as Command, randomUUID(), '2026-05-15');
          expect(r.ok).toBe(false);
          expect(await books()).toEqual(before);
        }),
      ),
      config,
    );
  });

  property('P10: a product of another company is refused and nothing changes in either', async () => {
    await fc.assert(
      fc.asyncProperty(steps(2), fc.constantFrom('purchase', 'sales_invoice', 'pos_sale', 'cash_purchase'), fc.integer({ min: 1, max: 9 }), (list, documentType, quantity) =>
        inRun(async () => {
          await company().run(list);
          const before = [await books(), await otherCompany()];
          const r = await (await actions('commercial-docs')).createCommercialDocument!({
            idempotencyKey: randomUUID(), documentType, partyName: 'Customer 0', issueDate: DAY, supplierInvoiceNumber: 'S-1',
            ...(documentType === 'pos_sale' || documentType === 'cash_purchase' ? { paymentAccountCode: '1000' } : {}),
            lines: [{ productId: other.product, description: 'Theirs', quantity, unitPrice: 10 }],
          } as never);
          expect(r.ok).toBe(false);
          expect([await books(), await otherCompany()]).toEqual(before);
        }),
      ),
      config,
    );
  });

  property('P12: money of another customer without a reason is always refused', async () => {
    await fc.assert(
      fc.asyncProperty(buy, fc.nat(SIZE.customers - 1), fc.nat(SIZE.customers - 2), price, (goods, customer, shift, unit) =>
        inRun(async () => {
          const c = company();
          await c.run([goods, { kind: 'sell', customer, product: goods.product, qty: 1, price: unit, off: 0, cash: false }]);
          const before = await books();
          const r = await (await actions('documents')).receiveCustomerPayments!({
            paymentDate: DAY, paymentAccountCode: '1100', idempotencyKey: randomUUID(), allocations: [{ documentId: c.invoices[0], amount: 1 }],
            paidBy: { partyId: customers[(customer + 1 + shift) % SIZE.customers] },
          } as never);
          expect(r.ok).toBe(false);
          expect(await books()).toEqual(before);
        }),
      ),
      config,
    );
  });
});
