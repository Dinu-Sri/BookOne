import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { LIVE_LINES_CTE } from '../../sql/live';

/** The statements put every account on one line by its type, and leave group accounts out. An amount on any other account is on no line, in either layout. */
export const CG_S05 = defineCheck({
  id: 'CG-S05',
  revision: 1,
  title: 'An amount on an account that no statement shows',
  explain:
    'Every account with a balance must be on exactly one line of the financial statements. This one is a heading, or has a type the statements do not know, so its amount is in no statement and the profit there differs from the ledger.',
  remediation: 'Open Accounting → Accounts and check the account. Move the amount to an ordinary account with a journal entry.',
  area: 'statements',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ${LIVE_LINES_CTE}
SELECT a.id, a.code, a.name, a.type, a.is_group, SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) AS balance
  FROM live_lines l JOIN accounts a ON a.id = l.account_id
 WHERE a.is_group = '1' OR a.type NOT IN ('asset', 'liability', 'equity', 'revenue', 'expense')
 GROUP BY a.id, a.code, a.name, a.type, a.is_group
HAVING SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) <> 0`,
  subjectKey: (row) => s(row.id),
  toFinding: (row) => ({
    subject: { accountId: s(row.id), account: s(row.code) },
    differenceCents: centsOf(row.balance) ?? undefined,
    message: `Account ${s(row.code)} ${s(row.name)} has ${lkr(row.balance)} but is on no line of the statements, because ${s(row.is_group) === '1' ? 'it is a heading' : `its type is "${s(row.type)}"`}.`,
  }),
});
