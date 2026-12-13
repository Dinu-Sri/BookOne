import { sql } from '@bookone/db';

/**
 * What a BookOne entry moved on one bank account, read from its posted journal lines (debits in, credits out); NULL when no
 * line of it touches that account. Select it beside `transactions` columns.
 *
 * The reconciliation used to sign entries from transactions.direction, which is not a bank movement for every kind of entry:
 * a dishonoured cheque is an invoice_bill row marked money_in against the bank, while its ledger credits the bank. The ledger
 * is also what the workbench's BookOne balance reads, so both now agree (CoreGuard CG-L15).
 */
export function bankLedgerNet(bankAccountId: string) {
  // Written out with its own aliases and the outer table by name: in a select from one table Drizzle leaves column names
  // unqualified, so `id` or `voided_at` would be ambiguous in this subquery (v2.64.1 CI, coreguard-bank-recon).
  return sql<string | null>`(SELECT SUM(CASE WHEN bls_jl.side = 'debit' THEN bls_jl.amount ELSE -bls_jl.amount END)
    FROM journal_entries bls_je JOIN journal_lines bls_jl ON bls_jl.journal_entry_id = bls_je.id
   WHERE bls_je.transaction_id = "transactions"."id" AND bls_jl.account_id = ${bankAccountId}
     AND bls_je.voided_at IS NULL AND bls_jl.voided_at IS NULL)`;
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
