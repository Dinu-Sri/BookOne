import { addDays, sriLankaToday } from '@/lib/sri-lanka-day';
import 'server-only';
import { randomUUID } from 'node:crypto';
import { accounts, and, db, eq, isNull, sql, withTenantContext } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import {
  LOYALTY_DEFAULTS,
  checkRedeem,
  clawbackPointsFor,
  consumeFifo,
  deferredValueFor,
  earnBaseFor,
  expiryDateFor,
  loyaltyPosting,
  lotValueFor,
  pointsFor,
  type Consumption,
  type LoyaltySettings,
  type PointsLot,
  type PointsTender,
  type SaleForPoints,
} from '@bookone/accounting';

/**
 * Loyalty points (docs/LOYALTY_POINTS_DESIGN.md, migration 085, guard G22): reads and the writes that run inside a POS sale or
 * return. Every write here runs in the caller's database transaction, so the points and the sale commit together.
 * CoreGuard CG-A16 proves the register equals account 2430; CG-A17 checks the arithmetic.
 */

type Row = Record<string, unknown>;
async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}
const n = (v: unknown) => (v == null ? 0 : Number(v));
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export async function loyaltySettings(tenantId: string): Promise<LoyaltySettings & { saved: boolean }> {
  const [r] = await rows(sql`SELECT * FROM loyalty_settings WHERE tenant_id = ${tenantId}::uuid`);
  if (!r) return { ...LOYALTY_DEFAULTS, saved: false };
  return {
    saved: true,
    enabled: Boolean(r.enabled),
    earnUnit: n(r.earn_unit),
    pointsPerUnit: n(r.points_per_unit),
    pointValue: n(r.point_value),
    earnBase: r.earn_base === 'net_excl_vat' ? 'net_excl_vat' : 'total_incl_vat',
    earnOnExempt: Boolean(r.earn_on_exempt),
    earnOnPointsPaid: Boolean(r.earn_on_points_paid),
    allocation: r.allocation === 'relative_ssp' ? 'relative_ssp' : 'face_value',
    breakageRateBp: n(r.breakage_rate_bp),
    expiryMonths: r.expiry_months == null ? null : n(r.expiry_months),
    minRedeemPoints: n(r.min_redeem_points),
    vatOnPoints: r.vat_on_points === 'cash_only' ? 'cash_only' : 'full_price',
    liabilityAccountCode: String(r.liability_account_code ?? '2430'),
    deferralAccountCode: String(r.deferral_account_code ?? '4070'),
  };
}

/** Walk-in sales earn nothing and cannot pay with points (design decision 10). */
export const isWalkIn = (name: string | null | undefined) => !name || /^walk[\s-]?in$/i.test(name.trim());

type Account = { id: string; code: string; name: string };

async function accountOrCreate(tenantId: string, code: string, name: string, type: string, normalSide: string): Promise<Account> {
  const [found] = await db()
    .select({ id: accounts.id, code: accounts.code, name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (found) return found;
  const [created] = await db().insert(accounts).values({ tenantId, code, name, type, normalSide }).returning({ id: accounts.id, code: accounts.code, name: accounts.name });
  return created!;
}

/** The liability (2430) and deferral (4070, a contra-revenue on the debit side) accounts, created on first use. */
export async function ensureLoyaltyAccounts(tenantId: string, s: Pick<LoyaltySettings, 'liabilityAccountCode' | 'deferralAccountCode'>) {
  const liability = await accountOrCreate(tenantId, s.liabilityAccountCode, 'Loyalty points liability', 'liability', 'credit');
  const deferral = await accountOrCreate(tenantId, s.deferralAccountCode, 'Loyalty points deferred (revenue)', 'revenue', 'debit');
  return { liability, deferral };
}

/** One writer at a time per customer's points, until the database transaction ends. */
export async function lockCustomerPoints(tenantId: string, partyId: string): Promise<void> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`loyalty:${tenantId}:${partyId}`}))`);
}

export async function customerPoints(tenantId: string, partyId: string): Promise<{ points: number; value: number }> {
  const [r] = await rows(sql`SELECT COALESCE(SUM(points), 0) AS points, COALESCE(SUM(value), 0) AS value FROM loyalty_entries
    WHERE tenant_id = ${tenantId}::uuid AND party_id = ${partyId}::uuid`);
  return { points: n(r?.points), value: round2(n(r?.value)) };
}

/** Rows that added points and still have some left, oldest first. */
export async function openLots(tenantId: string, partyId: string, onlyId?: string): Promise<PointsLot[]> {
  const found = await rows(sql`
    SELECT e.id, e.points, e.value, e.entry_date, e.expires_on,
           COALESCE(SUM(c.points), 0) AS used_points, COALESCE(SUM(c.value), 0) AS used_value
      FROM loyalty_entries e LEFT JOIN loyalty_consumptions c ON c.lot_entry_id = e.id
     WHERE e.tenant_id = ${tenantId}::uuid AND e.party_id = ${partyId}::uuid AND e.points > 0
       ${onlyId ? sql`AND e.id = ${onlyId}::uuid` : sql``}
     GROUP BY e.id
    HAVING e.points > COALESCE(SUM(c.points), 0)
     ORDER BY e.entry_date, e.expires_on NULLS LAST, e.id`);
  return found.map((r) => ({
    id: String(r.id),
    points: n(r.points),
    value: n(r.value),
    usedPoints: n(r.used_points),
    usedValue: n(r.used_value),
    entryDate: String(r.entry_date),
    expiresOn: r.expires_on == null ? null : String(r.expires_on),
  }));
}

export type EntryRow = {
  id?: string;
  tenantId: string;
  partyId: string;
  kind: 'earn' | 'redeem' | 'return_clawback' | 'return_restore' | 'expire' | 'adjust';
  points: number;
  value: number;
  documentId?: string | null;
  transactionId?: string | null;
  entryDate: string;
  expiresOn?: string | null;
  baseAmount?: number | null;
  earnUnit?: number | null;
  pointsPerUnit?: number | null;
  operationKey: string;
  reason?: string | null;
  userId: string;
};

export async function insertEntry(r: EntryRow): Promise<string> {
  const id = r.id ?? randomUUID();
  await db().execute(sql`
    INSERT INTO loyalty_entries(id, tenant_id, party_id, kind, points, value, document_id, transaction_id, entry_date, expires_on,
      base_amount, earn_unit, points_per_unit, operation_key, reason, created_by)
    VALUES (${id}::uuid, ${r.tenantId}::uuid, ${r.partyId}::uuid, ${r.kind}, ${r.points}, ${round2(r.value).toFixed(2)}::numeric,
      ${r.documentId ?? null}::uuid, ${r.transactionId ?? null}::uuid, ${r.entryDate}, ${r.expiresOn ?? null},
      ${r.baseAmount == null ? null : round2(r.baseAmount).toFixed(2)}::numeric, ${r.earnUnit == null ? null : r.earnUnit.toFixed(2)}::numeric,
      ${r.pointsPerUnit ?? null}::integer, ${r.operationKey}, ${r.reason ?? null}, ${r.userId}::uuid)`);
  return id;
}

export async function insertConsumptions(tenantId: string, consumerId: string, cs: readonly Consumption[]): Promise<void> {
  for (const c of cs) {
    if (c.points <= 0) continue;
    await db().execute(sql`INSERT INTO loyalty_consumptions(tenant_id, consumer_entry_id, lot_entry_id, points, value)
      VALUES (${tenantId}::uuid, ${consumerId}::uuid, ${c.lotId}::uuid, ${c.points}, ${round2(c.value).toFixed(2)}::numeric)`);
  }
}

export type PointsContext = { tenantId: string; userId: string; partyName: string; brandId?: string | null; locationId?: string | null };

/** The entry for points earned, taken back, expired or adjusted: its own operation (design section 4). */
export async function postPoints(
  ctx: PointsContext,
  p: { kind: 'earn' | 'return_clawback' | 'expire' | 'adjust'; value: number; date: string; operationKey: string; memo: string; sourceId: string; partyId?: string },
  s: LoyaltySettings,
): Promise<string | null> {
  const lines = loyaltyPosting(p.kind, p.value, s, p.memo);
  if (lines.length === 0) return null;
  const { liability, deferral } = await ensureLoyaltyAccounts(ctx.tenantId, s);
  const id = (code: string) => (code === liability.code ? liability.id : deferral.id);
  const posted = await postOperation({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    operationKey: p.operationKey,
    kind: 'loyalty_points',
    source: { kind: 'loyalty_entry', id: p.sourceId },
    date: p.date,
    ...(p.partyId ? { partyId: p.partyId } : {}),
    transaction: {
      accountingType: 'adjustment',
      direction: 'move_money',
      party: ctx.partyName,
      description: p.memo.slice(0, 1000),
      paymentMethod: 'Other',
      paymentAccountId: liability.id,
      categoryCode: deferral.code,
      categoryName: deferral.name,
      categorySource: 'loyalty',
      ...(ctx.brandId ? { brandId: ctx.brandId } : {}),
      ...(ctx.locationId ? { locationId: ctx.locationId } : {}),
    },
    memo: p.memo.slice(0, 200),
    lines: lines.map((l) => ({ accountId: id(l.accountCode), side: l.side, amount: l.amount.toFixed(2), memo: l.memo.slice(0, 200) })),
    audit: { action: 'CREATE', tableName: 'loyalty_entries', recordId: p.sourceId, newValues: { kind: p.kind, value: p.value }, notes: p.memo },
  });
  return posted.transactionId;
}

export type RedeemPlan = { points: number; consumptions: Consumption[]; tender: PointsTender };

/** Points paying part of a POS sale: checks, locks the customer's points and picks the lots, oldest first. Writes nothing. */
export async function planRedeem(input: { tenantId: string; partyId: string; partyName: string; points: number; billTotal: number }, s: LoyaltySettings): Promise<RedeemPlan> {
  if (!s.enabled) throw new Error('Loyalty points are off. Turn them on in Sales → Loyalty points → Settings. Nothing is posted.');
  if (isWalkIn(input.partyName)) throw new Error('Pick the customer to pay with points. Walk-in sales have no points. Nothing is posted.');
  await lockCustomerPoints(input.tenantId, input.partyId);
  const { points: balance } = await customerPoints(input.tenantId, input.partyId);
  const check = checkRedeem({ points: input.points, balance, billTotal: input.billTotal }, s);
  if (!check.ok) throw new Error(check.error);
  const fifo = consumeFifo(await openLots(input.tenantId, input.partyId), input.points);
  if (fifo.uncovered > 0) throw new Error(`This customer's points do not cover ${input.points} points. Nothing is posted.`);
  return {
    points: input.points,
    consumptions: fifo.consumptions,
    tender: { amount: check.value, carryingValue: fifo.value, liabilityAccountCode: s.liabilityAccountCode, deferralAccountCode: s.deferralAccountCode, vatOnPoints: s.vatOnPoints },
  };
}

export async function recordRedeem(
  p: { tenantId: string; userId: string; partyId: string; documentId: string; transactionId: string; date: string; operationKey: string },
  plan: RedeemPlan,
): Promise<void> {
  const id = await insertEntry({
    tenantId: p.tenantId,
    partyId: p.partyId,
    kind: 'redeem',
    points: -plan.points,
    value: -(plan.tender.carryingValue ?? plan.tender.amount),
    documentId: p.documentId,
    transactionId: p.transactionId,
    entryDate: p.date,
    operationKey: childKey(p.operationKey, 'loyalty-redeem'),
    userId: p.userId,
  });
  await insertConsumptions(p.tenantId, id, plan.consumptions);
}

/** Points earned on a sale (design section 3). Once per document: a second call returns what was earned. */
export async function earnOnSale(
  ctx: PointsContext,
  p: { partyId: string; documentId: string; documentNumber: string; date: string; operationKey: string; sale: SaleForPoints },
  s: LoyaltySettings,
): Promise<{ points: number; value: number } | null> {
  if (!s.enabled || isWalkIn(ctx.partyName)) return null;
  const [done] = await rows(sql`SELECT points, value FROM loyalty_entries WHERE tenant_id = ${ctx.tenantId}::uuid AND document_id = ${p.documentId}::uuid AND kind = 'earn' LIMIT 1`);
  if (done) return { points: n(done.points), value: n(done.value) };
  const base = earnBaseFor(p.sale, s);
  const points = pointsFor(base, s);
  if (points <= 0) return null;
  const value = deferredValueFor(points, p.sale.netExclVat, s);
  const id = randomUUID();
  const key = childKey(p.operationKey, 'loyalty-earn');
  await lockCustomerPoints(ctx.tenantId, p.partyId);
  const tx = await postPoints(ctx, { kind: 'earn', value, date: p.date, operationKey: key, memo: `${points} points earned on ${p.documentNumber}`, sourceId: id }, s);
  await insertEntry({
    id,
    tenantId: ctx.tenantId,
    partyId: p.partyId,
    kind: 'earn',
    points,
    value,
    documentId: p.documentId,
    transactionId: tx,
    entryDate: p.date,
    expiresOn: expiryDateFor(p.date, s.expiryMonths),
    baseAmount: base,
    earnUnit: s.earnUnit,
    pointsPerUnit: s.pointsPerUnit,
    operationKey: key,
    userId: ctx.userId,
  });
  return { points, value };
}

/** What a sale earned and spent, for the receipt and the return screen. */
/**
 * Points on one POS bill or return, for receipts: earned and spent on a sale, given back and taken back on a return.
 * `paidValue` is what the points paid (a sale) or what came back as points (a return): the lines on the points accounts,
 * the same figure the Z report uses, so it is right under either allocation setting.
 */
export async function documentPoints(
  tenantId: string,
  documentId: string,
): Promise<{ earned: number; spent: number; spentValue: number; restored: number; takenBack: number; paidValue: number }> {
  const [r] = await rows(sql`SELECT COALESCE(SUM(points) FILTER (WHERE kind = 'earn'), 0) AS earned,
      COALESCE(-SUM(points) FILTER (WHERE kind = 'redeem'), 0) AS spent,
      COALESCE(SUM(points) FILTER (WHERE kind = 'return_restore'), 0) AS restored,
      COALESCE(-SUM(points) FILTER (WHERE kind = 'return_clawback'), 0) AS taken_back
    FROM loyalty_entries WHERE tenant_id = ${tenantId}::uuid AND document_id = ${documentId}::uuid`);
  const spent = n(r?.spent);
  const restored = n(r?.restored);
  const paidValue = spent || restored ? ((await pointsTenderByDocument(tenantId, [documentId])).get(documentId) ?? 0) : 0;
  return { earned: n(r?.earned), spent, spentValue: spent ? paidValue : 0, restored, takenBack: n(r?.taken_back), paidValue };
}

export type ReturnPlan = { restorePoints: number; restoreValue: number; tender: PointsTender | null };

/**
 * A return of a sale paid partly with points gives the points back first, cash after (design section 3).
 * Only points not already given back on an earlier return of the same sale.
 */
export async function planReturn(input: { tenantId: string; sourceDocumentId: string; returnTotal: number }, s: LoyaltySettings): Promise<ReturnPlan> {
  const [r] = await rows(sql`
    SELECT COALESCE(-SUM(e.points) FILTER (WHERE e.kind = 'redeem' AND e.document_id = ${input.sourceDocumentId}::uuid), 0) AS spent,
           COALESCE(-SUM(e.value) FILTER (WHERE e.kind = 'redeem' AND e.document_id = ${input.sourceDocumentId}::uuid), 0) AS spent_value,
           COALESCE(SUM(e.points) FILTER (WHERE e.kind = 'return_restore' AND d.source_document_id = ${input.sourceDocumentId}::uuid), 0) AS restored,
           COALESCE(SUM(e.value) FILTER (WHERE e.kind = 'return_restore' AND d.source_document_id = ${input.sourceDocumentId}::uuid), 0) AS restored_value
      FROM loyalty_entries e LEFT JOIN business_documents d ON d.id = e.document_id
     WHERE e.tenant_id = ${input.tenantId}::uuid`);
  const left = n(r?.spent) - n(r?.restored);
  if (left <= 0 || s.pointValue <= 0) return { restorePoints: 0, restoreValue: 0, tender: null };
  const restorePoints = Math.min(left, Math.floor(round2(input.returnTotal) / s.pointValue + 1e-9));
  if (restorePoints <= 0) return { restorePoints: 0, restoreValue: 0, tender: null };
  const spent = n(r?.spent);
  const spentValue = n(r?.spent_value);
  const restoreValue = restorePoints === left ? round2(spentValue - n(r?.restored_value)) : round2((spentValue * restorePoints) / spent);
  const face = round2(restorePoints * s.pointValue);
  return {
    restorePoints,
    restoreValue,
    tender: { amount: face, carryingValue: Math.min(face, restoreValue), liabilityAccountCode: s.liabilityAccountCode, deferralAccountCode: s.deferralAccountCode, vatOnPoints: s.vatOnPoints },
  };
}

/**
 * After a return of a POS sale is posted: points given back (a new lot, in the return's own entry) and points the returned part
 * earned taken back at the value they were earned at (their own entry, design section 4). The balance may go below zero.
 */
export async function recordReturn(
  ctx: PointsContext,
  p: {
    partyId: string;
    sourceDocumentId: string;
    returnDocumentId: string;
    returnNumber: string;
    transactionId: string | null;
    date: string;
    operationKey: string;
    returnTotal: number;
    returnNet: number;
  },
  plan: ReturnPlan,
  s: LoyaltySettings,
): Promise<{ restored: number; takenBack: number }> {
  await lockCustomerPoints(ctx.tenantId, p.partyId);
  if (plan.restorePoints > 0 && plan.tender && p.transactionId) {
    await insertEntry({
      tenantId: ctx.tenantId,
      partyId: p.partyId,
      kind: 'return_restore',
      points: plan.restorePoints,
      value: plan.tender.carryingValue ?? plan.tender.amount,
      documentId: p.returnDocumentId,
      transactionId: p.transactionId,
      entryDate: p.date,
      expiresOn: expiryDateFor(p.date, s.expiryMonths),
      operationKey: childKey(p.operationKey, 'loyalty-restore'),
      userId: ctx.userId,
    });
  }
  const [earn] = await rows(sql`SELECT id, points, value, base_amount, earn_unit, points_per_unit FROM loyalty_entries
    WHERE tenant_id = ${ctx.tenantId}::uuid AND document_id = ${p.sourceDocumentId}::uuid AND kind = 'earn' LIMIT 1`);
  if (!earn) return { restored: plan.restorePoints, takenBack: 0 };
  // Everything returned from this sale so far, this return included, and what earlier returns took back.
  const [prior] = await rows(sql`
    SELECT COALESCE(SUM(d.total), 0) AS total, COALESCE(SUM(d.subtotal), 0) AS net,
           COALESCE((SELECT SUM(e.points) FROM loyalty_entries e WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.kind = 'return_restore'
              AND e.document_id IN (SELECT id FROM business_documents WHERE source_document_id = ${p.sourceDocumentId}::uuid AND id <> ${p.returnDocumentId}::uuid)), 0) AS restored,
           COALESCE((SELECT -SUM(e.points) FROM loyalty_entries e WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.kind = 'return_clawback'
              AND e.document_id IN (SELECT id FROM business_documents WHERE source_document_id = ${p.sourceDocumentId}::uuid)), 0) AS taken_back
      FROM business_documents d
     WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.source_document_id = ${p.sourceDocumentId}::uuid AND d.document_type = 'sales_return'
       AND d.voided_at IS NULL AND d.id <> ${p.returnDocumentId}::uuid`);
  const returnedBase = earnBaseFor(
    {
      totalInclVat: n(prior?.total) + p.returnTotal,
      netExclVat: n(prior?.net) + p.returnNet,
      pointsPaid: round2((n(prior?.restored) + plan.restorePoints) * s.pointValue),
    },
    s,
  );
  const rate = { earnUnit: n(earn.earn_unit), pointsPerUnit: n(earn.points_per_unit) };
  const k = clawbackPointsFor({ earnedPoints: n(earn.points), remainingBase: Math.max(0, n(earn.base_amount) - returnedBase), alreadyTakenBack: n(prior?.taken_back) }, rate);
  if (k <= 0) return { restored: plan.restorePoints, takenBack: 0 };
  const [lot] = await openLots(ctx.tenantId, p.partyId, String(earn.id));
  const covered = Math.min(k, lot ? lot.points - lot.usedPoints : 0);
  const value = lot && covered === k ? lotValueFor(lot, k) : round2((n(earn.value) * k) / n(earn.points));
  const id = randomUUID();
  const key = childKey(p.operationKey, 'loyalty-clawback');
  const tx = await postPoints(ctx, { kind: 'return_clawback', value: -value, date: p.date, operationKey: key, memo: `${k} points taken back on ${p.returnNumber}`, sourceId: id }, s);
  await insertEntry({
    id,
    tenantId: ctx.tenantId,
    partyId: p.partyId,
    kind: 'return_clawback',
    points: -k,
    value: -value,
    documentId: p.returnDocumentId,
    transactionId: tx,
    entryDate: p.date,
    operationKey: key,
    userId: ctx.userId,
  });
  if (lot && covered > 0) {
    await insertConsumptions(ctx.tenantId, id, [{ lotId: lot.id, points: covered, value: covered === k ? value : lotValueFor(lot, covered) }]);
  }
  return { restored: plan.restorePoints, takenBack: k };
}

/** An entry that moved points stays as it is: undoing it alone would leave the points register apart from account 2430. */
export async function loyaltyReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const [r] = await rows(sql`SELECT kind FROM loyalty_entries WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${transactionId}::uuid LIMIT 1`);
  if (!r) return null;
  return 'This entry moved loyalty points. It stays as it is; return the goods to take the points back, or adjust the points in Sales → Loyalty points.';
}

/** What points paid on each POS sale (debits to 2430 and 4070 in its entry) or gave back on a return (credits): the Z report's Points line. */
export async function pointsTenderByDocument(tenantId: string, documentIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (documentIds.length === 0) return out;
  const s = await loyaltySettings(tenantId);
  const found = await rows(sql`
    SELECT bd.id, SUM(jl.amount) AS amount
      FROM business_documents bd
      JOIN journal_entries je ON je.transaction_id = bd.transaction_id AND je.voided_at IS NULL
      JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
      JOIN accounts a ON a.id = jl.account_id
     WHERE bd.tenant_id = ${tenantId}::uuid AND bd.id IN (${sql.join(documentIds.map((id) => sql`${id}::uuid`), sql`, `)})
       AND a.code IN (${s.liabilityAccountCode}, ${s.deferralAccountCode})
       AND jl.side = CASE WHEN bd.document_type = 'sales_return' THEN 'credit' ELSE 'debit' END
     GROUP BY bd.id`);
  for (const r of found) out.set(String(r.id), round2(n(r.amount)));
  return out;
}

// ---------- Reads for Sales → Loyalty points, the customer's Points tab and the POS ----------

export type LiabilityMonth = {
  month: string;
  opening: number;
  earned: number;
  spent: number;
  takenBack: number;
  givenBack: number;
  expired: number;
  adjusted: number;
  closing: number;
  /** Balance of the liability account at the month end (credit minus debit). */
  books: number;
};

/** The month-by-month roll-forward of the points liability, with account 2430 beside it (design section 6). */
export async function liabilityByMonth(tenantId: string): Promise<{ months: LiabilityMonth[]; account: { code: string; name: string } }> {
  const s = await loyaltySettings(tenantId);
  const moves = await rows(sql`
    SELECT substr(entry_date, 1, 7) AS month,
           COALESCE(SUM(value) FILTER (WHERE kind = 'earn'), 0) AS earned,
           COALESCE(-SUM(value) FILTER (WHERE kind = 'redeem'), 0) AS spent,
           COALESCE(-SUM(value) FILTER (WHERE kind = 'return_clawback'), 0) AS taken_back,
           COALESCE(SUM(value) FILTER (WHERE kind = 'return_restore'), 0) AS given_back,
           COALESCE(-SUM(value) FILTER (WHERE kind = 'expire'), 0) AS expired,
           COALESCE(SUM(value) FILTER (WHERE kind = 'adjust'), 0) AS adjusted
      FROM loyalty_entries WHERE tenant_id = ${tenantId}::uuid GROUP BY 1 ORDER BY 1`);
  const books = await rows(sql`
    SELECT substr(je.entry_date, 1, 7) AS month, SUM(CASE WHEN jl.side = 'credit' THEN jl.amount ELSE -jl.amount END) AS v
      FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN transactions t ON t.id = je.transaction_id
      JOIN accounts a ON a.id = jl.account_id
     WHERE jl.tenant_id = ${tenantId}::uuid AND a.code = ${s.liabilityAccountCode} AND jl.voided_at IS NULL AND je.voided_at IS NULL AND t.voided_at IS NULL
     GROUP BY 1 ORDER BY 1`);
  const [acc] = await rows(sql`SELECT code, name FROM accounts WHERE tenant_id = ${tenantId}::uuid AND code = ${s.liabilityAccountCode} AND voided_at IS NULL LIMIT 1`);
  const months = [...new Set([...moves.map((m) => String(m.month)), ...books.map((b) => String(b.month))])].sort();
  const byMonth = new Map(moves.map((m) => [String(m.month), m]));
  const booksBy = new Map(books.map((b) => [String(b.month), n(b.v)]));
  let opening = 0;
  let booksRunning = 0;
  const out: LiabilityMonth[] = [];
  for (const month of months) {
    const m = byMonth.get(month);
    const row = {
      earned: round2(n(m?.earned)),
      spent: round2(n(m?.spent)),
      takenBack: round2(n(m?.taken_back)),
      givenBack: round2(n(m?.given_back)),
      expired: round2(n(m?.expired)),
      adjusted: round2(n(m?.adjusted)),
    };
    const closing = round2(opening + row.earned - row.spent - row.takenBack + row.givenBack - row.expired + row.adjusted);
    booksRunning = round2(booksRunning + (booksBy.get(month) ?? 0));
    out.push({ month, opening, ...row, closing, books: booksRunning });
    opening = closing;
  }
  return { months: out, account: { code: String(acc?.code ?? s.liabilityAccountCode), name: String(acc?.name ?? 'Loyalty points liability') } };
}

export type CustomerPointsRow = { partyId: string; name: string; points: number; value: number; nextExpiry: string | null; lastActivity: string | null };

export async function customersWithPoints(tenantId: string): Promise<CustomerPointsRow[]> {
  const found = await rows(sql`
    SELECT p.id, COALESCE(NULLIF(p.display_name, ''), p.name) AS name, SUM(e.points) AS points, SUM(e.value) AS value, MAX(e.entry_date) AS last_activity,
           (SELECT MIN(l.expires_on) FROM loyalty_entries l
             WHERE l.tenant_id = ${tenantId}::uuid AND l.party_id = p.id AND l.points > 0 AND l.expires_on IS NOT NULL
               AND l.points > COALESCE((SELECT SUM(c.points) FROM loyalty_consumptions c WHERE c.lot_entry_id = l.id), 0)) AS next_expiry
      FROM loyalty_entries e JOIN parties p ON p.id = e.party_id
     WHERE e.tenant_id = ${tenantId}::uuid
     GROUP BY p.id, p.display_name, p.name
     ORDER BY name`);
  return found.map((r) => ({
    partyId: String(r.id),
    name: String(r.name),
    points: n(r.points),
    value: round2(n(r.value)),
    nextExpiry: r.next_expiry == null ? null : String(r.next_expiry),
    lastActivity: r.last_activity == null ? null : String(r.last_activity),
  }));
}

export type PointsHistoryRow = {
  id: string;
  date: string;
  kind: string;
  points: number;
  value: number;
  documentId: string | null;
  documentNumber: string | null;
  expiresOn: string | null;
  reason: string | null;
};

export async function pointsHistory(tenantId: string, partyId: string): Promise<PointsHistoryRow[]> {
  const found = await rows(sql`
    SELECT e.id, e.entry_date, e.kind, e.points, e.value, e.document_id, d.document_number, e.expires_on, e.reason
      FROM loyalty_entries e LEFT JOIN business_documents d ON d.id = e.document_id
     WHERE e.tenant_id = ${tenantId}::uuid AND e.party_id = ${partyId}::uuid
     ORDER BY e.entry_date DESC, e.created_at DESC`);
  return found.map((r) => ({
    id: String(r.id),
    date: String(r.entry_date),
    kind: String(r.kind),
    points: n(r.points),
    value: round2(n(r.value)),
    documentId: r.document_id == null ? null : String(r.document_id),
    documentNumber: r.document_number == null ? null : String(r.document_number),
    expiresOn: r.expires_on == null ? null : String(r.expires_on),
    reason: r.reason == null ? null : String(r.reason),
  }));
}

export type ExpiryPreviewRow = { partyId: string; name: string; points: number; value: number; lots: number; consumptions: Consumption[] };

/** Points left on lots due on or before `asOf`, by customer: what Expire points would release. */
export async function expiryPreview(tenantId: string, asOf: string): Promise<ExpiryPreviewRow[]> {
  const due = await rows(sql`
    SELECT e.party_id, COALESCE(NULLIF(p.display_name, ''), p.name) AS name, e.id, e.points, e.value, e.entry_date, e.expires_on,
           COALESCE(SUM(c.points), 0) AS used_points, COALESCE(SUM(c.value), 0) AS used_value
      FROM loyalty_entries e JOIN parties p ON p.id = e.party_id LEFT JOIN loyalty_consumptions c ON c.lot_entry_id = e.id
     WHERE e.tenant_id = ${tenantId}::uuid AND e.points > 0 AND e.expires_on IS NOT NULL AND e.expires_on <= ${asOf}
     GROUP BY e.id, p.display_name, p.name
    HAVING e.points > COALESCE(SUM(c.points), 0)
     ORDER BY name, e.expires_on, e.id`);
  const byParty = new Map<string, ExpiryPreviewRow>();
  for (const r of due) {
    const pid = String(r.party_id);
    const row = byParty.get(pid) ?? { partyId: pid, name: String(r.name), points: 0, value: 0, lots: 0, consumptions: [] };
    const lot: PointsLot = { id: String(r.id), points: n(r.points), value: n(r.value), usedPoints: n(r.used_points), usedValue: n(r.used_value), entryDate: String(r.entry_date), expiresOn: String(r.expires_on) };
    const take = lot.points - lot.usedPoints;
    const value = lotValueFor(lot, take);
    row.consumptions.push({ lotId: lot.id, points: take, value });
    row.points += take;
    row.value = round2(row.value + value);
    row.lots += 1;
    byParty.set(pid, row);
  }
  return [...byParty.values()];
}

export async function hasPointsRows(tenantId: string): Promise<boolean> {
  const [r] = await rows(sql`SELECT 1 FROM loyalty_entries WHERE tenant_id = ${tenantId}::uuid LIMIT 1`);
  return Boolean(r);
}

const cents = (v: number) => Math.round(v * 100);

/** AgentBridge port (docs/LOYALTY_POINTS_DESIGN.md section 9): read only. Points are earned and spent at the till; a person expires or corrects them. */
export function webLoyaltyPort() {
  return {
    async customers(tenantId: string, filter: { customer?: string; expiringWithinDays?: number }) {
      return withTenantContext(tenantId, async () => {
        const s = await loyaltySettings(tenantId);
        const words = filter.customer?.trim().toLowerCase();
        const until =
          filter.expiringWithinDays === undefined ? null : addDays(sriLankaToday(), filter.expiringWithinDays);
        const items = (await customersWithPoints(tenantId))
          .filter((c) => c.points !== 0)
          .filter((c) => !words || c.name.toLowerCase().includes(words))
          .filter((c) => !until || (c.nextExpiry !== null && c.nextExpiry <= until))
          .slice(0, 500)
          .map((c) => ({
            customer: c.name,
            points: c.points,
            worthMinor: cents(Math.max(0, c.points) * s.pointValue),
            carryingValueMinor: cents(c.value),
            nextExpiry: c.nextExpiry,
            lastActivity: c.lastActivity,
          }));
        return { ok: true, enabled: s.enabled, items, note: 'Points are earned and spent at the till. A person expires or corrects points in BookOne (Sales → Loyalty points).' };
      });
    },
    async liability(tenantId: string) {
      return withTenantContext(tenantId, async () => {
        const s = await loyaltySettings(tenantId);
        const { months, account } = await liabilityByMonth(tenantId);
        return {
          ok: true,
          account,
          settings: {
            enabled: s.enabled,
            earn: `${s.pointsPerUnit} per LKR ${s.earnUnit}`,
            pointValueMinor: cents(s.pointValue),
            expiryMonths: s.expiryMonths,
            allocation: s.allocation,
            vatOnPoints: s.vatOnPoints,
          },
          months: months.map((m) => ({
            month: m.month,
            openingMinor: cents(m.opening),
            earnedMinor: cents(m.earned),
            spentMinor: cents(m.spent),
            returnsMinor: cents(m.givenBack - m.takenBack),
            expiredMinor: cents(m.expired),
            adjustedMinor: cents(m.adjusted),
            closingMinor: cents(m.closing),
            inTheBooksMinor: cents(m.books),
          })),
        };
      });
    },
  };
}
