import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenantContext } from '@bookone/db';
import { REGISTRY, runChecks } from '../../coreguard/src/index';
import { allocateOperation, postOperation, reverseOperation, type AllocationInput } from '../src/index';

/** GC-001 events E25a, E25b, E25d1–d3 with the amounts of the answer key (draft, B1), and undo. Run by pnpm coreguard:pilot. */
const runPg = process.env.COREGUARD_PILOT === '1';

describe.skipIf(!runPg)('allocations (BR-1, BR-2)', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  let userId: string;
  const account: Record<string, string> = {};
  const key = () => `op-${randomUUID()}`;
  const run = <T>(fn: () => Promise<T>) => withTenantContext(tenantId, fn);

  const party = async (name: string) => String((await sql`INSERT INTO parties (tenant_id, name, kind) VALUES (${tenantId}, ${name}, 'customer') RETURNING id`)[0]!.id);
  const post = (over: { kind: 'sales_invoice' | 'receipt'; partyId: string; amount: string; allocations?: AllocationInput[]; operationKey?: string }) =>
    run(() =>
      postOperation({
        tenantId, userId, operationKey: over.operationKey ?? key(), kind: over.kind, date: '2026-06-10', partyId: over.partyId, allocations: over.allocations,
        transaction: { accountingType: 'x', direction: 'in', party: 'P', description: over.kind, paymentMethod: 'bank', paymentAccountId: account['1100']! },
        memo: over.kind,
        lines: [
          { accountId: account[over.kind === 'receipt' ? '1100' : '1300']!, side: 'debit', amount: over.amount },
          { accountId: account[over.kind === 'receipt' ? '1300' : '4000']!, side: 'credit', amount: over.amount },
        ],
        audit: { tableName: 'transactions' },
      }),
    );
  const invoice = async (number: string, partyId: string, total: string) => {
    const { transactionId } = await post({ kind: 'sales_invoice', partyId, amount: total });
    const [doc] = await sql`
      INSERT INTO business_documents (tenant_id, user_id, party_id, transaction_id, document_type, document_number, status, issue_date, subtotal, total, paid_amount, balance_due, posted_at)
      VALUES (${tenantId}, ${userId}, ${partyId}, ${transactionId}, 'sales_invoice', ${number}, 'open', '2026-06-10', ${total}, ${total}, 0, ${total}, now()) RETURNING id`;
    await sql`INSERT INTO business_document_lines (tenant_id, document_id, description, quantity, unit_price, line_total) VALUES (${tenantId}, ${doc!.id}, 'x', 1, ${total}, ${total})`;
    return { transactionId, id: String(doc!.id) };
  };
  const state = async (id: string) => (await sql`SELECT paid_amount, balance_due, status FROM business_documents WHERE id = ${id}`)[0];
  const rows = async (tx: string) => (await sql`SELECT count(*)::int AS n FROM settlement_allocations WHERE payment_transaction_id = ${tx}`)[0]!.n;
  const sentinel = async () => (await runChecks(sql, tenantId, REGISTRY.filter((c) => /^CG-A/.test(c.id)), { costingMethod: 'fifo' })).flatMap((r) => [...(r.error ? [r.error] : []), ...r.findings.map((f) => f.message)]);

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    tenantId = seed.companies.alpha.tenantId;
    userId = seed.companies.alpha.owner.id;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    for (const r of await sql`SELECT id, code FROM accounts WHERE tenant_id = ${tenantId}`) account[r.code] = r.id;
  }, 60_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) await (await import('../../../scripts/coreguard/seed')).cleanupPilotSeed(databaseUrl, seed);
  }, 60_000);

  it('E25a and E25b: another party pays only as a third party with reason and reference; the debt stays with the customer', async () => {
    const customer = await party('CUS-003');
    const parent = await party('CUS-004');
    const inv = await invoice('INV-0003', customer, '70800.00');
    const row = { invoiceTransactionId: inv.transactionId, amount: '70800.00', payerPartyId: parent };
    const before = (await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${tenantId}`)[0]!.n;
    await expect(post({ kind: 'receipt', partyId: customer, amount: '70800.00', allocations: [row] })).rejects.toThrow(/G11: payer and debtor differ/);
    expect((await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${tenantId}`)[0]!.n).toBe(before);

    const thirdParty = { reason: 'parent_company' as const, reference: 'NH/PAY/2026/014', note: "Parent company settles its subsidiary's invoice" };
    const operationKey = key();
    const paid = () => post({ kind: 'receipt', partyId: customer, amount: '70800.00', allocations: [{ ...row, thirdParty }], operationKey });
    const receipt = await paid();
    expect((await paid()).replayed).toBe(true);
    const lines = await sql`SELECT a.code, l.side, l.amount, l.party_id FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_entry_id = ${receipt.journalId} ORDER BY a.code`;
    expect(lines.map((l) => [l.code, l.side, l.amount, l.party_id])).toEqual([['1100', 'debit', '70800.00', null], ['1300', 'credit', '70800.00', customer]]);
    expect(await state(inv.id)).toEqual({ paid_amount: '70800.00', balance_due: '0.00', status: 'paid' });
    expect(await rows(receipt.transactionId)).toBe(1);
    expect(await sentinel()).toEqual([]);
  });

  it('E25d1 to E25d3: one receipt in parts, the second without a journal, never more than the receipt', async () => {
    const customer = await party('CUS-001');
    const inv = await invoice('INV-0004', customer, '82600.00');
    const receipt = await post({ kind: 'receipt', partyId: customer, amount: '70800.00', allocations: [{ invoiceTransactionId: inv.transactionId, amount: '40000.00' }] });
    expect(await state(inv.id)).toEqual({ paid_amount: '40000.00', balance_due: '42600.00', status: 'partial' });
    expect(await sentinel(), 'the 30,800.00 not allocated yet is no disagreement').toEqual([]);
    const next = (amount: string) =>
      run(() => allocateOperation({ tenantId, userId, operationKey: key(), paymentTransactionId: receipt.transactionId, invoiceTransactionId: inv.transactionId, amount }));
    const entries = (await sql`SELECT count(*)::int AS n FROM journal_entries WHERE tenant_id = ${tenantId}`)[0]!.n;
    await next('30800.00');
    expect((await sql`SELECT count(*)::int AS n FROM journal_entries WHERE tenant_id = ${tenantId}`)[0]!.n).toBe(entries);
    await expect(next('1000.00')).rejects.toThrow(/0\.00 of this payment is left/);
    expect(await state(inv.id)).toEqual({ paid_amount: '70800.00', balance_due: '11800.00', status: 'partial' });
    expect(await sentinel()).toEqual([]);
  });

  it('never more than the invoice, also when two people allocate at the same time', async () => {
    const customer = await party('CUS-006');
    const inv = await invoice('INV-0006', customer, '100.00');
    const pay = (amount: string) => post({ kind: 'receipt', partyId: customer, amount, allocations: [{ invoiceTransactionId: inv.transactionId, amount }] });
    await expect(pay('100.01')).rejects.toThrow(/more than the 100\.00 still open/);
    const done = await Promise.allSettled([pay('60.00'), pay('60.00')]);
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await state(inv.id)).toEqual({ paid_amount: '60.00', balance_due: '40.00', status: 'partial' });
  });

  it('reversing a receipt undoes its allocations and opens the invoice again; an invoice with payments is not reversed', async () => {
    const customer = await party('CUS-007');
    const inv = await invoice('INV-0007', customer, '500.00');
    const receipt = await post({ kind: 'receipt', partyId: customer, amount: '500.00', allocations: [{ invoiceTransactionId: inv.transactionId, amount: '500.00' }] });
    const reverse = (transactionId: string) => run(() => reverseOperation({ tenantId, userId, operationKey: key(), transactionId, date: '2026-06-11', reason: 'Wrong customer' }));
    await expect(reverse(inv.transactionId)).rejects.toThrow(/Payments are matched to this document/);
    await reverse(receipt.transactionId);
    expect(await state(inv.id)).toEqual({ paid_amount: '0.00', balance_due: '500.00', status: 'open' });
    expect(await rows(receipt.transactionId)).toBe(2);
    expect(await sentinel()).toEqual([]);
  });
});
