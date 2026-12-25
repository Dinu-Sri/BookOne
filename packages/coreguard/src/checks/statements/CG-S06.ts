import { defineCheck, s } from '../define';
import { lkr } from '../../money';

/** SLFRS 18 is for years that begin on or after this day. The same day as SLFRS18_FROM in @bookone/accounting. */
export const SLFRS18_FROM_DAY = '2027-01-01';

export const CG_S06 = defineCheck({
  id: 'CG-S06',
  revision: 1,
  title: 'An account whose SLFRS 18 category nobody confirmed',
  explain:
    'The company reports under SLFRS 18, where the category of an account (operating, investing or financing) decides its line and the operating profit. BookOne proposed one for this account and uses it, but no person has confirmed it. The profit for the year is not affected.',
  remediation: 'Open Company → Accounting standard, look at the account and confirm or change its category before the year is reported.',
  area: 'statements',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT a.id, a.code, a.name, SUM(jl.amount) AS amount
  FROM statement_settings ss
  JOIN accounts a ON a.tenant_id = ss.tenant_id AND a.voided_at IS NULL AND a.statement_category IS NULL AND a.type IN ('revenue', 'expense')
  JOIN journal_lines jl ON jl.account_id = a.id AND jl.tenant_id = ss.tenant_id AND jl.voided_at IS NULL
  JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.voided_at IS NULL
 WHERE ss.tenant_id = $1 AND ss.standard = 'slfrs' AND NOT ss.finance_business
   -- The start of the entry's financial year: the company's own year, or the one from 1 April.
   AND COALESCE(
         (SELECT max(fy.start_date::date) FROM financial_years fy
           WHERE fy.tenant_id = ss.tenant_id AND fy.voided_at IS NULL AND je.entry_date::date BETWEEN fy.start_date::date AND fy.end_date::date),
         (date_trunc('year', je.entry_date::date - interval '3 months') + interval '3 months')::date
       ) >= COALESCE(ss.early_from, DATE '${SLFRS18_FROM_DAY}')
 GROUP BY a.id, a.code, a.name`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { accountId: s(row.id), account: s(row.code) },
    message: `Account ${s(row.code)} ${s(row.name)} has entries of ${lkr(row.amount)} in a year reported under SLFRS 18, and its category is not confirmed.`,
  }),
});
