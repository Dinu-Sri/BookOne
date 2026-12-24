import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenantContext } from '@bookone/db';
import {
  GuardError, IdempotencyConflictError, OperationKeyRequiredError, PeriodLockedError, UnbalancedError, ValidationError,
  childKey, postOperation, reverseOperation, runOperation, type PostOperationInput,
} from '../src/index';

/** The flows C2, C3 and C4 against the posting service, on the real schema with the real guards. Run by pnpm coreguard:pilot. */
const runPg = process.env.COREGUARD_PILOT === '1';

describe.skipIf(!runPg)('postOperation and reverseOperation', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  let userId: string;
  const account: Record<string, string> = {};

  const key = () => `op-${randomUUID()}`;
  const input = (over: Partial<PostOperationInput> = {}): PostOperationInput => ({
    tenantId, userId, operationKey: key(), kind: 'simple_entry', date: '2026-05-02',
    transaction: {
      accountingType: 'income', direction: 'in', party: 'Walk-in', description: 'Test sale', paymentMethod: 'bank', paymentAccountId: account.bank!,
    },
    memo: 'Test sale',
    lines: [
      { accountId: account.bank!, side: 'debit', amount: '708.00' },
      { accountId: account.income!, side: 'credit', amount: '600' },
      { accountId: account.income!, side: 'credit', amount: '108.0' },
    ],
    audit: { tableName: 'transactions' },
    ...over,
  });
  const run = <T>(fn: () => Promise<T>) => withTenantContext(tenantId, fn);
  const post = (over: Partial<PostOperationInput> = {}) => run(() => postOperation(input(over)));
  const counts = async () => {
    const [row] = await sql`SELECT
      (SELECT count(*)::int FROM transactions WHERE tenant_id = ${tenantId}) AS tx,
      (SELECT count(*)::int FROM journal_lines WHERE tenant_id = ${tenantId}) AS lines,
      (SELECT count(*)::int FROM audit_log WHERE tenant_id = ${tenantId}) AS audit,
      (SELECT count(*)::int FROM ledger_operations WHERE tenant_id = ${tenantId}) AS ops`;
    return { ...row };
  };

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    tenantId = seed.companies.alpha.tenantId;
    userId = seed.companies.alpha.owner.id;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    const rows = await sql`SELECT id, code FROM accounts WHERE tenant_id = ${tenantId} AND code IN ('1100', '4000')`;
    account.bank = rows.find((r) => r.code === '1100')!.id;
    account.income = rows.find((r) => r.code === '4000')!.id;
  });

  afterAll(async () => {
    if (tenantId) await (await import('../../coreguard/test/clear-month-locks')).clearMonthLocks(sql, tenantId);
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  });

  it('puts the party on customer, supplier and advance accounts only', async () => {
    const rows = await sql`SELECT id, code FROM accounts WHERE tenant_id = ${tenantId} AND code IN ('1300', '2100')`;
    const id = (code: string) => String(rows.find((r) => r.code === code)!.id);
    const [party] = await sql`INSERT INTO parties (tenant_id, name, kind) VALUES (${tenantId}, 'Party line', 'customer') RETURNING id`;
    const [other] = await sql`INSERT INTO parties (tenant_id, name, kind) VALUES (${tenantId}, 'Other line', 'vendor') RETURNING id`;
    const result = await post({
      partyId: party!.id,
      lines: [
        { accountId: id('1300'), side: 'debit', amount: '10.00' },
        { accountId: id('2100'), side: 'debit', amount: '5.00', partyId: other!.id },
        { accountId: account.income!, side: 'credit', amount: '15.00' },
      ],
    });
    const lines = await sql`SELECT amount, party_id FROM journal_lines WHERE journal_entry_id = ${result.journalId} ORDER BY amount`;
    expect(lines.map((l) => l.party_id)).toEqual([other!.id, party!.id, null]);
  });

  it('gives income and expense lines their brand, location and department, and a reversal the same ones', async () => {
    const [brand] = await sql`INSERT INTO brands (tenant_id, name) VALUES (${tenantId}, 'Tag brand') RETURNING id`;
    const [retail] = await sql`INSERT INTO departments (tenant_id, name) VALUES (${tenantId}, 'Tag retail') RETURNING id`;
    const [transport] = await sql`INSERT INTO departments (tenant_id, name) VALUES (${tenantId}, 'Tag transport') RETURNING id`;
    const [place] = await sql`INSERT INTO locations (tenant_id, name, brand_id, default_department_id) VALUES (${tenantId}, 'Tag shop', ${brand!.id}, ${retail!.id}) RETURNING id`;
    const tagged = async (departmentId?: string) => {
      const done = await post({ transaction: { ...input().transaction, locationId: place!.id, departmentId } });
      const lines = await sql`SELECT a.type, l.brand_id, l.location_id, l.department_id FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_entry_id = ${done.journalId}`;
      return { done, money: lines.filter((l) => l.type === 'asset'), sales: lines.filter((l) => l.type !== 'asset') };
    };
    const off = await tagged(transport!.id);
    expect(off.sales.map((l) => [l.brand_id, l.location_id, l.department_id])).toEqual(Array(2).fill([brand!.id, place!.id, null]));
    await sql`INSERT INTO department_settings (tenant_id, mode) VALUES (${tenantId}, 'optional')`;
    expect((await tagged()).sales.map((l) => l.department_id)).toEqual([retail!.id, retail!.id]);
    const on = await tagged(transport!.id);
    expect(on.sales.map((l) => l.department_id)).toEqual([transport!.id, transport!.id]);
    expect(on.money.map((l) => [l.brand_id, l.location_id, l.department_id])).toEqual([[null, null, null]]);
    await sql`UPDATE departments SET status = 'archived' WHERE id = ${transport!.id}`;
    await expect(post({ transaction: { ...input().transaction, departmentId: transport!.id } })).rejects.toThrow(/archived/);
    const back = await run(() => reverseOperation({ tenantId, userId, operationKey: key(), transactionId: on.done.transactionId, date: '2026-05-03', reason: 'Test' }));
    const mirrored = await sql`SELECT department_id FROM journal_lines WHERE journal_entry_id = ${back.journalId} AND department_id IS NOT NULL`;
    expect(mirrored.map((l) => l.department_id)).toEqual([transport!.id, transport!.id]);
    await sql`UPDATE department_settings SET mode = 'required' WHERE tenant_id = ${tenantId}`;
    await expect(post({ departmentRule: 'ask' })).rejects.toThrow(/Choose a department/);
    await expect(post({})).resolves.toMatchObject({ replayed: false });
    await sql`UPDATE department_settings SET mode = 'off' WHERE tenant_id = ${tenantId}`;
  });

  it('writes the transaction, the entry, every line and the audit row', async () => {
    const before = await counts();
    const result = await post({ source: { kind: 'test_doc', id: randomUUID() } });
    expect(result.replayed).toBe(false);
    const [t] = await sql`SELECT amount, source_kind FROM transactions WHERE id = ${result.transactionId}`;
    expect({ ...t }).toEqual({ amount: '708.00', source_kind: 'test_doc' });
    const lines = await sql`SELECT side, amount FROM journal_lines WHERE journal_entry_id = ${result.journalId} ORDER BY amount DESC`;
    expect(lines.map((l) => `${l.side} ${l.amount}`)).toEqual(['debit 708.00', 'credit 600.00', 'credit 108.00']);
    const after = await counts();
    expect(after).toEqual({ tx: before.tx + 1, lines: before.lines + 3, audit: before.audit + 1, ops: before.ops + 1 });
  });

  it('C2 an identical retry from two connections posts once, whatever the spelling of the amounts', async () => {
    const before = await counts();
    const request = input();
    const retry = { ...request, lines: request.lines.map((l) => ({ ...l, amount: l.amount === '600' ? '600.00' : l.amount })) };
    const results = await Promise.all([run(() => postOperation(request)), run(() => postOperation(retry))]);
    expect(results[0]!.transactionId).toBe(results[1]!.transactionId);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect((await counts()).tx).toBe(before.tx + 1);
  });

  it('C3 the same key with changed contents is refused', async () => {
    const request = input();
    await run(() => postOperation(request));
    const before = await counts();
    await expect(run(() => postOperation({ ...request, date: '2026-05-03' }))).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(run(() => postOperation({ ...request, kind: 'receipt' }))).rejects.toBeInstanceOf(IdempotencyConflictError);
    expect(await counts()).toEqual(before);
  });

  it('refuses a short key, an unbalanced entry, a zero line, a one-sided entry and an impossible date, and writes nothing', async () => {
    const before = await counts();
    const line = (side: 'debit' | 'credit', amount: string) => ({ accountId: account.bank!, side, amount });
    await expect(post({ operationKey: 'short' })).rejects.toBeInstanceOf(OperationKeyRequiredError);
    await expect(post({ lines: [line('debit', '1.00'), line('credit', '0.99')] })).rejects.toBeInstanceOf(UnbalancedError);
    await expect(post({ lines: [line('debit', '0'), line('credit', '0')] })).rejects.toBeInstanceOf(ValidationError);
    await expect(post({ lines: [line('debit', '1')] })).rejects.toBeInstanceOf(UnbalancedError);
    await expect(post({ lines: [] })).rejects.toBeInstanceOf(ValidationError);
    await expect(post({ date: '2026-02-30' })).rejects.toBeInstanceOf(ValidationError);
    expect(await counts()).toEqual(before);
  });

  it('a whole action runs once per key, and a failed action keeps nothing', async () => {
    const operationKey = key();
    const before = await counts();
    const action = (request: object, fail = false) =>
      run(() =>
        runOperation({ tenantId, operationKey, kind: 'advance', request }, async () => {
          const posted = await postOperation(input({ operationKey: childKey(operationKey, 'a') }));
          await postOperation(input({ operationKey: childKey(operationKey, 'b') }));
          if (fail) throw new Error('document refused');
          return { ok: true, id: posted.transactionId };
        }),
      );
    await expect(action({ a: 1 }, true)).rejects.toThrow('document refused');
    expect(await counts()).toEqual(before);
    const first = await action({ a: 1 });
    expect(await action({ a: 1 })).toEqual({ result: first.result, replayed: true });
    await expect(action({ a: 2 })).rejects.toBeInstanceOf(IdempotencyConflictError);
    expect((await counts()).tx).toBe(before.tx + 2);
  });

  it('C4 a document has one live posting: post, reverse, repost', async () => {
    const source = { kind: 'sales_invoice', id: randomUUID() };
    const first = await post({ source });
    await expect(post({ source })).rejects.toBeInstanceOf(GuardError);
    const reversal = { tenantId, userId, operationKey: key(), transactionId: first.transactionId, date: '2026-05-04', reason: 'wrong amount' };
    const reversed = await run(() => reverseOperation(reversal));
    expect(await run(() => reverseOperation(reversal))).toEqual({ ...reversed, replayed: true });
    await expect(run(() => reverseOperation({ ...reversal, operationKey: key() }))).rejects.toThrow(/already has a reversing entry/);
    await expect(run(() => reverseOperation({ ...reversal, operationKey: key(), transactionId: reversed.transactionId }))).rejects.toThrow(/cannot be reversed/);
    const [net] = await sql`
      SELECT count(*)::int AS open FROM (
        SELECT account_id FROM journal_lines WHERE journal_entry_id IN (${first.journalId}, ${reversed.journalId})
         GROUP BY account_id HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0) x`;
    expect(net!.open).toBe(0);
    await post({ source });
    await expect(post({ source })).rejects.toBeInstanceOf(GuardError);
  });

  it('a locked month is refused with the typed error and the original database message', async () => {
    await sql`SELECT coreguard.lock_period(${tenantId}, '2026-03', ${userId}, 'month end')`;
    const error = await post({ date: '2026-03-15' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PeriodLockedError);
    expect((error as Error).message).toContain('COREGUARD G05');
    expect((error as Error).cause).toBeTruthy();
  });

  it('one document line moves stock once', async () => {
    const [p] = await sql`INSERT INTO inventory_products (tenant_id, sku, name) VALUES (${tenantId}, 'LC-1', 'Ledger core item') RETURNING id`;
    const [l] = await sql`INSERT INTO locations (tenant_id, name, code) VALUES (${tenantId}, 'Shop', 'SHOP') RETURNING id`;
    const referenceId = randomUUID();
    const stock = [{
      productId: p!.id as string, movementType: 'adjustment', quantity: '2.5', unitCost: '10', toLocationId: l!.id as string,
      referenceType: 'test_doc', referenceId, sourceLineId: randomUUID(),
    }];
    const result = await post({ stock });
    const [m] = await sql`SELECT quantity::text, unit_cost::text, movement_date FROM inventory_movements WHERE transaction_id = ${result.transactionId}`;
    expect(Number(m!.quantity)).toBe(2.5);
    expect(m!.movement_date).toBe('2026-05-02');
    await expect(post({ stock })).rejects.toThrow(/already moved stock/);
  });
});
