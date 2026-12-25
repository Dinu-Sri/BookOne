import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Loyalty points against Postgres (docs/LOYALTY_POINTS_DESIGN.md, roadmap item 7): a POS sale with a named customer earns
 * points in the same database transaction; points pay part of a later sale; a return gives the points back first and takes back
 * what the returned part earned; walk-in sales earn nothing; the monthly expiry runs once; adjustments need a reason and never
 * take more than the customer has; an entry that moved points cannot be undone alone. CoreGuard stays clean.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined, requireWriteOrRedirect: async () => undefined }));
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
const key = () => randomUUID();
const today = sriLankaToday();
const NIMAL = 'ZZ-TEST Nimal';
const KUMARI = 'ZZ-TEST Kumari';

describe.skipIf(!runPg)('loyalty points', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const shop = randomUUID();
  const party: Record<string, string> = {};
  let paidWithPoints = '';

  const sale = async (partyName: string, amount: number, extra: Record<string, unknown> = {}) => {
    const r = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'pos_sale',
      partyName,
      issueDate: today,
      locationId: shop,
      paymentAccountCode: '1000',
      invoiceKind: 'tax_invoice',
      posMode: 'sale',
      idempotencyKey: key(),
      lines: [{ description: 'ZZ-TEST groceries', quantity: 1, unitPrice: amount, accountCode: '4000' }],
      ...extra,
    } as never);
    return r as { ok: boolean; id?: string; error?: string };
  };
  const balance = async (name: string) => (await (await actions('loyalty')).getCustomerPoints!(party[name]! as never)).points as number;
  const entryOf = async (documentId: string) =>
    (
      await sql`SELECT a.code, l.side, l.amount::text FROM business_documents d JOIN journal_entries je ON je.transaction_id = d.transaction_id
        JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id WHERE d.id = ${documentId} ORDER BY a.code, l.side`
    ).map((r) => `${r.code} ${r.side} ${r.amount}`);
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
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
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${who.tenantId}, '1', '18')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'ZZ-TEST Shop', 'shop')`;
    for (const name of [NIMAL, KUMARI]) {
      const [row] = await sql`INSERT INTO parties (tenant_id, name, kind, is_customer) VALUES (${who.tenantId}, ${name}, 'customer', '1') RETURNING id`;
      party[name] = String(row!.id);
    }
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

  it('points are off until the owner turns them on; settings create 2430 and 4070', async () => {
    const off = await sale(NIMAL, 4000);
    expect(off.ok, JSON.stringify(off)).toBe(true);
    expect(await balance(NIMAL)).toBe(0);
    const l = await actions('loyalty');
    const wrong = await l.saveLoyaltySettings!({
      enabled: true, earnUnit: 100, pointsPerUnit: 1, pointValue: 1, earnBase: 'total_incl_vat', earnOnExempt: true, earnOnPointsPaid: false,
      allocation: 'face_value', breakageRateBp: 500, expiryMonths: 12, minRedeemPoints: 0, vatOnPoints: 'full_price', liabilityAccountCode: '2430', deferralAccountCode: '4070',
    } as never);
    expect(wrong).toEqual({ ok: false, error: 'A breakage estimate is used only with the relative price method. Set it to 0 or choose that method.' });
    const saved = await l.saveLoyaltySettings!({
      enabled: true, earnUnit: 100, pointsPerUnit: 1, pointValue: 1, earnBase: 'total_incl_vat', earnOnExempt: true, earnOnPointsPaid: false,
      allocation: 'face_value', breakageRateBp: 0, expiryMonths: 12, minRedeemPoints: 0, vatOnPoints: 'full_price', liabilityAccountCode: '2430', deferralAccountCode: '4070',
    } as never);
    expect(saved).toEqual({ ok: true });
    const accounts = await sql`SELECT code, type, normal_side FROM accounts WHERE tenant_id = ${who.tenantId} AND code IN ('2430', '4070') ORDER BY code`;
    expect(accounts.map((a) => `${a.code} ${a.type} ${a.normal_side}`)).toEqual(['2430 liability credit', '4070 revenue debit']);
  });

  it('a sale with a named customer earns floor(total / 100) points in its own entry; walk-in earns nothing', async () => {
    const r = await sale(NIMAL, 4000); // 4,720.00 with VAT
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await balance(NIMAL)).toBe(47);
    const [earn] = await sql`SELECT e.points, e.value::text, e.expires_on, e.base_amount::text, t.id IS NOT NULL AS posted FROM loyalty_entries e
      LEFT JOIN transactions t ON t.id = e.transaction_id WHERE e.document_id = ${r.id!} AND e.kind = 'earn'`;
    expect(earn).toMatchObject({ points: 47, value: '47.00', base_amount: '4720.00', posted: true });
    const lines = await sql`SELECT a.code, l.side, l.amount::text FROM loyalty_entries e JOIN journal_entries je ON je.transaction_id = e.transaction_id
      JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id WHERE e.document_id = ${r.id!} ORDER BY l.side`;
    expect(lines.map((x) => `${x.code} ${x.side} ${x.amount}`)).toEqual(['2430 credit 47.00', '4070 debit 47.00']);
    const walkIn = await sale('Walk-in', 4000);
    expect(walkIn.ok).toBe(true);
    expect((await sql`SELECT count(*)::int AS n FROM loyalty_entries WHERE document_id = ${walkIn.id!}`)[0]!.n).toBe(0);
  });

  it('points pay part of a sale: Dr 2430 beside the cash, VAT on the full price', async () => {
    const tooMany = await sale(NIMAL, 1000, { loyaltyPoints: 100 });
    expect(tooMany).toMatchObject({ ok: false, error: 'This customer has 47 points (LKR 47.00). Points can pay up to LKR 47.00. Nothing is posted.' });
    const walkIn = await sale('Walk-in', 1000, { loyaltyPoints: 5 });
    expect(walkIn.error).toBe('Pick the customer to pay with points. Walk-in sales have no points. Nothing is posted.');
    const r = await sale(NIMAL, 1000, { loyaltyPoints: 20 }); // 1,180.00: 20 points + 1,160.00 cash
    expect(r.ok, JSON.stringify(r)).toBe(true);
    paidWithPoints = r.id!;
    expect(await entryOf(r.id!)).toEqual(['1000 debit 1160.00', '2200 credit 180.00', '2430 debit 20.00', '4000 credit 1000.00']);
    // Earns on the cash part only: floor(1,160 / 100) = 11. 47 - 20 + 11 = 38.
    expect(await balance(NIMAL)).toBe(38);
    const [redeem] = await sql`SELECT points, value::text FROM loyalty_entries WHERE document_id = ${r.id!} AND kind = 'redeem'`;
    expect(redeem).toMatchObject({ points: -20, value: '-20.00' });
  });

  it('a return gives the points back first and takes back what the sale earned', async () => {
    const loyalty = await actions('loyalty');
    // The POS refund sheet shows this before the return posts, so the cashier pays out only the money part.
    expect(await loyalty.previewReturnPoints!(paidWithPoints as never, 1180 as never)).toEqual({ points: 20, amount: 20 });
    const r = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'sales_return',
      partyName: NIMAL,
      issueDate: today,
      locationId: shop,
      sourceDocumentId: paidWithPoints,
      paymentAccountCode: '1000',
      posMode: 'return',
      idempotencyKey: key(),
      lines: [{ description: 'ZZ-TEST groceries', quantity: 1, unitPrice: 1000, accountCode: '4000' }],
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await entryOf(r.id)).toEqual(['1000 credit 1160.00', '2200 debit 180.00', '2430 credit 20.00', '4000 debit 1000.00']);
    const rows = await sql`SELECT kind, points, value::text FROM loyalty_entries WHERE document_id = ${r.id} ORDER BY kind`;
    expect(rows.map((x) => `${x.kind} ${x.points} ${x.value}`)).toEqual(['return_clawback -11 -11.00', 'return_restore 20 20.00']);
    expect(await balance(NIMAL)).toBe(47);
    // Receipt lines: the sale and the return.
    expect(await loyalty.getDocumentPoints!(paidWithPoints as never)).toMatchObject({ earned: 11, spent: 20, spentValue: 20, restored: 0, takenBack: 0 });
    expect(await loyalty.getDocumentPoints!(r.id as never)).toMatchObject({ earned: 0, spent: 0, restored: 20, takenBack: 11, paidValue: 20 });
    // Nothing is left to give back on a second return of the same bill.
    expect(await loyalty.previewReturnPoints!(paidWithPoints as never, 100 as never)).toBeNull();
  });

  it('an entry that moved points is not undone on its own', async () => {
    const [doc] = await sql`SELECT transaction_id FROM business_documents WHERE id = ${paidWithPoints}`;
    const r = await (await actions('record-entry')).reverseTransactionById!(String(doc!.transaction_id) as never, key() as never);
    expect(r).toEqual({
      success: false,
      error: 'This entry moved loyalty points. It stays as it is; return the goods to take the points back, or adjust the points in Sales → Loyalty points.',
    });
  });

  it('expiry releases points due on or before the date, once', async () => {
    const old = await sale(KUMARI, 500, { issueDate: '2025-06-01' }); // 590.00 → 5 points, due 2026-06-01
    expect(old.ok, JSON.stringify(old)).toBe(true);
    const l = await actions('loyalty');
    expect(await l.getExpiryPreview!(today as never)).toEqual([{ partyId: party[KUMARI], name: KUMARI, points: 5, value: 5, lots: 1 }]);
    const run = await l.runLoyaltyExpiry!({ asOf: today, operationKey: key() } as never);
    expect(run).toEqual({ ok: true, customers: 1, points: 5, value: 5 });
    expect(await l.runLoyaltyExpiry!({ asOf: today, operationKey: key() } as never)).toEqual({ ok: true, customers: 0, points: 0, value: 0 });
    expect(await balance(KUMARI)).toBe(0);
    expect(await balance(NIMAL)).toBe(47);
    expect((await l.runLoyaltyExpiry!({ asOf: '2999-01-01', operationKey: key() } as never)).error).toBe('Points expire up to today. Pick today or an earlier date.');
  });

  it('adjustments need a reason and never take more than the customer has', async () => {
    const l = await actions('loyalty');
    expect((await l.adjustLoyaltyPoints!({ partyId: party[KUMARI], points: 10, reason: '', date: today, operationKey: key() } as never)).ok).toBe(false);
    expect(await l.adjustLoyaltyPoints!({ partyId: party[KUMARI], points: 10, reason: 'Missed at the till', date: today, operationKey: key() } as never)).toEqual({ ok: true, points: 10 });
    expect(await l.adjustLoyaltyPoints!({ partyId: party[KUMARI], points: -20, reason: 'Wrong customer', date: today, operationKey: key() } as never)).toEqual({
      ok: false,
      error: 'This customer has 10 points. Take away up to 10 points.',
    });
    expect(await l.adjustLoyaltyPoints!({ partyId: party[KUMARI], points: -10, reason: 'Wrong customer', date: today, operationKey: key() } as never)).toEqual({ ok: true, points: -10 });
    expect(await balance(KUMARI)).toBe(0);
  });

  it('the accounts are fixed once points exist; the register equals 2430 and CoreGuard is clean', async () => {
    const l = await actions('loyalty');
    const moved = await l.saveLoyaltySettings!({
      enabled: true, earnUnit: 100, pointsPerUnit: 1, pointValue: 1, earnBase: 'total_incl_vat', earnOnExempt: true, earnOnPointsPaid: false,
      allocation: 'face_value', breakageRateBp: 0, expiryMonths: 12, minRedeemPoints: 0, vatOnPoints: 'full_price', liabilityAccountCode: '2400', deferralAccountCode: '4070',
    } as never);
    expect(moved).toEqual({ ok: false, error: 'The points accounts are fixed once points have been earned, so the register keeps matching them.' });
    const overview = await l.getLoyaltyOverview!();
    const last = overview.liability.months.at(-1);
    expect(last.closing).toBe(47);
    expect(last.books).toBe(47);
    expect(overview.customers.map((c: { name: string; points: number }) => `${c.name} ${c.points}`)).toEqual([`${KUMARI} 0`, `${NIMAL} 47`]);
    expect(await findings()).toEqual([]);
  });
});
