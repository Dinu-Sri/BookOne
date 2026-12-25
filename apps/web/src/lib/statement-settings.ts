import { ACCOUNTING_STANDARDS, layoutFor, proposeCategory, type AccountingStandard, type StatementCategory, type StatementLayout } from '@bookone/accounting';
import { accounts, and, asc, auditLog, db, eq, financialYears, inArray, isNull, statementSettings } from '@bookone/db';
import { sriLankaToday } from '@/lib/sri-lanka-day';

/** Company → Accounting standard (docs/SLFRS18_PRESENTATION_DESIGN.md): reads and writes, inside the company's context. Presentation only. */
export type StatementSettings = {
  standard: AccountingStandard;
  earlyFrom: string | null;
  financeBusiness: boolean;
  years: { startDate: string; endDate: string }[];
};
export type CategoryRow = { id: string; code: string; name: string; type: 'revenue' | 'expense'; saved: StatementCategory | null; proposed: StatementCategory; sure: boolean };
type Who = { tenantId: string; userId: string };

export async function readStatementSettings(tenantId: string): Promise<StatementSettings> {
  const [[row], years] = await Promise.all([
    db().select().from(statementSettings).where(eq(statementSettings.tenantId, tenantId)),
    db().select({ startDate: financialYears.startDate, endDate: financialYears.endDate }).from(financialYears)
      .where(and(eq(financialYears.tenantId, tenantId), isNull(financialYears.voidedAt))).orderBy(asc(financialYears.startDate)),
  ]);
  const standard = ACCOUNTING_STANDARDS.find((x) => x === row?.standard) ?? 'slfrs_sme';
  return { standard, earlyFrom: row?.earlyFrom ?? null, financeBusiness: row?.financeBusiness ?? false, years };
}

/** The layout of a period. A period without an end ends today. */
export const layoutOf = (s: StatementSettings, periodEnd: string | null): StatementLayout =>
  layoutFor({ standard: s.standard, periodEnd: periodEnd ?? sriLankaToday(), years: s.years, early: s.earlyFrom, financeBusiness: s.financeBusiness });

export async function categoryRows(tenantId: string): Promise<CategoryRow[]> {
  const rows = await db().select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, saved: accounts.statementCategory })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), isNull(accounts.voidedAt), eq(accounts.isGroup, '0'), inArray(accounts.type, ['revenue', 'expense'])))
    .orderBy(asc(accounts.code));
  return rows.map((a) => {
    const { category, sure } = proposeCategory(a)!;
    return { id: a.id, code: a.code, name: a.name, type: a.type as CategoryRow['type'], saved: a.saved as StatementCategory | null, proposed: category, sure };
  });
}

const audit = (who: Who, tableName: string, recordId: string, newValues: unknown, notes: string) =>
  db().insert(auditLog).values({ ...who, action: 'UPDATE', tableName, recordId, newValues, notes });

export async function saveStatementSettings(who: Who, input: { standard: AccountingStandard; earlyFrom: string | null; financeBusiness: boolean }): Promise<void> {
  // Only full SLFRS has a layout to begin early with, or rules for lenders that BookOne does not present.
  const full = input.standard === 'slfrs';
  const financeBusiness = full && input.financeBusiness;
  const values = { standard: input.standard, financeBusiness, earlyFrom: full && !financeBusiness ? input.earlyFrom : null, updatedBy: who.userId, updatedAt: new Date() };
  await db().insert(statementSettings).values({ tenantId: who.tenantId, ...values }).onConflictDoUpdate({ target: statementSettings.tenantId, set: values });
  await audit(who, 'statement_settings', who.tenantId, values, 'Changed the accounting standard of the statements.');
}

export async function saveCategory(who: Who, id: string, category: StatementCategory): Promise<void> {
  const [row] = await db().update(accounts).set({ statementCategory: category, updatedAt: new Date() })
    .where(and(eq(accounts.tenantId, who.tenantId), eq(accounts.id, id), isNull(accounts.voidedAt), inArray(accounts.type, ['revenue', 'expense']))).returning({ id: accounts.id });
  if (!row) throw new Error('Choose an income or expense account.');
  await audit(who, 'accounts', id, { statementCategory: category }, 'Confirmed the category of an account.');
}

/** Confirms what BookOne is sure about. The others stay for a person to look at one by one. */
export async function confirmSureCategories(who: Who): Promise<number> {
  const open = (await categoryRows(who.tenantId)).filter((r) => !r.saved && r.sure);
  for (const r of open) await saveCategory(who, r.id, r.proposed);
  return open.length;
}
