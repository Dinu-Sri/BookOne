import 'server-only';
import { creditNoteSplit, deferralProblem, duePlan, firstDueMonth, shareAmount, unearned, type CreditMethod, type DueSchedule, type SpreadMethod } from '@bookone/accounting';
import { accounts, and, db, deferredRevenueReleases, deferredRevenueSchedules, eq, inArray, isNull, salesSettings, sql } from '@bookone/db';
import { postOperation, reverseOperation } from '@bookone/ledger-core';
import { monthEnd } from '@/lib/assets';
import { departmentsInUse } from '@/lib/departments';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/**
 * Income billed up front and earned month by month (docs/DEFERRED_REVENUE_DESIGN.md, golden rule IT-02). An invoice line earned over time
 * credits a liability; each month-end run moves its part to income. Guard G21 and checks CG-A14 and CG-A15 watch it.
 * Callers run inside withTenantContext; the actions add the permission checks.
 */

const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
const groupBy = <T>(items: readonly T[], key: (t: T) => string) => {
  const out = new Map<string, T[]>();
  for (const t of items) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
  return out;
};
const text = (c: number) => (c / 100).toFixed(2);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export type DeferredSettings = { accountCode: string | null; release: 'button' | 'auto'; method: SpreadMethod; credit: CreditMethod };

export async function deferredSettings(tenantId: string): Promise<DeferredSettings> {
  const [row] = await db()
    .select({ accountCode: salesSettings.deferredAccountCode, release: salesSettings.deferredRelease, method: salesSettings.deferredMethod, credit: salesSettings.deferredCredit })
    .from(salesSettings)
    .where(eq(salesSettings.tenantId, tenantId))
    .limit(1);
  return { accountCode: row?.accountCode ?? null, release: row?.release === 'auto' ? 'auto' : 'button', method: row?.method === 'by_day' ? 'by_day' : 'by_month', credit: row?.credit === 'pro_rata' ? 'pro_rata' : 'unearned_first' };
}

/** The company's liability account for unearned income: the one it chose, or 2420, made on first use. */
export async function ensureDeferralAccount(tenantId: string): Promise<{ id: string; code: string }> {
  const { accountCode } = await deferredSettings(tenantId);
  const codes = accountCode ? [accountCode] : Array.from({ length: 10 }, (_, i) => String(2420 + i));
  const found = await db()
    .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive, isGroup: accounts.isGroup })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), inArray(accounts.code, codes), isNull(accounts.voidedAt)));
  if (accountCode) {
    const a = found[0];
    if (!a || a.type !== 'liability' || a.isActive !== '1' || a.isGroup === '1') throw new Error(`The deferred revenue account ${accountCode} is not an active liability account. Choose another in Company → Sales settings.`);
    return a;
  }
  const own = found.find((a) => a.type === 'liability' && a.isActive === '1' && a.isGroup !== '1' && /^(deferred|unearned) (revenue|income)\b/i.test(a.name.trim()));
  if (own) return own;
  // The code may already be something else in this company's chart: take the next free one.
  const code = codes.find((c) => !found.some((a) => a.code === c));
  if (!code) throw new Error('Choose the deferred revenue account in Company → Sales settings.');
  const [made] = await db().insert(accounts).values({ tenantId, code, name: 'Deferred revenue', type: 'liability', normalSide: 'credit' }).returning({ id: accounts.id, code: accounts.code });
  return made!;
}

// ── Invoice lines ──

export type EarnOver = { firstMonth: string; months: number; method: SpreadMethod };
type InvoiceLine = { productType: string; earnOver?: { firstMonth: string; months: number; method?: SpreadMethod } | null; productMonths: number | null; net: number; description: string };

/** Documents whose lines remember how they are earned; only a posted invoice makes a schedule. */
export const earnedDocument = (type: string) => ['quotation', 'sales_order', 'sales_invoice'].includes(type);

/** How a line is earned. Left out: as its product says. Null: at once. Goods and lines worth nothing are never spread. */
export function earnOverOf(line: InvoiceLine, ctx: { documentType: string; issueDate: string; method: SpreadMethod }): EarnOver | null {
  if (!earnedDocument(ctx.documentType)) return null;
  const goods = ['physical', 'stocked'].includes(line.productType);
  if (line.earnOver) {
    if (goods) throw new Error(`${line.description} is goods. Only a service can be earned over time.`);
    const plan = { firstMonth: line.earnOver.firstMonth, months: line.earnOver.months, method: line.earnOver.method ?? ctx.method };
    const problem = deferralProblem({ ...plan, amount: cents(line.net) });
    if (problem) throw new Error(`${line.description}: ${problem}`);
    return plan;
  }
  if (line.earnOver === null || !line.productMonths || goods || ctx.documentType !== 'sales_invoice') return null;
  const plan = { firstMonth: ctx.issueDate.slice(0, 7), months: line.productMonths, method: ctx.method };
  return deferralProblem({ ...plan, amount: cents(line.net) }) ? null : plan;
}

type DeferredLine = { documentLineId: string; earnOver: EarnOver; incomeCode: string; departmentId?: string | null; entryDepartmentId?: string | null; net: number };

/** The schedules of a posted invoice. Together they are exactly what its entry credited to the account, shared by line (CG-A14). */
export async function recordSchedules(ctx: { tenantId: string; userId: string }, input: { documentId: string; partyId: string; account: { id: string; code: string }; entry: readonly { accountCode: string; side: string; amount: number; departmentId?: string | null }[]; lines: DeferredLine[] }): Promise<void> {
  const income = await db().select({ id: accounts.id, code: accounts.code, type: accounts.type, name: accounts.name }).from(accounts)
    .where(and(eq(accounts.tenantId, ctx.tenantId), inArray(accounts.code, [...new Set(input.lines.map((l) => l.incomeCode))]), isNull(accounts.voidedAt)));
  const groups = groupBy(input.lines, (l) => l.entryDepartmentId ?? '');
  for (const [department, lines] of groups) {
    const credited = input.entry.filter((e) => e.accountCode === input.account.code && e.side === 'credit' && (e.departmentId ?? '') === department).reduce((t, e) => t + cents(e.amount), 0);
    const parts = shareAmount(credited / 100, lines.map((l) => l.net));
    for (const [i, line] of lines.entries()) {
      const to = income.find((a) => a.code === line.incomeCode);
      if (!to || to.type !== 'revenue') throw new Error(`Income earned over time goes to an income account, not ${line.incomeCode}${to ? ` ${to.name}` : ''}.`);
      const problem = deferralProblem({ ...line.earnOver, amount: cents(parts[i]) });
      if (problem) throw new Error(problem);
      await db().insert(deferredRevenueSchedules).values({
        tenantId: ctx.tenantId, documentId: input.documentId, documentLineId: line.documentLineId, partyId: input.partyId, incomeAccountId: to.id, deferralAccountId: input.account.id,
        departmentId: line.departmentId ?? null, firstMonth: line.earnOver.firstMonth, months: line.earnOver.months, method: line.earnOver.method, amount: parts[i]!.toFixed(2), createdBy: ctx.userId,
      });
    }
  }
}

// ── The register ──

export type ScheduleState = 'earning' | 'earned' | 'cancelled' | 'reversed';
export type Release = { id: string; kind: 'release' | 'credit'; month: string; runMonth: string; amount: number; transactionId: string; live: boolean; creditNote: string | null };
export type Schedule = DueSchedule & {
  id: string;
  documentId: string;
  documentLineId: string;
  invoice: string;
  issueDate: string;
  customer: string;
  description: string;
  income: { id: string; code: string; name: string };
  deferral: { id: string; code: string; name: string };
  departmentId: string | null;
  brandId: string | null;
  locationId: string | null;
  /** What is left to earn, in cents. */
  left: number;
  state: ScheduleState;
  history: Release[];
};

type ScheduleRow = {
  id: string; document_id: string; document_line_id: string; document_number: string; issue_date: string; customer: string; description: string; first_month: string; months: number; method: string; amount: string;
  income_id: string; income_code: string; income_name: string; deferral_id: string; deferral_code: string; deferral_name: string; department_id: string | null; brand_id: string | null; location_id: string | null; reversed: boolean;
};

/** Every schedule, or those of one document; amounts in cents. */
export async function schedules(tenantId: string, only: { documentId?: string; scheduleId?: string } = {}): Promise<Schedule[]> {
  const rows = (await db().execute(sql`
    SELECT s.id, s.document_id, s.document_line_id, d.document_number, d.issue_date, p.name AS customer, l.description, s.first_month, s.months, s.method, s.amount,
           i.id AS income_id, i.code AS income_code, i.name AS income_name, a.id AS deferral_id, a.code AS deferral_code, a.name AS deferral_name,
           s.department_id, d.brand_id, d.location_id, (s.reversal_transaction_id IS NOT NULL) AS reversed
      FROM deferred_revenue_schedules s
      JOIN business_documents d ON d.id = s.document_id
      JOIN business_document_lines l ON l.id = s.document_line_id
      JOIN parties p ON p.id = s.party_id
      JOIN accounts i ON i.id = s.income_account_id
      JOIN accounts a ON a.id = s.deferral_account_id
     WHERE s.tenant_id = ${tenantId}::uuid
       ${only.documentId ? sql`AND s.document_id = ${only.documentId}::uuid` : sql``}
       ${only.scheduleId ? sql`AND s.id = ${only.scheduleId}::uuid` : sql``}
     ORDER BY d.issue_date DESC, d.document_number DESC, s.created_at, s.id`)) as unknown as ScheduleRow[];
  if (!rows.length) return [];
  const releases = (await db().execute(sql`
    SELECT r.id, r.schedule_id, r.kind, r.month, r.run_month, r.amount, r.transaction_id, r.is_live, d.document_number AS credit_note
      FROM deferred_revenue_releases r LEFT JOIN business_documents d ON d.id = r.credit_document_id
     WHERE r.tenant_id = ${tenantId}::uuid AND r.schedule_id IN (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)})
     ORDER BY r.created_at, r.month`)) as unknown as { id: string; schedule_id: string; kind: 'release' | 'credit'; month: string; run_month: string; amount: string; transaction_id: string; is_live: boolean; credit_note: string | null }[];
  const bySchedule = groupBy(releases, (r) => r.schedule_id);
  return rows.map((r) => {
    const history = (bySchedule.get(r.id) ?? []).map((x): Release => ({ id: x.id, kind: x.kind, month: x.month, runMonth: x.run_month, amount: cents(x.amount), transactionId: x.transaction_id, live: x.is_live, creditNote: x.credit_note }));
    const live = history.filter((h) => h.live);
    const plan: DueSchedule = {
      firstMonth: r.first_month, months: Number(r.months), method: r.method as SpreadMethod, amount: cents(r.amount), invoiceMonth: r.issue_date.slice(0, 7),
      credited: live.filter((h) => h.kind === 'credit').reduce((t, h) => t + h.amount, 0),
      released: live.filter((h) => h.kind === 'release').map((h) => ({ month: h.month, amount: h.amount })),
    };
    const left = r.reversed ? 0 : unearned(plan);
    return {
      ...plan, id: r.id, documentId: r.document_id, documentLineId: r.document_line_id, invoice: r.document_number, issueDate: r.issue_date, customer: r.customer, description: r.description,
      income: { id: r.income_id, code: r.income_code, name: r.income_name }, deferral: { id: r.deferral_id, code: r.deferral_code, name: r.deferral_name },
      departmentId: r.department_id, brandId: r.brand_id, locationId: r.location_id, left, history,
      state: r.reversed ? 'reversed' : left > 0 ? 'earning' : plan.credited === plan.amount ? 'cancelled' : 'earned',
    };
  });
}

const earning = (all: Schedule[]) => all.filter((s) => s.state === 'earning');

export type ReleaseLine = { scheduleId: string; invoice: string; customer: string; description: string; month: string; amount: number; income: string };
export type ReleaseView = { month: string | null; ready: boolean; lines: ReleaseLine[]; total: number };

/** The next run: its month, whether that month has ended, and what it releases. */
export function nextRelease(all: Schedule[], today = sriLankaToday()): ReleaseView {
  const live = earning(all);
  const month = firstDueMonth(live);
  const lines = month ? (duePlan(live, month) ?? []).map((l) => ({ scheduleId: l.schedule.id, invoice: l.schedule.invoice, customer: l.schedule.customer, description: l.schedule.description, month: l.month, amount: l.amount, income: `${l.schedule.income.code} ${l.schedule.income.name}` })) : [];
  return { month, ready: Boolean(month && monthEnd(month) <= today), lines, total: lines.reduce((t, l) => t + l.amount, 0) };
}

/** The first month up to this one with revenue still to release; closing it waits for that (CG-A15). */
export async function releaseDue(tenantId: string, upTo: string): Promise<string | null> {
  const month = firstDueMonth(earning(await schedules(tenantId)));
  return month && month <= upTo ? month : null;
}

const lockRuns = (tenantId: string) => db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`deferred-run:${tenantId}`}))`);

/** One entry for the month: Dr deferred revenue, Cr income, a pair for each line, with the brand, place and department of its invoice. */
export async function releaseMonthFor(ctx: { tenantId: string; userId: string }, input: { month: string; operationKey: string }): Promise<{ transactionId: string; total: number; lines: number }> {
  if (!MONTH.test(input.month)) throw new Error('Choose the month.');
  if (monthEnd(input.month) > sriLankaToday()) throw new Error(`${monthName(input.month)} has not ended yet. Release its revenue on its last day or later.`);
  await lockRuns(ctx.tenantId);
  const live = earning(await schedules(ctx.tenantId));
  const plan = duePlan(live, input.month);
  if (!plan) throw new Error(`Release revenue for ${monthName(firstDueMonth(live)!)} first; months are posted in order.`);
  if (!plan.length) throw new Error(`Nothing to release for ${monthName(input.month)}.`);
  const total = plan.reduce((t, l) => t + l.amount, 0);
  // An archived department takes no new entries (guard G32): its income shows without one.
  const inUse = await departmentsInUse(ctx.tenantId, plan.map((l) => l.schedule.departmentId));
  const memo = `Revenue earned in ${monthName(input.month)}`;
  const posted = await postOperation({
    tenantId: ctx.tenantId, userId: ctx.userId, operationKey: input.operationKey, kind: 'deferred_revenue', date: monthEnd(input.month),
    transaction: { accountingType: 'adjustment', direction: 'move_money', party: 'Deferred revenue', description: memo, amount: text(total), paymentMethod: 'Other', paymentAccountId: plan[0]!.schedule.deferral.id, categorySource: 'deferred_revenue' },
    // Each line keeps the department of its invoice; the person who runs the month has no part in it.
    departmentRule: 'as_given',
    memo,
    lines: plan.flatMap(({ schedule: s, month, amount }) => {
      const line = { amount: text(amount), memo: `Revenue for ${monthName(month)}: ${s.invoice}`, brandId: s.brandId ?? undefined, locationId: s.locationId ?? undefined };
      return [
        { ...line, accountId: s.deferral.id, side: 'debit' as const },
        { ...line, accountId: s.income.id, side: 'credit' as const, departmentId: s.departmentId && inUse.has(s.departmentId) ? s.departmentId : undefined },
      ];
    }),
    audit: { action: 'CREATE', tableName: 'deferred_revenue_releases', newValues: { month: input.month, total: text(total), lines: plan.length }, notes: memo },
  });
  for (const { schedule, month, amount } of plan) {
    await db().insert(deferredRevenueReleases).values({ tenantId: ctx.tenantId, scheduleId: schedule.id, kind: 'release', month, runMonth: input.month, amount: text(amount), transactionId: posted.transactionId, createdBy: ctx.userId });
  }
  return { transactionId: posted.transactionId, total, lines: plan.length };
}

export type ReleaseRun = { transactionId: string; month: string; amount: number; lines: number; postedOn: string; undone: boolean; canUndo: boolean };

/** The runs, newest first. Only a run whose schedules were not released since can be undone. */
export async function releaseRuns(tenantId: string): Promise<ReleaseRun[]> {
  const rows = (await db().execute(sql`
    SELECT r.transaction_id, r.run_month, sum(r.amount) AS amount, count(*)::int AS lines, bool_and(NOT r.is_live) AS undone, to_char(min(r.created_at) AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD') AS posted_on,
           NOT EXISTS (SELECT 1 FROM deferred_revenue_releases o JOIN deferred_revenue_releases n ON n.schedule_id = o.schedule_id AND n.is_live AND n.transaction_id <> o.transaction_id AND n.created_at > o.created_at
                        WHERE o.transaction_id = r.transaction_id) AS newest
      FROM deferred_revenue_releases r
     WHERE r.tenant_id = ${tenantId}::uuid AND r.kind = 'release'
     GROUP BY r.transaction_id, r.run_month ORDER BY min(r.created_at) DESC`)) as unknown as { transaction_id: string; run_month: string; amount: string; lines: number; undone: boolean; posted_on: string; newest: boolean }[];
  return rows.map((r) => ({ transactionId: r.transaction_id, month: r.run_month, amount: cents(r.amount), lines: r.lines, postedOn: r.posted_on, undone: r.undone, canUndo: !r.undone && r.newest }));
}

/** Takes a run back with a mirror entry on the same day, so the month can be released again. */
export async function undoReleaseFor(ctx: { tenantId: string; userId: string }, input: { transactionId: string; reason: string; operationKey: string }): Promise<void> {
  if (!input.reason.trim()) throw new Error('Say why the release is undone.');
  await lockRuns(ctx.tenantId);
  const run = (await releaseRuns(ctx.tenantId)).find((r) => r.transactionId === input.transactionId);
  if (!run || run.undone) throw new Error('This release is already undone.');
  if (!run.canUndo) throw new Error('Something was released or credited after this. Undo the newest release first.');
  const reversal = await reverseOperation({ tenantId: ctx.tenantId, userId: ctx.userId, operationKey: input.operationKey, transactionId: run.transactionId, date: monthEnd(run.month), reason: input.reason.trim().slice(0, 500) });
  await db().update(deferredRevenueReleases).set({ isLive: false, reversalTransactionId: reversal.transactionId })
    .where(and(eq(deferredRevenueReleases.tenantId, ctx.tenantId), eq(deferredRevenueReleases.transactionId, run.transactionId), eq(deferredRevenueReleases.isLive, true)));
}

// ── Credit notes ──

export type CreditPart = { scheduleId: string; departmentId: string | null; deferralCode: string; cents: number };
type ReturnLine = { key: string; quantity: number; net: number; departmentId?: string | null };

/**
 * What a credit note takes from the promise. `debits` is what its entry puts on sales returns for each department ('' for none); each line's
 * part is its share. A line returned in full takes all that is left of its schedule, so no cent stays behind.
 */
export async function planCredit(tenantId: string, input: { sourceDocumentId: string; issueDate: string; lines: ReturnLine[]; sold: { documentLineId: string; key: string; quantity: number; returnedBefore: number }[]; debits: Map<string, number> }): Promise<CreditPart[]> {
  const live = (await schedules(tenantId, { documentId: input.sourceDocumentId })).filter((s) => s.state !== 'reversed');
  if (!live.length) return [];
  await lockRuns(tenantId);
  const due = firstDueMonth(earning(live));
  if (due && due < input.issueDate.slice(0, 7)) throw new Error(`Release the revenue of ${monthName(due)} first (Sales → Deferred revenue); then this credit note takes back only what is not earned.`);
  const { credit: method } = await deferredSettings(tenantId);
  const out: CreditPart[] = [];
  for (const [department, lines] of groupBy(input.lines, (l) => l.departmentId ?? '')) {
    const debit = input.debits.get(department) ?? 0;
    const shares = shareAmount(debit, lines.map((l) => l.net)).map(cents);
    let room = cents(debit);
    for (const [i, line] of lines.entries()) {
      const sold = input.sold.filter((x) => x.key === line.key);
      let amount = shares[i]!;
      const full = sold.reduce((t, x) => t + x.quantity, 0) - (sold[0]?.returnedBefore ?? 0) - line.quantity < 0.0001;
      for (const x of sold) {
        const s = live.find((l) => l.documentLineId === x.documentLineId);
        if (!s) continue;
        const open = s.amount - s.credited;
        const credit = Math.min(full && sold.length === 1 ? open : amount, open, room);
        if (credit <= 0) continue;
        const split = creditNoteSplit(s, credit, method);
        amount -= credit;
        room -= credit;
        if (split.unearned > 0) out.push({ scheduleId: s.id, departmentId: department || null, deferralCode: s.deferral.code, cents: split.unearned });
      }
    }
  }
  return out;
}

export async function recordCredit(ctx: { tenantId: string; userId: string }, input: { parts: CreditPart[]; issueDate: string; transactionId: string; creditDocumentId: string }): Promise<void> {
  const month = input.issueDate.slice(0, 7);
  for (const p of input.parts) {
    await db().insert(deferredRevenueReleases).values({ tenantId: ctx.tenantId, scheduleId: p.scheduleId, kind: 'credit', month, runMonth: month, amount: text(p.cents), transactionId: input.transactionId, creditDocumentId: input.creditDocumentId, createdBy: ctx.userId });
  }
}

// ── Undo from Accounting → Transactions ──

export async function deferredReversalProblem(tenantId: string, transactionId: string): Promise<string | null> {
  const [own] = (await db().execute(sql`SELECT kind FROM deferred_revenue_releases WHERE tenant_id = ${tenantId}::uuid AND transaction_id = ${transactionId}::uuid AND is_live LIMIT 1`)) as unknown as { kind: string }[];
  if (own) return own.kind === 'credit' ? 'This credit note took back revenue that was not earned yet, so it cannot be undone. Enter a new invoice instead.' : 'This is released revenue. Undo it in Sales → Deferred revenue.';
  const [released] = (await db().execute(sql`
    SELECT 1 FROM deferred_revenue_schedules s JOIN business_documents d ON d.id = s.document_id JOIN deferred_revenue_releases r ON r.schedule_id = s.id AND r.is_live
     WHERE s.tenant_id = ${tenantId}::uuid AND d.transaction_id = ${transactionId}::uuid LIMIT 1`)) as unknown as unknown[];
  return released ? 'Revenue of this invoice is already released or credited. Issue a credit note, or undo the releases in Sales → Deferred revenue first.' : null;
}

/** The schedules of an invoice that was undone end with it. */
export async function markDeferredReversed(tenantId: string, transactionId: string, reversalTransactionId: string): Promise<void> {
  await db().execute(sql`
    UPDATE deferred_revenue_schedules s SET reversal_transaction_id = ${reversalTransactionId}::uuid FROM business_documents d
     WHERE d.id = s.document_id AND s.tenant_id = ${tenantId}::uuid AND d.transaction_id = ${transactionId}::uuid AND s.reversal_transaction_id IS NULL`);
}
