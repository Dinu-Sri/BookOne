import { defineCheck } from '../define';
import { centsOf, lkr } from '../../money';
import { WITH_LIVE_LINES } from '../../sql/live';

export const CG_L03 = defineCheck({
  id: 'CG-L03',
  revision: 1,
  title: 'Company trial balance does not balance',
  explain: "Across the whole company, total debits do not equal total credits, so the trial balance doesn't balance.",
  remediation: 'Look at the CG-L01 findings of the same run; they name the entries that cause the difference.',
  area: 'ledger',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `${WITH_LIVE_LINES}
SELECT COALESCE(SUM(CASE WHEN side = 'debit'  THEN amount ELSE 0 END), 0) AS debit,
       COALESCE(SUM(CASE WHEN side = 'credit' THEN amount ELSE 0 END), 0) AS credit
  FROM live_lines
HAVING COALESCE(SUM(CASE WHEN side = 'debit'  THEN amount ELSE 0 END), 0)
    <> COALESCE(SUM(CASE WHEN side = 'credit' THEN amount ELSE 0 END), 0)`,
  subjectKey: () => 'trial_balance',
  toFinding: (row) => {
    const d = centsOf(row.debit);
    const c = centsOf(row.credit);
    return {
      subject: { report: 'trial_balance' },
      differenceCents: d !== null && c !== null ? d - c : undefined,
      message: `Trial balance: debits ${lkr(row.debit)}, credits ${lkr(row.credit)}.`,
    };
  },
});
