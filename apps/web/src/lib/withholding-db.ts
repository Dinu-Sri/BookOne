import 'server-only';
import { accounts, and, asc, businessDocuments, db, eq, isNull, parties, purchaseSettings, sql, transactions, withTenantContext, withholdingDeductions } from '@bookone/db';
import { certificateNumber, ratePercent, remittanceDueDate, splitWithholding, withholdingDue, withholdingProblem } from '@/lib/withholding';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Database side of withholding tax (docs/WITHHOLDING_TAX_DESIGN.md). Runs inside the caller's tenant transaction.
 */

export type SupplierWithholding = { partyId: string; name: string; rateBp: number | null; threshold: number; kind: string | null };

export async function supplierWithholding(tenantId: string, partyId: string): Promise<SupplierWithholding | null> {
  const [p] = await db()
    .select({ id: parties.id, name: parties.name, rateBp: parties.whtRateBp, threshold: parties.whtThreshold, kind: parties.whtKind })
    .from(parties)
    .where(and(eq(parties.tenantId, tenantId), eq(parties.id, partyId)))
    .limit(1);
  if (!p) return null;
  return { partyId: p.id, name: p.name, rateBp: p.rateBp ?? null, threshold: Number(p.threshold ?? 0), kind: p.kind ?? null };
}

/** Full bill amounts paid to a supplier in a month, and the tax kept, from live payments that were not undone. */
export async function monthTotals(tenantId: string, partyId: string, month: string): Promise<{ gross: number; kept: number }> {
  const rows = (await db().execute(sql`
    SELECT
      COALESCE((
        SELECT SUM(CASE WHEN sa.reverses_allocation_id IS NULL THEN sa.allocated_amount ELSE -sa.allocated_amount END)
          FROM settlement_allocations sa
          JOIN transactions t ON t.id = sa.payment_transaction_id
          JOIN business_documents bd ON bd.transaction_id = sa.invoice_transaction_id
         WHERE sa.tenant_id = ${tenantId}::uuid AND sa.voided_at IS NULL AND t.voided_at IS NULL
           AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
           AND t.direction = 'money_out' AND substr(t.date, 1, 7) = ${month}
           AND bd.party_id = ${partyId}::uuid AND bd.voided_at IS NULL
           AND bd.document_type IN ('purchase', 'import_purchase', 'vendor_bill')
      ), 0)::text AS gross,
      COALESCE((
        SELECT SUM(wd.amount) FROM withholding_deductions wd JOIN transactions t ON t.id = wd.payment_transaction_id
         WHERE wd.tenant_id = ${tenantId}::uuid AND wd.party_id = ${partyId}::uuid AND wd.month = ${month}
           AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
      ), 0)::text AS kept
  `)) as unknown as { gross: string; kept: string }[];
  const r = rows[0];
  return { gross: Number(r?.gross ?? 0), kept: Number(r?.kept ?? 0) };
}

export type WithholdingPlan = {
  partyId: string;
  name: string;
  kind: string | null;
  rateBp: number | null;
  threshold: number;
  due: number;
  /** Per bill of this payment, in the order given. */
  perBill: { documentId: string; gross: number; kept: number }[];
};

/** What must be kept from one supplier's bills in one payment. */
export async function planWithholding(input: {
  tenantId: string;
  partyId: string;
  date: string;
  bills: { documentId: string; gross: number }[];
}): Promise<WithholdingPlan | null> {
  const s = await supplierWithholding(input.tenantId, input.partyId);
  if (!s) return null;
  const gross = Math.round(input.bills.reduce((t, b) => t + b.gross, 0) * 100) / 100;
  const month = input.date.slice(0, 7);
  const before = s.rateBp ? await monthTotals(input.tenantId, input.partyId, month) : { gross: 0, kept: 0 };
  const due = withholdingDue({ rateBp: s.rateBp, threshold: s.threshold, monthGrossBefore: before.gross, monthKeptBefore: before.kept, gross });
  const split = splitWithholding(due, input.bills.map((b) => b.gross));
  return {
    partyId: s.partyId,
    name: s.name,
    kind: s.kind,
    rateBp: s.rateBp,
    threshold: s.threshold,
    due,
    perBill: input.bills.map((b, i) => ({ documentId: b.documentId, gross: b.gross, kept: split[i]! })),
  };
}

/** Throws the person's message when the tax kept is not what is due. */
export function assertWithholding(plan: WithholdingPlan, kept: number): void {
  const problem = withholdingProblem({ kind: plan.kind, rateBp: plan.rateBp, threshold: plan.threshold, due: plan.due, kept });
  if (problem) throw new Error(problem);
}

/** The withholding tax payable account; created on first use. */
export async function withholdingAccount(tenantId: string): Promise<{ id: string; code: string; name: string }> {
  const [setting] = await db()
    .select({ code: purchaseSettings.whtAccountCode })
    .from(purchaseSettings)
    .where(eq(purchaseSettings.tenantId, tenantId))
    .limit(1);
  const code = setting?.code || '2180';
  const [found] = await db()
    .select({ id: accounts.id, code: accounts.code, name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (found) return found;
  const { classifiedSeedValues } = await import('@bookone/accounting');
  const v = classifiedSeedValues({ code, name: 'Withholding tax payable', type: 'liability', normalSide: 'credit' });
  const [created] = await db()
    .insert(accounts)
    .values({
      tenantId,
      code: v.code,
      name: v.name,
      type: v.type,
      normalSide: v.normalSide,
      subtype: v.subtype,
      purpose: v.purpose,
      isContra: v.isContra,
      cashFlowClass: v.cashFlowClass,
      liquidity: v.liquidity,
      reconcilable: v.reconcilable,
      controlRole: v.controlRole,
    } as never)
    .returning({ id: accounts.id, code: accounts.code, name: accounts.name });
  return created!;
}

/** Next certificate number of the month (the caller holds the supplier lock; the unique index is the backstop). */
export async function nextCertificateNumber(tenantId: string, month: string): Promise<string> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`wht-cert:${tenantId}:${month}`}))`);
  const [row] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(withholdingDeductions)
    .where(and(eq(withholdingDeductions.tenantId, tenantId), eq(withholdingDeductions.month, month)));
  return certificateNumber(month, Number(row?.n ?? 0) + 1);
}

/** One payment at a time per supplier, so two payments in the same month cannot both skip the threshold. */
export async function lockSupplierForWithholding(tenantId: string, partyId: string): Promise<void> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`wht:${tenantId}:${partyId}`}))`);
}

/**
 * A payment whose tax was already paid to the IRD, or the IRD payment itself, is not undone: the register would no longer match
 * what the IRD received. Null when the entry can be reversed.
 */
export async function withholdingReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const rows = (await db().execute(sql`
    SELECT certificate_number, remitted_on, (remittance_transaction_id = ${transactionId}::uuid) AS is_remittance
      FROM withholding_deductions
     WHERE tenant_id = ${tenantId}::uuid AND remittance_transaction_id IS NOT NULL
       AND (payment_transaction_id = ${transactionId}::uuid OR remittance_transaction_id = ${transactionId}::uuid)
     LIMIT 1
  `)) as unknown as { certificate_number: string; remitted_on: string; is_remittance: boolean }[];
  const r = rows[0];
  if (!r) return null;
  return r.is_remittance
    ? `This is a payment of withholding tax to the IRD (${r.remitted_on}). It stays as it is; record any refund from the IRD as a new entry.`
    : `The withholding tax kept from this payment (${r.certificate_number}) was paid to the IRD on ${r.remitted_on}, so the payment cannot be undone. Record a correction as a new entry.`;
}

// ── The register ──

export type WithholdingRow = {
  id: string;
  certificateNumber: string;
  deductedOn: string;
  month: string;
  supplier: string;
  partyId: string;
  billNumber: string;
  gross: number;
  ratePercent: string;
  amount: number;
  kind: string | null;
  status: 'to_pay' | 'paid' | 'reversed';
  remittedOn: string | null;
  remittanceReference: string | null;
};

export type WithholdingMonth = { month: string; kept: number; paid: number; toPay: number; dueOn: string; count: number };

export async function registerRows(tenantId: string, filter: { month?: string; id?: string }): Promise<WithholdingRow[]> {
  const rows = await db()
    .select({
      id: withholdingDeductions.id,
      certificateNumber: withholdingDeductions.certificateNumber,
      deductedOn: withholdingDeductions.deductedOn,
      month: withholdingDeductions.month,
      supplier: parties.name,
      partyId: withholdingDeductions.partyId,
      billNumber: businessDocuments.documentNumber,
      gross: withholdingDeductions.grossAmount,
      rateBp: withholdingDeductions.rateBp,
      amount: withholdingDeductions.amount,
      kind: withholdingDeductions.kind,
      remittanceId: withholdingDeductions.remittanceTransactionId,
      remittedOn: withholdingDeductions.remittedOn,
      remittanceReference: withholdingDeductions.remittanceReference,
      reversedBy: transactions.reversedByTransactionId,
      voidedAt: transactions.voidedAt,
    })
    .from(withholdingDeductions)
    .innerJoin(parties, eq(parties.id, withholdingDeductions.partyId))
    .innerJoin(businessDocuments, eq(businessDocuments.id, withholdingDeductions.documentId))
    .innerJoin(transactions, eq(transactions.id, withholdingDeductions.paymentTransactionId))
    .where(
      and(
        eq(withholdingDeductions.tenantId, tenantId),
        filter.month ? eq(withholdingDeductions.month, filter.month) : sql`true`,
        filter.id ? eq(withholdingDeductions.id, filter.id) : sql`true`,
      ),
    )
    .orderBy(asc(withholdingDeductions.deductedOn), asc(withholdingDeductions.certificateNumber));
  return rows.map((r) => ({
    id: r.id,
    certificateNumber: r.certificateNumber,
    deductedOn: r.deductedOn,
    month: r.month,
    supplier: r.supplier,
    partyId: r.partyId,
    billNumber: r.billNumber,
    gross: Number(r.gross),
    ratePercent: ratePercent(r.rateBp),
    amount: Number(r.amount),
    kind: r.kind,
    status: r.reversedBy || r.voidedAt ? 'reversed' : r.remittanceId ? 'paid' : 'to_pay',
    remittedOn: r.remittedOn,
    remittanceReference: r.remittanceReference,
  }));
}

export function monthsOf(rows: WithholdingRow[]): WithholdingMonth[] {
  const m = new Map<string, WithholdingMonth>();
  for (const r of rows) {
    if (r.status === 'reversed') continue;
    const x = m.get(r.month) ?? { month: r.month, kept: 0, paid: 0, toPay: 0, dueOn: remittanceDueDate(r.month), count: 0 };
    x.kept = round2(x.kept + r.amount);
    if (r.status === 'paid') x.paid = round2(x.paid + r.amount);
    else x.toPay = round2(x.toPay + r.amount);
    x.count += 1;
    m.set(r.month, x);
  }
  return [...m.values()].sort((a, b) => b.month.localeCompare(a.month));
}


/**
 * AgentBridge port (docs/WITHHOLDING_TAX_DESIGN.md section 8): read the register. It never keeps tax, changes a supplier's rate or
 * pays the IRD; those stay with a person on Pay Vendors and Purchase → Withholding tax.
 */
export function webWithholdingPort() {
  return {
    async list(tenantId: string, filter: { month?: string }) {
      const all = await withTenantContext(tenantId, () => registerRows(tenantId, {}));
      const items = (filter.month ? all.filter((r) => r.month === filter.month) : all).slice(-500).map((r) => ({
        certificateNumber: r.certificateNumber,
        date: r.deductedOn,
        month: r.month,
        supplier: r.supplier,
        supplierPartyId: r.partyId,
        bill: r.billNumber,
        billAmountMinor: Math.round(r.gross * 100),
        ratePercent: r.ratePercent,
        taxKeptMinor: Math.round(r.amount * 100),
        status: r.status,
        paidToIrdOn: r.remittedOn,
      }));
      const months = monthsOf(all).map((m) => ({
        month: m.month,
        keptMinor: Math.round(m.kept * 100),
        paidMinor: Math.round(m.paid * 100),
        toPayMinor: Math.round(m.toPay * 100),
        dueOn: m.dueOn,
      }));
      return { ok: true, months, items, note: 'A person keeps the tax on Pay Vendors and pays the IRD in BookOne (Purchase > Withholding tax).' };
    },
  };
}
