import { accounts, and, db, eq, gte, inArray, isNull, journalEntries, journalLines, lte, sql } from '@bookone/db';

/** Income less expenses straight from the ledger, without looking at any brand, location or department. The reports by part must agree with it. */
export async function periodProfit(tenantId: string, from: string | null, to: string | null): Promise<number> {
  const [row] = await db()
    .select({ profit: sql<string>`COALESCE(SUM(CASE WHEN ${journalLines.side} = 'credit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END), 0)` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(
      and(
        eq(journalLines.tenantId, tenantId),
        isNull(journalLines.voidedAt),
        isNull(journalEntries.voidedAt),
        inArray(accounts.type, ['revenue', 'income', 'expense']),
        from ? gte(journalEntries.entryDate, from) : undefined,
        to ? lte(journalEntries.entryDate, to) : undefined,
      ),
    );
  return Number(row?.profit ?? 0);
}
