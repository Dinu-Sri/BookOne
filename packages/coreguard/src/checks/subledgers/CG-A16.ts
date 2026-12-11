import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

const WORDS: Record<string, string> = {
  entry_does_not_match: 'This entry moves the loyalty points liability by a different amount from its points rows',
  deferral_does_not_match: 'This points entry does not move the deferred points revenue account by the value of its points',
  row_without_entry: 'These points carry a value but have no entry in the books',
};

/**
 * The loyalty points register (migration 085, guard G22) agrees with the books (docs/LOYALTY_POINTS_DESIGN.md section 7).
 * Every entry that moves the liability account (2430 unless set otherwise) has points rows of the same value, and every entry with
 * points rows moves the liability by their value; earning, taking back, expiring and adjusting move the deferral account (4070) the
 * other way. Together these prove the register equals the liability account.
 */
export const CG_A16 = defineCheck({
  id: 'CG-A16',
  revision: 1,
  title: 'Loyalty points do not agree with the books',
  explain: 'An entry moves the loyalty points liability without matching points rows, or points rows have no matching entry.',
  remediation: 'Open Sales → Loyalty points and compare the customer\'s points history with the entry. Reverse a wrong entry, or correct the points with an adjustment.',
  area: 'subledgers',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE},
cfg AS (
  SELECT COALESCE((SELECT liability_account_code FROM loyalty_settings WHERE tenant_id = $1), '2430') AS liability,
         COALESCE((SELECT deferral_account_code FROM loyalty_settings WHERE tenant_id = $1), '4070') AS deferral
),
reg AS (
  SELECT transaction_id, SUM(value) AS v, bool_and(kind IN ('earn', 'return_clawback', 'expire', 'adjust')) AS deferred
    FROM loyalty_entries WHERE tenant_id = $1 AND transaction_id IS NOT NULL GROUP BY transaction_id
),
books AS (
  SELECT ll.transaction_id, SUM(CASE WHEN ll.side = 'credit' THEN ll.amount ELSE -ll.amount END) AS v
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id
   WHERE a.tenant_id = $1 AND a.code = (SELECT liability FROM cfg) GROUP BY ll.transaction_id
),
def AS (
  SELECT ll.transaction_id, SUM(CASE WHEN ll.side = 'debit' THEN ll.amount ELSE -ll.amount END) AS v
    FROM live_lines ll JOIN accounts a ON a.id = ll.account_id
   WHERE a.tenant_id = $1 AND a.code = (SELECT deferral FROM cfg) GROUP BY ll.transaction_id
)
SELECT 'entry_does_not_match' AS rule, COALESCE(r.transaction_id, b.transaction_id)::text AS id, COALESCE(b.v, 0) - COALESCE(r.v, 0) AS amount
  FROM reg r FULL JOIN books b ON b.transaction_id = r.transaction_id WHERE COALESCE(b.v, 0) <> COALESCE(r.v, 0)
UNION ALL
SELECT 'deferral_does_not_match', r.transaction_id::text, COALESCE(d.v, 0) - r.v
  FROM reg r LEFT JOIN def d ON d.transaction_id = r.transaction_id WHERE r.deferred AND COALESCE(d.v, 0) <> r.v
UNION ALL
SELECT 'row_without_entry', e.id::text, e.value FROM loyalty_entries e WHERE e.tenant_id = $1 AND e.transaction_id IS NULL AND e.value <> 0`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.id)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), id: s(row.id) },
    differenceCents: centsOf(row.amount) ?? undefined,
    message: `${WORDS[s(row.rule)]}: ${lkr(row.amount)}.`,
  }),
});
