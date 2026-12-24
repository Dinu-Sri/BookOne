import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** General journal through the real actions (roadmap item 18, S4, guard G31). */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
const job = vi.hoisted(() => ({ denied: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async (key: string) => {
    if (job.denied.includes(key)) throw new Error('You do not have permission to do that.');
  },
  writeDeniedMessage: async () => null,
}));
vi.mock('@/lib/dimension-scope', () => ({ assertDimensionScope: async () => undefined, columnInScope: () => undefined, currentDimensionScope: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const key = () => randomUUID();

describe.skipIf(!runPg)('general journal', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const id = new Map<string, string>();

  const post = async (lines: [code: string, debit: string, credit: string][], extra: Record<string, unknown> = {}) =>
    (await actions('general-journal')).postJournalEntry!({
      operationKey: key(), date: '2026-03-31', reason: 'Electricity for March', lines: lines.map(([code, debit, credit]) => ({ accountId: id.get(code) ?? code, debit, credit })), ...extra,
    } as never);
  const reverse = async (transactionId: string, date: string, extra: Record<string, unknown> = {}) =>
    (await actions('general-journal')).reverseJournalEntry!({ operationKey: key(), transactionId, date, reason: 'The bill arrived', ...extra } as never);
  const booked = async (transactionId: string) =>
    (await sql`SELECT e.entry_date, a.code, l.side, l.amount FROM journal_entries e JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id
                WHERE e.transaction_id = ${transactionId} ORDER BY a.code DESC`).map((l) => `${l.entry_date} ${l.side} ${l.code} ${l.amount}`);
  const count = async () => Number((await sql`SELECT count(*) AS n FROM transactions WHERE tenant_id = ${who.tenantId} AND source_kind = 'general_journal'`)[0]!.n);
  const ACCRUAL: [string, string, string][] = [['6200', '12,000.00', ''], ['2900', '', '12000']];

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side) VALUES (${who.tenantId}, '2900', 'Accrued expenses', 'liability', 'credit')`;
    for (const a of await sql`SELECT id, code FROM accounts WHERE tenant_id = ${who.tenantId} AND voided_at IS NULL`) id.set(String(a.code), String(a.id));
  }, 60_000);
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) await (await import('../../../scripts/coreguard/seed')).cleanupPilotSeed(databaseUrl, seed);
  }, 60_000);

  it('posts an accrual on its own date, once for each form, and reverses it once on the date chosen', async () => {
    const operationKey = key();
    const first = await post(ACCRUAL, { operationKey, reference: 'Meter 118' });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(await booked(first.transactionId)).toEqual(['2026-03-31 debit 6200 12000.00', '2026-03-31 credit 2900 12000.00']);
    expect(await post(ACCRUAL, { operationKey, reference: 'Meter 118' })).toEqual(first);
    expect(await count()).toBe(1);

    expect((await reverse(first.transactionId, '2026-03-30')).error).toBe('The entry is dated 2026-03-31. Reverse it on that day or later.');
    const back = await reverse(first.transactionId, '2026-04-01');
    expect(back.ok, JSON.stringify(back)).toBe(true);
    expect(await booked(back.transactionId)).toEqual(['2026-04-01 credit 6200 12000.00', '2026-04-01 debit 2900 12000.00']);
    expect((await reverse(first.transactionId, '2026-04-01')).ok).toBe(false);
    expect((await reverse(back.transactionId, '2026-04-02')).ok).toBe(false);
    expect(await count()).toBe(2);
  });

  it('offers only accounts nobody else keeps, and refuses the others by name', async () => {
    const offered = (await (await actions('general-journal')).journalFormData!()).accounts.map((a: { code: string }) => a.code);
    for (const code of ['2900', '3000', '6200']) expect(offered).toContain(code);
    for (const [code, why] of [['1000', /holds money/], ['1100', /holds money/], ['1300', /kept by invoices/], ['2100', /kept by bills/], ['5100', /kept by stock/], ['2200', /with VAT/]] as const) {
      expect(offered, code).not.toContain(code);
      const r = await post([['6200', '5', ''], [code, '', '5']]);
      expect(r.ok, code).toBe(false);
      expect(r.error, code).toMatch(new RegExp(`^${code} .*`));
      expect(r.error, code).toMatch(why);
    }
  });

  it('refuses a future date, an unequal entry, an account of another company and a person without the permission', async () => {
    const before = await count();
    expect((await post(ACCRUAL, { date: '2099-01-01' })).error).toBe('The date cannot be in the future.');
    expect((await post([['6200', '10', ''], ['2900', '', '9.99']])).error).toBe('Debits 10.00 and credits 9.99 are not equal.');
    expect((await post(ACCRUAL, { reason: ' ' })).error).toBe('Say what the entry is for.');
    const other = (await sql.unsafe(`SELECT '${key()}' AS id`))[0]!.id as string;
    expect((await post([['6200', '10', ''], [other, '', '10']])).error).toMatch(/was not found/);
    job.denied = ['accounting.journal.write'];
    expect((await post(ACCRUAL)).error).toBe('You do not have permission to do that.');
    job.denied = [];
    expect(await count()).toBe(before);
  });

  it('is refused in a closed month', async () => {
    const { db, withTenantContext } = await import('@bookone/db');
    const undo = new Error('undo');
    let closed: { ok: boolean; error?: string } | undefined;
    await withTenantContext(who.tenantId, () => db().transaction(async () => {
      expect(await (await actions('period-close')).closeMonth!('2026-02' as never)).toMatchObject({ ok: true });
      closed = await post(ACCRUAL, { date: '2026-02-28' });
      throw undo;
    })).catch((e) => { if (e !== undo) throw e; });
    expect(closed?.ok, JSON.stringify(closed)).toBe(false);
  });

  it('is reversed on the Journal page only, and leaves every check silent', async () => {
    const r = await post(ACCRUAL);
    expect(await (await actions('record-entry')).reverseTransactionById!(r.transactionId as never, key() as never)).toMatchObject({ success: false, error: 'This is a journal entry. Reverse it in Accounting → Journal.' });
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    expect(runs.flatMap((run) => run.results.flatMap((x) => (x.outcome === 'error' ? [`${x.checkId}: error`] : x.findings.map((f) => `${x.checkId}: ${f.message}`))))).toEqual([]);
  });
});
