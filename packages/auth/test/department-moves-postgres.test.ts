import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Moving amounts between departments through the real actions (roadmap item 14 DP3, guard G33, check CG-D05). */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
const job = vi.hoisted(() => ({ denied: false, locationIds: null as string[] | null }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async () => {
    if (job.denied) throw new Error('You do not have permission to do that.');
  },
  getMyAccess: async () => ({ locationIds: job.locationIds, brandIds: null }),
  writeDeniedMessage: async () => null,
}));
vi.mock('@/lib/dimension-scope', () => ({
  assertDimensionScope: async (d: { locationId?: string | null }) => {
    if (job.locationIds && d.locationId && !job.locationIds.includes(d.locationId)) throw new Error('You can only work in your assigned shops.');
  },
  columnInScope: () => undefined,
  currentDimensionScope: async () => ({ locationIds: job.locationIds, brandIds: null }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;

describe.skipIf(!runPg)('moving amounts between departments', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const id = new Map<string, string>();
  const dep = { sales: randomUUID(), workshop: randomUUID(), old: randomUUID() };
  const place = { kandy: randomUUID(), galle: randomUUID() };

  const post = async (lines: [code: string, debit: string, credit: string, department?: string][], date = '2026-03-31') => {
    const r = await (await actions('general-journal')).postJournalEntry!({
      operationKey: randomUUID(), date, reason: 'Rent for March', lines: lines.map(([code, debit, credit, department]) => ({ accountId: id.get(code), debit, credit, department })),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const move = async (o: Record<string, unknown> = {}) =>
    (await actions('department-moves')).moveBetweenDepartments!({
      operationKey: randomUUID(), date: '2026-03-31', accountId: id.get('6100'), from: 'none', to: [{ department: dep.workshop, amount: '400' }], reason: 'Half the shop is the workshop', ...o,
    } as never);
  const amounts = async (o: Record<string, unknown> = {}) =>
    Object.fromEntries((await (await actions('department-moves')).departmentAmounts!({ accountId: id.get('6100'), month: '2026-03', ...o } as never)).map((r: { department: string; cents: number }) => [r.department, r.cents]));
  const count = async () => Number((await sql`SELECT count(*) AS n FROM transactions WHERE tenant_id = ${who.tenantId} AND source_kind = 'department_move'`)[0]!.n);
  const profit = async () => String((await sql`SELECT COALESCE(SUM(CASE l.side WHEN 'credit' THEN l.amount ELSE -l.amount END), 0) AS p FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.tenant_id = ${who.tenantId} AND a.type IN ('revenue','income','expense')`)[0]!.p);
  const findings = async () => {
    const { REGISTRY, runChecks } = await import('../../coreguard/src');
    return (await runChecks(sql, who.tenantId, REGISTRY.filter((c) => /^CG-[ALD]/.test(c.id)), { costingMethod: 'fifo' })).flatMap((r) => [...(r.error ? [`${r.checkId}: error`] : []), ...r.findings.map((f) => `${r.checkId}: ${f.message}`)]);
  };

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
    await sql`INSERT INTO departments (id, tenant_id, name) VALUES (${dep.sales}, ${who.tenantId}, 'Sales'), (${dep.workshop}, ${who.tenantId}, 'Workshop'), (${dep.old}, ${who.tenantId}, 'Old')`;
    await sql`UPDATE departments SET status = 'archived' WHERE id = ${dep.old}`;
    await sql`INSERT INTO locations (id, tenant_id, code, name) VALUES (${place.kandy}, ${who.tenantId}, 'ZK', 'ZZ-TEST Kandy'), (${place.galle}, ${who.tenantId}, 'ZG', 'ZZ-TEST Galle')`;
  }, 60_000);
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) await (await import('../../../scripts/coreguard/seed')).cleanupPilotSeed(databaseUrl, seed);
  }, 60_000);

  it('is not offered, and refused, while the company does not track departments', async () => {
    await post([['6100', '1000', ''], ['2900', '', '1000']]);
    expect(await (await actions('department-moves')).departmentMoveForm!()).toBeNull();
    expect((await move()).error).toMatch(/Turn on departments first/);
    await sql`INSERT INTO department_settings (tenant_id, mode) VALUES (${who.tenantId}, 'optional')`;
    const form = await (await actions('department-moves')).departmentMoveForm!();
    const codes = form.accounts.map((a: { code: string }) => a.code);
    expect(codes).toContain('6100');
    for (const code of ['1000', '2100', '2900', '3000']) expect(codes, code).not.toContain(code);
  });

  it('moves an amount out of "No department" though the person has a usual one, once for each form, and leaves profit alone', async () => {
    await sql`UPDATE tenant_memberships SET default_department_id = ${dep.sales} WHERE tenant_id = ${who.tenantId} AND user_id = ${who.id}`;
    const before = await profit();
    expect(await amounts()).toEqual({ none: 100000 });
    const operationKey = randomUUID();
    const first = await move({ operationKey, to: [{ department: dep.workshop, amount: '400.50' }, { department: dep.sales, amount: '99.50' }] });
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect(await move({ operationKey, to: [{ department: dep.workshop, amount: '400.50' }, { department: dep.sales, amount: '99.50' }] })).toEqual(first);
    expect(await count()).toBe(1);
    expect(await amounts()).toEqual({ none: 50000, [dep.workshop]: 40050, [dep.sales]: 9950 });
    expect(await profit()).toBe(before);
    expect(await sql`SELECT l.memo FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id WHERE e.transaction_id = ${first.transactionId} ORDER BY l.memo`.then((r) => r.map((x) => x.memo))).toEqual(['Into Sales', 'Into Workshop', 'Out of No department']);
    expect(await findings()).toEqual([]);

    // The reversal, from the journal, puts it back.
    const back = await (await actions('general-journal')).reverseJournalEntry!({ operationKey: randomUUID(), transactionId: first.transactionId, date: '2026-03-31', reason: 'Wrong month' } as never);
    expect(back.ok, JSON.stringify(back)).toBe(true);
    expect(await amounts()).toEqual({ none: 100000, [dep.workshop]: 0, [dep.sales]: 0 });
    expect(await findings()).toEqual([]);
  });

  it('keeps income on its own side, and a location its amount', async () => {
    await post([['2900', '700', ''], ['4000', '', '700', dep.sales]]);
    const income = await move({ accountId: id.get('4000'), from: dep.sales, to: [{ department: dep.workshop, amount: '200' }] });
    expect(income.ok, JSON.stringify(income)).toBe(true);
    const seen = await amounts({ accountId: id.get('4000') });
    expect([seen[dep.sales], seen[dep.workshop]]).toEqual([50000, 20000]);
    expect((await move({ locationId: place.kandy })).ok).toBe(true);
    expect(await amounts({ locationId: place.kandy })).toEqual({ none: -40000, [dep.workshop]: 40000 });
    expect(await amounts({ locationId: place.galle })).toEqual({});
    expect(await findings()).toEqual([]);
  });

  it('refuses what is not a move, and writes nothing', async () => {
    const before = await count();
    const refused: [Record<string, unknown>, RegExp][] = [
      [{ accountId: id.get('2900') }, /is not income or an expense/],
      [{ accountId: randomUUID() }, /was not found/],
      [{ accountId: '' }, /Choose an account/],
      [{ to: [{ department: dep.old, amount: '1' }] }, /not in use/],
      [{ from: dep.old }, /not in use/],
      [{ to: [{ department: randomUUID(), amount: '1' }] }, /not in use/],
      [{ from: dep.workshop }, /another department/],
      [{ date: '2099-01-01' }, /cannot be in the future/],
      [{ reason: ' ' }, /Say why it moves/],
      [{ locationId: randomUUID() }, /Choose a location of this company/],
    ];
    for (const [o, why] of refused) expect((await move(o)).error, JSON.stringify(o)).toMatch(why);
    job.denied = true;
    expect((await move()).error).toMatch(/do not have permission/);
    job.denied = false;
    expect(await count()).toBe(before);
  });

  it('shows a person of one shop only the amounts of that shop', async () => {
    job.locationIds = [place.galle];
    await expect(amounts()).rejects.toThrow('Choose a location.');
    await expect(amounts({ locationId: place.kandy })).rejects.toThrow('You can only work in your assigned shops.');
    expect((await move()).error).toBe('Choose a location.');
    const form = await (await actions('department-moves')).departmentMoveForm!();
    expect(form.locations.map((l: { id: string }) => l.id)).toEqual([place.galle]);
    expect(form.needsLocation).toBe(true);
    job.locationIds = null;
  });
});
