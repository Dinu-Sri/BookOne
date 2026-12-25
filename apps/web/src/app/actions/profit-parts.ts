'use server';

import { categoryOf, comparativeRange, slfrs18ProfitOrLoss, splitProfitOrLoss, type SplitStatement } from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { db, departmentSettings, eq, withTenantContext } from '@bookone/db';
import { assertPermission } from '@/lib/access';
import { currentDimensionScope } from '@/lib/dimension-scope';
import { normalizePeriodToken, resolvePeriodBounds } from '@/lib/period-range';
import { periodProfit } from '@/lib/period-profit';
import { companyParts, profitRows } from '@/lib/profit-parts';
import { layoutOf, readStatementSettings } from '@/lib/statement-settings';
import { PART_WORDS, isFiltered, type Part, type PartFilter, type PartOptions } from '@/lib/report-parts';

export type ReportParts = {
  options: PartOptions;
  /** Departments show once a company tracks them, or has posted with them. */
  tracksDepartments: boolean;
  hasSubDepartments: boolean;
};

/** The brands, locations and departments a report can be filtered by. */
export async function getReportParts(): Promise<ReportParts> {
  await assertPermission('accounting.reports.read', 'read');
  const user = await requireTenantContext();
  const scope = await currentDimensionScope();
  return withTenantContext(user.tenantId, async () => {
    const parts = await companyParts(user.tenantId, scope);
    const [settings] = await db().select({ mode: departmentSettings.mode }).from(departmentSettings).where(eq(departmentSettings.tenantId, user.tenantId));
    return {
      options: parts.options,
      tracksDepartments: (!!settings && settings.mode !== 'off') || parts.options.department.length > 0,
      hasSubDepartments: parts.parentOf.size > 0,
    };
  });
}

export type ProfitSplit = SplitStatement & { compareProfit: number | null };

/** Profit or loss with a column for each location, brand or department. */
export async function getProfitSplit(input: { period?: string | null; by: Part; filter: PartFilter; rolledUp?: boolean }): Promise<ProfitSplit> {
  await assertPermission('accounting.reports.read', 'read');
  const user = await requireTenantContext();
  const scope = await currentDimensionScope();
  const bounds = resolvePeriodBounds(normalizePeriodToken(input.period || 'this_fy'));
  return withTenantContext(user.tenantId, async () => {
    const parts = await companyParts(user.tenantId, scope);
    const base = { tenantId: user.tenantId, filter: input.filter, scope, parts };
    const cmp = comparativeRange(bounds.from, bounds.to);
    const [rows, before] = await Promise.all([
      profitRows({ ...base, from: bounds.from, to: bounds.to, by: input.by, rolledUp: input.rolledUp }),
      cmp ? profitRows({ ...base, from: cmp.from, to: cmp.to, by: null }) : Promise.resolve(null),
    ]);
    // The whole company, read its own way: only when the reader sees all of it.
    const limited = !!scope.locationIds?.length || !!scope.brandIds?.length || isFiltered(input.filter);
    const ledgerProfit = limited ? null : await periodProfit(user.tenantId, bounds.from, bounds.to);
    const discontinued = rows.some((r) => categoryOf(r) === 'discontinued');
    const statement = layoutOf(await readStatementSettings(user.tenantId), bounds.to) === 'slfrs18' ? (a: Parameters<typeof slfrs18ProfitOrLoss>[0]) => slfrs18ProfitOrLoss(a, null, discontinued) : undefined;
    const split = splitProfitOrLoss({ rows, known: parts.options[input.by], emptyLabel: PART_WORDS[input.by].none, ledgerProfit, statement });
    return { ...split, compareProfit: before ? before.reduce((s, r) => s + r.credit - r.debit, 0) : null };
  });
}
