'use server';

import {
  comparativeRange,
  profitFrom,
  reconcileLayouts,
  standardWords,
  statementOfChangesInEquity,
  statementsFor,
  isCashAccount,
  type CashJournalLine,
  type Statement,
  type StatementAccount,
  type StatementLayout,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import {
  accounts,
  and,
  companyProfiles,
  db,
  eq,
  gte,
  isNull,
  journalEntries,
  journalLines,
  lte,
  sql,
  taxProfiles,
  withTenantContext,
} from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { currentDimensionScope } from '@/lib/dimension-scope';
import { normalizePeriodToken, resolvePeriodBounds } from '@/lib/period-range';
import { companyParts, profitRows } from '@/lib/profit-parts';
import { layoutOf, readStatementSettings } from '@/lib/statement-settings';
import { filterWords, isFiltered, type PartFilter } from '@/lib/report-parts';

export type FinancialStatementsPack = {
  company: { name: string; address: string; registration: string; tin: string };
  period: { token: string; label: string; from: string | null; to: string | null };
  compare: { from: string; to: string; label: string } | null;
  currency: 'LKR';
  generatedAt: string;
  layout: StatementLayout;
  /** The standard the statements follow: short for a heading, full for the notes. */
  standard: { short: string; full: string };
  /** SLFRS 18's first year only: last year in both layouts, line by line. */
  restated: ReturnType<typeof reconcileLayouts> | null;
  profitOrLoss: Statement;
  /** What the profit or loss is limited to ("Kandy shop"); empty for the whole company. The other statements are always the whole company's. */
  onlyFor: string;
  financialPosition: Statement;
  cashFlows: Statement;
  changesInEquity: Statement;
  /** Small series for charts: profit or loss headline figures. */
  headline: {
    revenue: number;
    grossProfit: number;
    profit: number;
    totalAssets: number;
    totalLiabilities: number;
    equity: number;
    cash: number;
    revenueCompare: number | null;
    profitCompare: number | null;
  };
};

function dayBefore(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function longDate(iso: string | null) {
  if (!iso) return '';
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Account debit and credit totals for posted journals between from and to (either may be open). */
async function accountTotals(tenantId: string, from: string | null, to: string | null): Promise<StatementAccount[]> {
  const join = [eq(journalEntries.id, journalLines.journalEntryId), isNull(journalEntries.voidedAt)];
  if (from) join.push(gte(journalEntries.entryDate, from));
  if (to) join.push(lte(journalEntries.entryDate, to));
  const rows = await db()
    .select({
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      subtype: accounts.subtype,
      controlRole: accounts.controlRole,
      liquidity: accounts.liquidity,
      cashFlowClass: accounts.cashFlowClass,
      statementCategory: accounts.statementCategory,
      isGroup: accounts.isGroup,
      debit: sql<string>`COALESCE(SUM(CASE WHEN ${journalEntries.id} IS NOT NULL AND ${journalLines.side} = 'debit' THEN ${journalLines.amount}::numeric ELSE 0 END), 0)`,
      credit: sql<string>`COALESCE(SUM(CASE WHEN ${journalEntries.id} IS NOT NULL AND ${journalLines.side} = 'credit' THEN ${journalLines.amount}::numeric ELSE 0 END), 0)`,
    })
    .from(accounts)
    .leftJoin(journalLines, eq(journalLines.accountId, accounts.id))
    .leftJoin(journalEntries, and(...join))
    .where(and(eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt)))
    .groupBy(accounts.id);
  return rows.map((r) => ({
    code: r.code,
    name: r.name,
    type: r.type,
    subtype: r.subtype,
    controlRole: r.controlRole,
    liquidity: r.liquidity,
    cashFlowClass: r.cashFlowClass,
    statementCategory: r.statementCategory,
    isGroup: r.isGroup === '1',
    debit: Number(r.debit) || 0,
    credit: Number(r.credit) || 0,
  }));
}

/** Every line of every posted journal in the window, with its account (for the cash flow statement). */
async function journalLinesIn(tenantId: string, from: string | null, to: string | null): Promise<CashJournalLine[]> {
  const where = [eq(journalEntries.tenantId, tenantId), isNull(journalEntries.voidedAt)];
  if (from) where.push(gte(journalEntries.entryDate, from));
  if (to) where.push(lte(journalEntries.entryDate, to));
  const rows = await db()
    .select({
      entryId: journalEntries.id,
      side: journalLines.side,
      amount: journalLines.amount,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      subtype: accounts.subtype,
      controlRole: accounts.controlRole,
      liquidity: accounts.liquidity,
      cashFlowClass: accounts.cashFlowClass,
      statementCategory: accounts.statementCategory,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(...where));
  return rows.map((r) => ({
    entryId: r.entryId,
    side: r.side === 'credit' ? 'credit' : 'debit',
    amount: Number(r.amount) || 0,
    account: {
      code: r.code,
      name: r.name,
      type: r.type,
      subtype: r.subtype,
      controlRole: r.controlRole,
      liquidity: r.liquidity,
      cashFlowClass: r.cashFlowClass,
      statementCategory: r.statementCategory,
    },
  }));
}

function cashBalance(accs: StatementAccount[]) {
  return Math.round(accs.filter((a) => !a.isGroup && isCashAccount(a)).reduce((s, a) => s + (a.debit - a.credit), 0) * 100) / 100;
}

/**
 * The four primary statements for a period, with the comparative period, in the
 * layout of the company's accounting standard (Company → Accounting standard). Read-only; needs Reports read access.
 * `only` limits the profit or loss to a location, brand or department.
 */
export async function getFinancialStatements(periodInput?: string | null, only?: PartFilter): Promise<FinancialStatementsPack> {
  await assertPermission('accounting.reports.read', 'read');
  const user = await requireTenantContext();
  const token = normalizePeriodToken(periodInput || 'this_fy');
  const bounds = resolvePeriodBounds(token);
  const cmp = comparativeRange(bounds.from, bounds.to);

  return withTenantContext(user.tenantId, async () => {
    const [periodAcc, closingAcc, openingAcc, lines, cmpPeriodAcc, cmpClosingAcc, cmpOpeningAcc, cmpLines, companyRows, taxRows, settings] =
      await Promise.all([
        accountTotals(user.tenantId, bounds.from, bounds.to),
        accountTotals(user.tenantId, null, bounds.to),
        bounds.from ? accountTotals(user.tenantId, null, dayBefore(bounds.from)) : Promise.resolve([] as StatementAccount[]),
        journalLinesIn(user.tenantId, bounds.from, bounds.to),
        cmp ? accountTotals(user.tenantId, cmp.from, cmp.to) : Promise.resolve(null),
        cmp ? accountTotals(user.tenantId, null, cmp.to) : Promise.resolve(null),
        cmp ? accountTotals(user.tenantId, null, dayBefore(cmp.from)) : Promise.resolve(null),
        cmp ? journalLinesIn(user.tenantId, cmp.from, cmp.to) : Promise.resolve(null),
        db().select().from(companyProfiles).where(eq(companyProfiles.tenantId, user.tenantId)).limit(1),
        db().select().from(taxProfiles).where(eq(taxProfiles.tenantId, user.tenantId)).limit(1),
        readStatementSettings(user.tenantId),
      ]);

    const layout = layoutOf(settings, bounds.to);
    const build = statementsFor(layout);
    const company = build.profitOrLoss(periodAcc, cmpPeriodAcc);
    let profitOrLoss = company;
    let onlyFor = '';
    if (only && isFiltered(only)) {
      const scope = await currentDimensionScope();
      const parts = await companyParts(user.tenantId, scope);
      const rows = (from: string | null, to: string | null) => profitRows({ tenantId: user.tenantId, from, to, by: null, filter: only, scope, parts });
      profitOrLoss = build.profitOrLoss(await rows(bounds.from, bounds.to), cmp ? await rows(cmp.from, cmp.to) : null);
      onlyFor = filterWords(only, parts.options);
    }
    const financialPosition = build.financialPosition(closingAcc, cmpClosingAcc);
    const cashFlows = build.cashFlows({
      lines,
      openingCash: cashBalance(openingAcc),
      closingCash: cashBalance(closingAcc),
      compare:
        cmp && cmpLines && cmpOpeningAcc && cmpClosingAcc
          ? { lines: cmpLines, openingCash: cashBalance(cmpOpeningAcc), closingCash: cashBalance(cmpClosingAcc) }
          : null,
    });
    const changesInEquity = statementOfChangesInEquity({
      opening: openingAcc,
      closing: closingAcc,
      periodProfit: profitFrom(periodAcc.filter((a) => !a.isGroup)),
    });

    const pick = (s: Statement, key: string) => s.lines.find((l) => l.key === key);
    const profile = companyRows[0];
    return {
      company: {
        name: profile?.legalName || profile?.tradingName || 'Company',
        address: [profile?.addressLine1, profile?.addressLine2, profile?.city].filter(Boolean).join(', '),
        registration: profile?.registrationNumber ?? '',
        tin: taxRows[0]?.tin ?? '',
      },
      period: { token, label: bounds.label, from: bounds.from, to: bounds.to },
      compare: cmp ? { ...cmp, label: `${longDate(cmp.from)} – ${longDate(cmp.to)}` } : null,
      currency: 'LKR',
      generatedAt: new Date().toISOString(),
      layout,
      standard: standardWords(settings.standard, layout),
      restated:
        layout === 'slfrs18' && cmp && layoutOf(settings, cmp.to) === 'classic' && cmpPeriodAcc?.some((a) => ['revenue', 'expense'].includes(a.type) && (a.debit || a.credit))
          ? reconcileLayouts(cmpPeriodAcc)
          : null,
      profitOrLoss,
      onlyFor,
      financialPosition,
      cashFlows,
      changesInEquity,
      headline: {
        revenue: pick(company, 'revenue')?.amount ?? 0,
        grossProfit: pick(company, 'gross_profit')?.amount ?? 0,
        profit: pick(company, 'profit_for_period')?.amount ?? 0,
        totalAssets: pick(financialPosition, 'total_assets')?.amount ?? 0,
        totalLiabilities: pick(financialPosition, 'total_liabilities')?.amount ?? 0,
        equity: pick(financialPosition, 'total_equity')?.amount ?? 0,
        cash: cashBalance(closingAcc),
        revenueCompare: pick(company, 'revenue')?.compare ?? null,
        profitCompare: pick(company, 'profit_for_period')?.compare ?? null,
      },
    };
  });
}
