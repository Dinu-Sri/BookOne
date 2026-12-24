import { defineCheck, s } from '../define';
import { lkr } from '../../money';

/** Entries BookOne posts by itself (a website order, depreciation) are never refused for a missing department; this check lists them. */
export const CG_D02 = defineCheck({
  id: 'CG-D02',
  revision: 1,
  title: 'Income or expense without a department where one is needed',
  explain:
    'The company asks for a department on every income and expense line, or on this account, but a line posted since then has none. Reports by department show it under "No department".',
  remediation:
    'Give the location or the person a default department, so entries BookOne posts by itself carry one. To move this amount, reverse the entry and post it again with its department.',
  area: 'ledger',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT jl.id AS line_id, je.id AS journal_entry_id, je.entry_date, a.code, jl.amount
  FROM journal_lines jl
  JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
  JOIN transactions t ON t.id = je.transaction_id
  JOIN accounts a ON a.id = jl.account_id
  JOIN department_settings ds ON ds.tenant_id = jl.tenant_id AND ds.mode <> 'off'
 WHERE jl.tenant_id = $1 AND jl.voided_at IS NULL AND jl.department_id IS NULL AND a.type IN ('revenue', 'income', 'expense')
   AND t.reverses_transaction_id IS NULL AND t.reversed_by_transaction_id IS NULL
   AND ((ds.mode = 'required' AND jl.created_at >= ds.required_since) OR jl.created_at >= a.requires_department_since)`,
  subjectKey: (row) => s(row.line_id),
  toFinding: (row) => ({
    subject: { journalLineId: s(row.line_id), journalEntryId: s(row.journal_entry_id), entryDate: s(row.entry_date) },
    message: `Entry of ${s(row.entry_date)}: ${lkr(row.amount)} on account ${s(row.code)} has no department.`,
  }),
});
