import { defineCheck, s } from '../define';

const MESSAGES: Record<string, (row: Record<string, unknown>) => string> = {
  company: (row) => `A line of the entry of ${s(row.entry_date)} on account ${s(row.code)} has a department of another company.`,
  account: (row) => `A line of the entry of ${s(row.entry_date)} on account ${s(row.code)}, which is not income or an expense, has a department.`,
};

/** Guard G32 refuses both when an entry is posted; this looks again, so a line written past the guards is found. */
export const CG_D03 = defineCheck({
  id: 'CG-D03',
  revision: 1,
  title: 'Department that cannot be on this ledger line',
  explain: 'A ledger line names a department of another company, or it is a balance sheet line, which has no department. Reports by department are then wrong.',
  remediation: 'Find what wrote the line past guard G32. Reverse the entry and post it again with a department of this company, on the income or expense line.',
  area: 'ledger',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT CASE WHEN d.tenant_id <> jl.tenant_id THEN 'company' ELSE 'account' END AS kind, jl.id AS line_id, je.id AS journal_entry_id, je.entry_date, a.code
  FROM journal_lines jl
  JOIN departments d ON d.id = jl.department_id
  JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
  JOIN transactions t ON t.id = je.transaction_id
  JOIN accounts a ON a.id = jl.account_id
 WHERE jl.tenant_id = $1 AND jl.voided_at IS NULL
   AND (d.tenant_id <> jl.tenant_id OR (a.type NOT IN ('revenue', 'income', 'expense') AND t.reverses_transaction_id IS NULL))`,
  subjectKey: (row) => s(row.line_id),
  toFinding: (row) => ({
    subject: { kind: s(row.kind), journalLineId: s(row.line_id), journalEntryId: s(row.journal_entry_id) },
    message: MESSAGES[s(row.kind)]!(row),
  }),
});
