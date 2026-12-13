import { journalEntries, journalLines, sql, transactions } from '@bookone/db';

/**
 * What a BookOne entry moved on one bank account, read from its posted journal lines (debits in, credits out); NULL when no
 * line of it touches that account. Select it beside `transactions` columns.
 *
 * The reconciliation used to sign entries from transactions.direction, which is not a bank movement for every kind of entry:
 * a dishonoured cheque is an invoice_bill row marked money_in against the bank, while its ledger credits the bank. The ledger
 * is also what the workbench's BookOne balance reads, so both now agree (CoreGuard CG-L15).
 */
export function bankLedgerNet(bankAccountId: string) {
  return sql<string | null>`(SELECT SUM(CASE WHEN ${journalLines.side} = 'debit' THEN ${journalLines.amount} ELSE -${journalLines.amount} END)
    FROM ${journalEntries} JOIN ${journalLines} ON ${journalLines.journalEntryId} = ${journalEntries.id}
   WHERE ${journalEntries.transactionId} = ${transactions.id} AND ${journalLines.accountId} = ${bankAccountId}
     AND ${journalEntries.voidedAt} IS NULL AND ${journalLines.voidedAt} IS NULL)`;
}

/**
 * An entry's amount as the bank sees it: the ledger's movement when the entry's lines touch the bank, otherwise the old reading
 * from its direction (`fromDirection`, null when it does not touch the bank).
 */
export function signedBankAmount(ledgerNet: string | number | null | undefined, fromDirection: number | null): number | null {
  if (ledgerNet === null || ledgerNet === undefined) return fromDirection;
  const n = Number(ledgerNet);
  if (!Number.isFinite(n)) return fromDirection;
  return Math.round(n * 100) / 100;
}
