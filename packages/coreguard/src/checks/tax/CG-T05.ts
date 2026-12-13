import { defineCheck, s } from '../define';
import { lkr } from '../../money';

/**
 * The year-end adjustment of input VAT on shared costs (migration 083; design section 7). A live adjustment must agree with the
 * year's apportionment rows (its common VAT and what was claimed are their sums), and its entry is exactly the input VAT account
 * against the adjustment account by its amount. Its ratio and entitlement are kept right by guard G20.
 */
export const CG_T05 = defineCheck({
  id: 'CG-T05',
  revision: 1,
  title: 'Year-end input VAT adjustment does not agree',
  explain:
    'The year-end adjustment of VAT on shared costs should use the VAT on the shared costs of that year and what was claimed on them, and post only to input VAT and the adjustment account.',
  remediation: 'Open Purchase → Input VAT → Year-end adjustment. Undo the adjustment and post it again.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ups AS (
  SELECT u.* FROM input_vat_true_ups u
   WHERE u.tenant_id = $1 AND u.reversed_transaction_id IS NULL
     AND (u.transaction_id IS NULL OR EXISTS (SELECT 1 FROM transactions t WHERE t.id = u.transaction_id AND t.voided_at IS NULL))
),
year_rows AS (
  SELECT u.id, COALESCE(SUM(r.vat_amount), 0) AS common_vat, COALESCE(SUM(r.claimable), 0) AS claimed
    FROM ups u
    LEFT JOIN input_vat_apportionments r ON r.tenant_id = $1 AND r.use = 'common' AND r.reversed_transaction_id IS NULL
         AND r.month BETWEEN left(u.year_start, 7) AND left(u.year_end, 7)
         AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = r.transaction_id AND t.voided_at IS NULL)
   GROUP BY u.id
),
entry AS (
  SELECT u.id,
         SUM(CASE WHEN a.control_role = 'vat_input' THEN CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END ELSE 0 END) AS vat,
         SUM(CASE WHEN a.code = u.adjustment_account_code THEN CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END ELSE 0 END) AS adj,
         COUNT(*) FILTER (WHERE a.control_role IS DISTINCT FROM 'vat_input' AND a.code <> u.adjustment_account_code) AS other
    FROM ups u
    JOIN journal_entries je ON je.transaction_id = u.transaction_id AND je.voided_at IS NULL
    JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.voided_at IS NULL
    JOIN accounts a ON a.id = jl.account_id
   GROUP BY u.id
)
SELECT u.year_end, 'rows' AS problem, u.common_vat AS recorded, y.common_vat AS expected, u.claimed AS recorded_claimed, y.claimed AS expected_claimed
  FROM ups u JOIN year_rows y ON y.id = u.id
 WHERE u.common_vat <> y.common_vat OR u.claimed <> y.claimed
UNION ALL
SELECT u.year_end, 'entry', u.adjustment, COALESCE(e.vat, 0), NULL, NULL
  FROM ups u LEFT JOIN entry e ON e.id = u.id
 WHERE (u.adjustment <> 0 AND u.transaction_id IS NULL)
    OR (u.transaction_id IS NOT NULL AND (COALESCE(e.vat, 0) <> u.adjustment OR COALESCE(e.adj, 0) <> -u.adjustment OR COALESCE(e.other, 0) > 0))`,
  subjectKey: (row) => `${s(row.year_end)}:${s(row.problem)}`,
  toFinding: (row) =>
    s(row.problem) === 'rows'
      ? {
          subject: { year: s(row.year_end) },
          message: `Year to ${s(row.year_end)}: the adjustment used common VAT ${lkr(row.recorded)} and claimed ${lkr(row.recorded_claimed)}; the year's records give ${lkr(row.expected)} and ${lkr(row.expected_claimed)}.`,
        }
      : {
          subject: { year: s(row.year_end) },
          message: `Year to ${s(row.year_end)}: the adjustment of ${lkr(row.recorded)} is not posted as input VAT against the adjustment account (input VAT moved ${lkr(row.expected)}).`,
        },
});
