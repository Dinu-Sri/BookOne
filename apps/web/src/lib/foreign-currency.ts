import 'server-only';
import { FOREIGN_CURRENCIES, rateProblem, revaluationGain, settleForeign, toLkr, type ForeignBalance, type ForeignSettlement, type ForeignSide } from '@bookone/accounting';
import { accounts, and, db, eq, fxRates, fxRevaluationLines, fxRevaluations, fxSettings, fxSettlements, inArray, isNull, sql } from '@bookone/db';
import { childKey, postOperation, reverseOperation } from '@bookone/ledger-core';
import { monthEnd } from '@/lib/assets';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/**
 * Invoices and bills in another currency (docs/FOREIGN_CURRENCY_DESIGN.md, LKAS 21, golden rules IT-04 and GA-01). The books stay in LKR:
 * a document keeps its rate and foreign total, each payment its foreign amount and exchange difference, and what is open at month end is
 * valued at the closing rate and taken back the next day. Guard G34 and checks CG-A20 to CG-A22 watch it.
 * Callers run inside withTenantContext; the actions add the permission checks. Amounts are cents of their currency.
 */

const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
const text = (c: number) => (c / 100).toFixed(2);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const plain = (rate: string | number) => String(Number(rate));

// ── Settings, accounts and rates ──

export type FxSettings = { on: boolean; revalue: 'monthly' | 'yearly' };

export async function fxSettingsOf(tenantId: string): Promise<FxSettings> {
  const [row] = await db().select().from(fxSettings).where(eq(fxSettings.tenantId, tenantId)).limit(1);
  return { on: row?.isOn ?? false, revalue: row?.revalue === 'yearly' ? 'yearly' : 'monthly' };
}

export async function saveFxSettings(ctx: { tenantId: string; userId: string }, input: FxSettings): Promise<void> {
  const values = { isOn: input.on, revalue: input.revalue, updatedBy: ctx.userId, updatedAt: new Date() };
  await db().insert(fxSettings).values({ tenantId: ctx.tenantId, ...values }).onConflictDoUpdate({ target: fxSettings.tenantId, set: values });
}

const ACCOUNTS = {
  gain: { column: 'gainAccountId', code: 4600, name: 'Exchange gains and losses', type: 'revenue', normalSide: 'credit' },
  receivable: { column: 'receivableAccountId', code: 1305, name: 'Receivables - exchange revaluation', type: 'asset', normalSide: 'debit' },
  payable: { column: 'payableAccountId', code: 2105, name: 'Payables - exchange revaluation', type: 'liability', normalSide: 'credit' },
} as const;

/** The company's own account for this, made on first use; the next free code when the chart already uses it for something else. */
async function fxAccount(tenantId: string, which: keyof typeof ACCOUNTS): Promise<string> {
  const { column, code, name, type, normalSide } = ACCOUNTS[which];
  await db().insert(fxSettings).values({ tenantId }).onConflictDoNothing();
  const [row] = await db().select().from(fxSettings).where(eq(fxSettings.tenantId, tenantId)).for('update');
  if (row![column]) return row![column];
  const codes = Array.from({ length: 5 }, (_, i) => String(code + i));
  const found = await db().select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive }).from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), inArray(accounts.code, codes), isNull(accounts.voidedAt)));
  let id = found.find((a) => a.name.trim().toLowerCase() === name.toLowerCase() && a.type === type && a.isActive === '1')?.id;
  if (!id) {
    const free = codes.find((c) => !found.some((a) => a.code === c));
    if (!free) throw new Error(`Accounts ${codes[0]} to ${codes[4]} are all in use. Free one for "${name}" in Accounting → Accounts.`);
    const [made] = await db().insert(accounts).values({ tenantId, code: free, name, type, normalSide }).returning({ id: accounts.id });
    id = made!.id;
  }
  await db().update(fxSettings).set({ [column]: id }).where(eq(fxSettings.tenantId, tenantId));
  return id;
}

export type Rate = { currency: string; date: string; rate: string };

/** Newest first. */
export async function ratesOf(tenantId: string, limit = 500): Promise<Rate[]> {
  const rows = await db().select({ currency: fxRates.currency, date: fxRates.rateDate, rate: fxRates.rate }).from(fxRates).where(eq(fxRates.tenantId, tenantId))
    .orderBy(sql`${fxRates.rateDate} DESC, ${fxRates.currency}`).limit(limit);
  return rows.map((r) => ({ ...r, rate: plain(r.rate) }));
}

/** The last rate of each currency up to a day; it fills forms in and is never posted without a person seeing it. */
export async function lastRates(tenantId: string, day = sriLankaToday()): Promise<Record<string, Rate>> {
  const rows = (await db().execute(sql`
    SELECT DISTINCT ON (currency) currency, rate_date AS date, rate FROM fx_rates WHERE tenant_id = ${tenantId}::uuid AND rate_date <= ${day} ORDER BY currency, rate_date DESC`)) as unknown as Rate[];
  return Object.fromEntries(rows.map((r) => [r.currency, { ...r, rate: plain(r.rate) }]));
}

export async function saveRate(ctx: { tenantId: string; userId: string }, input: Rate, opts: { keep?: boolean } = {}): Promise<void> {
  if (!(FOREIGN_CURRENCIES as readonly string[]).includes(input.currency)) throw new Error('Choose the currency.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Choose the date.');
  const problem = rateProblem(input.rate);
  if (problem) throw new Error(problem);
  const insert = db().insert(fxRates).values({ tenantId: ctx.tenantId, currency: input.currency, rateDate: input.date, rate: input.rate.trim(), createdBy: ctx.userId });
  const target = [fxRates.tenantId, fxRates.currency, fxRates.rateDate];
  await (opts.keep ? insert.onConflictDoNothing({ target }) : insert.onConflictDoUpdate({ target, set: { rate: input.rate.trim(), updatedAt: new Date() } }));
}

// ── Documents ──

const DOCUMENT_TYPES = ['sales_invoice', 'purchase', 'import_purchase'];
export type FxLine = { fxUnitPrice?: number; fxDiscount?: number };
type DocumentInput = {
  documentType: string; issueDate: string; currency?: string; fxRate?: string; sourceDocumentId?: string | null; paymentAccountCode?: string; dutyAmount: number; freightAmount: number; otherCharges: number;
  headerDiscount: number; headerDiscountType?: 'percent' | 'fixed' | null; headerDiscountValue?: number | null; discountId?: string | null;
  lines: ({ unitPrice: number; discountAmount?: number; quantity: number } & FxLine)[];
};
/** What was entered in the document's own currency, in cents. `source`: a credit note follows its invoice. */
export type FxDocument = { currency: string; rate: string; headerDiscount: number | null; charges: number; source?: { total: number; fxTotal: number; returned: number; fxReturned: number } };

/**
 * Turns a document entered in another currency into LKR, before anything else looks at it. Unit prices stay unrounded, so each line's
 * total is its foreign amount at the rate, to the cent; discounts and charges are converted to the cent. Null for an LKR document.
 */
export async function toBookCurrency(tenantId: string, doc: DocumentInput): Promise<FxDocument | null> {
  if (['sales_return', 'purchase_return'].includes(doc.documentType) && doc.sourceDocumentId) {
    const [src] = (await db().execute(sql`
      SELECT d.currency, d.fx_rate, d.total, d.fx_total, coalesce(sum(r.total), 0) AS returned, coalesce(sum(r.fx_total), 0) AS fx_returned
        FROM business_documents d LEFT JOIN business_documents r ON r.source_document_id = d.id AND r.tenant_id = d.tenant_id AND r.document_type = ${doc.documentType} AND r.voided_at IS NULL AND r.posted_at IS NOT NULL
       WHERE d.tenant_id = ${tenantId}::uuid AND d.id = ${doc.sourceDocumentId}::uuid GROUP BY d.id`)) as unknown as { currency: string; fx_rate: string | null; total: string; fx_total: string | null; returned: string; fx_returned: string }[];
    if (!src?.fx_rate || !src.fx_total) return null;
    // Its lines come from the invoice, already in LKR at the invoice's own rate (LKAS 21).
    return { currency: src.currency, rate: src.fx_rate, headerDiscount: null, charges: 0, source: { total: cents(src.total), fxTotal: cents(src.fx_total), returned: cents(src.returned), fxReturned: cents(src.fx_returned) } };
  }
  const currency = doc.currency?.trim().toUpperCase() || 'LKR';
  if (currency === 'LKR') return null;
  if (!(FOREIGN_CURRENCIES as readonly string[]).includes(currency)) throw new Error('Choose the currency.');
  if (!DOCUMENT_TYPES.includes(doc.documentType)) throw new Error('Only sales invoices, supplier bills and import bills can be in another currency.');
  if (!(await fxSettingsOf(tenantId)).on) throw new Error('Switch on foreign currency in Accounting → Foreign currency first.');
  const problem = rateProblem(doc.fxRate ?? '');
  if (problem) throw new Error(problem);
  if (doc.paymentAccountCode) throw new Error(`Save the invoice in ${currency} on credit, then enter its payment with the rate of that day.`);
  if (doc.dutyAmount > 0) throw new Error('Customs is paid in LKR. Enter the duty as its own bill, not on a bill in another currency.');
  const rate = doc.fxRate!.trim();
  const lkr = (v: number) => toLkr(cents(v), rate) / 100;
  const percent = doc.headerDiscountType === 'percent' || Boolean(doc.discountId);
  const fixed = doc.headerDiscountType === 'fixed' && doc.headerDiscountValue != null ? doc.headerDiscountValue : doc.headerDiscount;
  const out: FxDocument = { currency, rate, headerDiscount: percent ? null : cents(fixed), charges: cents(doc.freightAmount) + cents(doc.otherCharges) };
  if (doc.discountId) {
    const [saved] = (await db().execute(sql`SELECT discount_type FROM sales_discounts WHERE tenant_id = ${tenantId}::uuid AND id = ${doc.discountId}::uuid`)) as unknown as { discount_type: string }[];
    if (saved && saved.discount_type !== 'percent') throw new Error(`That discount is an amount in LKR. Enter the discount in ${currency} instead.`);
  }
  doc.lines = doc.lines.map((l) => ({ ...l, unitPrice: l.unitPrice * Number(rate), discountAmount: lkr(l.discountAmount ?? 0), fxUnitPrice: l.unitPrice, fxDiscount: l.discountAmount ?? 0 }));
  if (!percent) {
    doc.headerDiscount = lkr(fixed);
    if (doc.headerDiscountType === 'fixed') doc.headerDiscountValue = doc.headerDiscount;
  }
  doc.freightAmount = lkr(doc.freightAmount);
  doc.otherCharges = lkr(doc.otherCharges);
  return out;
}

const back = (lkr: number, rate: string) => Math.round(lkr / Number(rate));

/** The foreign side of a document's header, worked out from what was entered, not from the LKR. VAT is worked out in LKR, as the IRD needs. */
export function foreignHeader(fx: FxDocument, doc: { lines: ({ quantity: number; unitPrice: number; discountAmount: number } & FxLine)[]; headerDiscount: number; vat: number; total: number }) {
  const total = cents(doc.total);
  const fxTax = back(cents(doc.vat), fx.rate);
  if (fx.source) {
    const { source } = fx;
    const left = source.fxTotal - source.fxReturned;
    // The credit note of all that is left takes every cent of both currencies.
    const fxTotal = source.returned + total >= source.total ? left : Math.min(back(total, fx.rate), left);
    if (fxTotal <= 0) throw new Error('This credit note is worth nothing in the currency of the invoice.');
    return { fxRate: fx.rate, fxTotal: text(fxTotal), fxTax: text(fxTax), fxDiscount: text(back(cents(doc.headerDiscount), fx.rate)), fxCharges: '0.00' };
  }
  const gross = doc.lines.reduce((t, l) => t + cents(l.quantity * foreignPrice(fx, l)) - cents(l.fxDiscount ?? l.discountAmount / Number(fx.rate)), 0);
  const lkrGross = doc.lines.reduce((t, l) => t + cents(l.quantity * l.unitPrice) - cents(l.discountAmount), 0);
  const fxDiscount = fx.headerDiscount ?? (lkrGross ? Math.round((gross * cents(doc.headerDiscount)) / lkrGross) : 0);
  const fxTotal = gross - fxDiscount + fx.charges + fxTax;
  if (fxTotal <= 0) throw new Error(`Enter the prices in ${fx.currency} first.`);
  return { fxRate: fx.rate, fxTotal: text(fxTotal), fxTax: text(fxTax), fxDiscount: text(fxDiscount), fxCharges: text(fx.charges) };
}

export const foreignPrice = (fx: Pick<FxDocument, 'rate'>, line: { unitPrice: number } & FxLine) => line.fxUnitPrice ?? Math.round((line.unitPrice / Number(fx.rate)) * 10_000) / 10_000;

// ── Payments ──

type OpenDocument = { id: string; documentNumber: string; documentType: string; currency: string; rate: string; side: ForeignSide; open: ForeignBalance };

/** What a foreign document still owes in both currencies; null for an LKR document. */
export async function openForeign(tenantId: string, documentId: string): Promise<OpenDocument | null> {
  return (await openForeignMany(tenantId, [documentId]))[0] ?? null;
}

export async function openForeignMany(tenantId: string, documentIds: string[]): Promise<OpenDocument[]> {
  if (!documentIds.length) return [];
  const rows = (await db().execute(sql`
    SELECT d.id, d.document_number, d.document_type, d.currency, d.fx_rate, d.balance_due,
           d.fx_total - coalesce((SELECT sum(s.fx_amount) FROM fx_settlements s JOIN transactions t ON t.id = s.payment_transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL WHERE s.document_id = d.id), 0) AS fx_open
      FROM business_documents d
     WHERE d.tenant_id = ${tenantId}::uuid AND d.currency <> 'LKR' AND d.fx_total IS NOT NULL AND d.document_type IN ('sales_invoice', 'purchase', 'import_purchase')
       AND d.id IN (${sql.join(documentIds.map((id) => sql`${id}::uuid`), sql`, `)})`)) as unknown as { id: string; document_number: string; document_type: string; currency: string; fx_rate: string; balance_due: string; fx_open: string }[];
  return rows.map((r) => ({
    id: r.id, documentNumber: r.document_number, documentType: r.document_type, currency: r.currency, rate: plain(r.fx_rate),
    side: r.document_type === 'sales_invoice' ? 'receivable' : 'payable', open: { foreign: cents(r.fx_open), carrying: cents(r.balance_due) },
  }));
}

/** `amount` in the document's currency; `cash` is the LKR the bank really moved, when the person knows it. */
export type FxPayment = { amount: number; rate: string; cash?: number };
export type FxPlan = ForeignSettlement & { doc: OpenDocument; foreign: number; rate: string };

export function planForeignPayment(doc: OpenDocument, pay: FxPayment | undefined): FxPlan {
  if (!pay) throw new Error(`${doc.documentNumber} is in ${doc.currency}. Enter the amount in ${doc.currency} and the rate.`);
  const foreign = cents(pay.amount);
  if (foreign > doc.open.foreign) throw new Error(`Only ${doc.currency} ${text(doc.open.foreign)} is open on ${doc.documentNumber}.`);
  const cash = pay.cash ? cents(pay.cash) : undefined;
  // When the bank's LKR is given, the rate is what it comes to.
  const rate = cash && foreign ? plain((cash / foreign).toFixed(6)) : pay.rate.trim();
  const problem = rateProblem(rate);
  if (problem) throw new Error(problem);
  return { doc, foreign, rate, ...settleForeign(doc.side, doc.open, { foreign, rate, cash }) };
}

/** Dr bank, Cr customers (or Dr suppliers, Cr bank), and the exchange difference. */
export async function foreignPaymentLines(tenantId: string, plan: FxPlan, account: { bank: string; control: string }, memo: string) {
  const receive = plan.doc.side === 'receivable';
  const lines = [
    { accountId: account.bank, side: receive ? ('debit' as const) : ('credit' as const), amount: text(plan.cash), memo },
    { accountId: account.control, side: receive ? ('credit' as const) : ('debit' as const), amount: text(plan.cleared), memo },
  ];
  if (plan.gain) lines.push({ accountId: await fxAccount(tenantId, 'gain'), side: plan.gain > 0 ? 'credit' : 'debit', amount: text(Math.abs(plan.gain)), memo: `${plan.gain > 0 ? 'Exchange gain' : 'Exchange loss'}: ${plan.doc.documentNumber}` });
  return lines;
}

/** Written in the payment's own transaction, after its allocation (guard G34). A replayed payment already has it. */
export async function recordForeignPayment(ctx: { tenantId: string; userId: string }, plan: FxPlan, payment: { transactionId: string; date: string }): Promise<void> {
  await db().insert(fxSettlements).values({
    tenantId: ctx.tenantId, documentId: plan.doc.id, paymentTransactionId: payment.transactionId, fxAmount: text(plan.foreign), rate: plan.rate,
    carryingAmount: text(plan.cleared), cashAmount: text(plan.cash), difference: text(plan.gain), createdBy: ctx.userId,
  }).onConflictDoNothing();
  await saveRate(ctx, { currency: plan.doc.currency, date: payment.date, rate: plan.rate }, { keep: true });
}

/** A credit note clears its invoice at the invoice's own rate, so there is no exchange difference. `doc` is as it was before the credit. */
export async function recordForeignCredit(ctx: { tenantId: string; userId: string }, doc: OpenDocument, input: { transactionId: string; amount: number }): Promise<void> {
  const cleared = cents(input.amount);
  const foreign = cleared === doc.open.carrying ? doc.open.foreign : Math.max(1, Math.min(back(cleared, doc.rate), doc.open.foreign - 1));
  await db().insert(fxSettlements).values({
    tenantId: ctx.tenantId, documentId: doc.id, paymentTransactionId: input.transactionId, kind: 'credit', fxAmount: text(foreign), rate: doc.rate,
    carryingAmount: text(cleared), cashAmount: text(cleared), difference: '0.00', createdBy: ctx.userId,
  });
}

// ── What is open, and month end ──

export type OpenLine = { documentId: string; number: string; documentType: string; date: string; party: string; side: ForeignSide; currency: string; rate: string; foreign: number; carrying: number; brandId: string | null };

export async function openOn(tenantId: string, day: string): Promise<OpenLine[]> {
  const rows = (await db().execute(sql`
    SELECT o.*, p.name AS party FROM public.bookone_fx_open(${tenantId}::uuid, ${day}) o JOIN parties p ON p.id = o.party_id ORDER BY o.currency, o.issue_date, o.document_number`)) as unknown as { document_id: string; document_number: string; document_type: string; issue_date: string; party: string; side: ForeignSide; currency: string; rate: string; fx_open: string; carrying: string; brand_id: string | null }[];
  return rows.map((r) => ({ documentId: r.document_id, number: r.document_number, documentType: r.document_type, date: r.issue_date, party: r.party, side: r.side, currency: r.currency, rate: plain(r.rate), foreign: cents(r.fx_open), carrying: cents(r.carrying), brandId: r.brand_id }));
}

type Valued = { documentId: string; currency: string; side: ForeignSide; foreign: number; carrying: number; value: number; posted: number; rate: string; brandId: string | null; number: string };

/** What the runs of a month recorded: for each document its last value, and all they posted. */
async function valuedIn(tenantId: string, month: string): Promise<Map<string, Valued>> {
  const rows = (await db().execute(sql`
    SELECT DISTINCT ON (l.document_id) l.document_id, r.currency, r.rate, l.side, l.fx_open, l.carrying, l.value, d.brand_id, d.document_number, sum(l.posted) OVER (PARTITION BY l.document_id) AS posted
      FROM fx_revaluation_lines l JOIN fx_revaluations r ON r.id = l.revaluation_id JOIN business_documents d ON d.id = l.document_id
     WHERE r.tenant_id = ${tenantId}::uuid AND r.month = ${month} ORDER BY l.document_id, r.created_at DESC`)) as unknown as { document_id: string; currency: string; rate: string; side: ForeignSide; fx_open: string; carrying: string; value: string; posted: string; brand_id: string | null; document_number: string }[];
  return new Map(rows.map((r) => [r.document_id, { documentId: r.document_id, currency: r.currency, side: r.side, foreign: cents(r.fx_open), carrying: cents(r.carrying), value: cents(r.value), posted: cents(r.posted), rate: plain(r.rate), brandId: r.brand_id, number: r.document_number }]));
}

/** `posted`: the gain already in the books for this month. `current`: the last run valued exactly what is open now. */
export type MonthLine = OpenLine & { posted: number; current: boolean };
export type MonthView = { month: string; ended: boolean; lines: MonthLine[]; runs: { currency: string; rate: string; gain: number; on: string; transactionId: string | null }[]; gone: Valued[] };

export async function monthView(tenantId: string, month: string): Promise<MonthView> {
  if (!MONTH.test(month)) throw new Error('Choose the month.');
  const day = monthEnd(month);
  const [open, valued] = [await openOn(tenantId, day), await valuedIn(tenantId, month)];
  const runs = (await db().execute(sql`
    SELECT r.currency, r.rate, r.transaction_id, to_char(r.created_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD') AS on_day, coalesce(sum(l.posted), 0) AS gain
      FROM fx_revaluations r LEFT JOIN fx_revaluation_lines l ON l.revaluation_id = r.id WHERE r.tenant_id = ${tenantId}::uuid AND r.month = ${month} GROUP BY r.id ORDER BY r.created_at DESC`)) as unknown as { currency: string; rate: string; transaction_id: string | null; on_day: string; gain: string }[];
  const ids = new Set(open.map((o) => o.documentId));
  return {
    month, ended: day <= sriLankaToday(),
    lines: open.map((o) => {
      const v = valued.get(o.documentId);
      return { ...o, posted: v?.posted ?? 0, current: v?.foreign === o.foreign && v.carrying === o.carrying };
    }),
    // Valued earlier, but since then paid or undone inside the month: a new run takes its value back.
    gone: [...valued.values()].filter((v) => !ids.has(v.documentId) && v.posted !== 0),
    runs: runs.map((r) => ({ currency: r.currency, rate: plain(r.rate), gain: cents(r.gain), on: r.on_day, transactionId: r.transaction_id })),
  };
}

/** True when a month must be valued before it is closed (CG-A22): every month, or only the last of a financial year. */
export async function revaluationDue(tenantId: string, month: string): Promise<boolean> {
  const { on, revalue } = await fxSettingsOf(tenantId);
  if (!on) return false;
  if (revalue === 'yearly') {
    const rows = (await db().execute(sql`SELECT 1 FROM financial_years WHERE tenant_id = ${tenantId}::uuid AND voided_at IS NULL AND end_date = ${monthEnd(month)}`)) as unknown as unknown[];
    if (!rows.length) return false;
  }
  return (await monthView(tenantId, month)).lines.some((l) => !l.current);
}

/**
 * Values everything open at the end of a month at the closing rates, one entry for each currency, and takes it back on the first of the
 * next month in the same transaction. Running a month again posts only what changed.
 */
export async function revalueMonthFor(ctx: { tenantId: string; userId: string }, input: { month: string; rates: Record<string, string>; operationKey: string }): Promise<{ gain: number; documents: number }> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fx-run:${ctx.tenantId}`}))`);
  const view = await monthView(ctx.tenantId, input.month);
  const day = monthEnd(input.month);
  if (!view.ended) throw new Error(`${monthName(input.month)} has not ended yet. Value it on its last day or later.`);
  const currencies = [...new Set([...view.lines, ...view.gone].map((l) => l.currency))].sort();
  if (!currencies.length) throw new Error(`Nothing was open in another currency at the end of ${monthName(input.month)}.`);
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const nextDay = next.toISOString().slice(0, 10);
  let [gain, documents] = [0, 0];
  for (const currency of currencies) {
    const rate = (input.rates[currency] ?? '').trim();
    if (rateProblem(rate)) throw new Error(`Enter the closing rate of ${currency} for ${day}.`);
    const lines = [
      ...view.lines.filter((l) => l.currency === currency).map((l) => {
        const difference = revaluationGain(l.side, l, rate);
        return { documentId: l.documentId, number: l.number, side: l.side, brandId: l.brandId, foreign: l.foreign, carrying: l.carrying, value: toLkr(l.foreign, rate), difference, posted: difference - l.posted, current: l.current };
      }),
      ...view.gone.filter((l) => l.currency === currency).map((l) => ({ documentId: l.documentId, number: l.number, side: l.side, brandId: l.brandId, foreign: 0, carrying: 0, value: 0, difference: 0, posted: -l.posted, current: false })),
    ];
    if (lines.every((l) => l.current && l.posted === 0)) continue;
    const moved = lines.filter((l) => l.posted !== 0);
    let entry: { transactionId: string } | null = null;
    let undo: { transactionId: string } | null = null;
    if (moved.length) {
      const gainAccount = await fxAccount(ctx.tenantId, 'gain');
      const memo = `${currency} valued at ${rate} on ${day}`;
      const rows = [];
      for (const l of moved) {
        const line = { amount: text(Math.abs(l.posted)), memo: `${memo}: ${l.number}`, brandId: l.brandId ?? undefined };
        const [dr, cr] = l.posted > 0 ? (['debit', 'credit'] as const) : (['credit', 'debit'] as const);
        rows.push({ ...line, accountId: await fxAccount(ctx.tenantId, l.side), side: dr }, { ...line, accountId: gainAccount, side: cr });
      }
      const key = childKey(input.operationKey, currency);
      entry = await postOperation({
        tenantId: ctx.tenantId, userId: ctx.userId, operationKey: key, kind: 'fx_revaluation', date: day,
        transaction: { accountingType: 'adjustment', direction: 'move_money', party: 'Exchange revaluation', description: memo, paymentMethod: 'Other', paymentAccountId: gainAccount, categorySource: 'fx_revaluation' },
        departmentRule: 'as_given', memo, lines: rows,
        audit: { action: 'CREATE', tableName: 'fx_revaluations', newValues: { month: input.month, currency, rate }, notes: memo },
      });
      undo = await reverseOperation({ tenantId: ctx.tenantId, userId: ctx.userId, operationKey: childKey(key, 'back'), transactionId: entry.transactionId, date: nextDay, reason: `Taken back on the first of the month: ${memo}` });
    }
    const [run] = await db().insert(fxRevaluations).values({ tenantId: ctx.tenantId, month: input.month, currency, rate, transactionId: entry?.transactionId ?? null, reversalTransactionId: undo?.transactionId ?? null, createdBy: ctx.userId }).returning({ id: fxRevaluations.id });
    await db().insert(fxRevaluationLines).values(lines.map((l) => ({ tenantId: ctx.tenantId, revaluationId: run!.id, documentId: l.documentId, side: l.side, fxOpen: text(l.foreign), carrying: text(l.carrying), value: text(l.value), difference: text(l.difference), posted: text(l.posted) })));
    await saveRate(ctx, { currency, date: day, rate });
    gain += lines.reduce((t, l) => t + l.posted, 0);
    documents += lines.length;
  }
  if (!documents) throw new Error(`${monthName(input.month)} is already valued at these rates.`);
  return { gain, documents };
}

export type GainLine = { id: string; date: string; document: string; documentId: string; documentType: string; party: string; currency: string; foreign: number; invoiceRate: string; rate: string; cash: number; carrying: number; gain: number };

/** Realised differences of payments that stand, newest first. */
export async function realisedGains(tenantId: string): Promise<GainLine[]> {
  const rows = (await db().execute(sql`
    SELECT s.id, t.date, d.document_number, d.id AS document_id, d.document_type, p.name AS party, d.currency, s.fx_amount, d.fx_rate, s.rate, s.cash_amount, s.carrying_amount, s.difference
      FROM fx_settlements s JOIN transactions t ON t.id = s.payment_transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
      JOIN business_documents d ON d.id = s.document_id JOIN parties p ON p.id = d.party_id
     WHERE s.tenant_id = ${tenantId}::uuid AND s.kind = 'payment' ORDER BY t.date DESC, s.created_at DESC`)) as unknown as { id: string; date: string; document_number: string; document_id: string; document_type: string; party: string; currency: string; fx_amount: string; fx_rate: string; rate: string; cash_amount: string; carrying_amount: string; difference: string }[];
  return rows.map((r) => ({ id: r.id, date: r.date, document: r.document_number, documentId: r.document_id, documentType: r.document_type, party: r.party, currency: r.currency, foreign: cents(r.fx_amount), invoiceRate: plain(r.fx_rate), rate: plain(r.rate), cash: cents(r.cash_amount), carrying: cents(r.carrying_amount), gain: cents(r.difference) }));
}

/** Undoing by hand would leave a run without its entry. */
export async function foreignReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const rows = (await db().execute(sql`SELECT 1 FROM fx_revaluations WHERE tenant_id = ${tenantId}::uuid AND ${transactionId}::uuid IN (transaction_id, reversal_transaction_id)`)) as unknown as unknown[];
  return rows.length ? 'This is a month-end exchange revaluation, already taken back on the next day. To change it, run the month again in Accounting → Foreign currency.' : null;
}
