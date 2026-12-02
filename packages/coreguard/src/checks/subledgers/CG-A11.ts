import { defineCheck, s } from '../define';

export const CG_A11 = defineCheck({
  id: 'CG-A11',
  revision: 1,
  title: 'One document, more than one live posting',
  explain: 'An invoice, bill, return, advance or other record has two or more entries in the books that are not reversed, so its amounts count twice.',
  remediation: 'Open both entries. Reverse the one that should not be there.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT t.source_kind, t.source_id, count(*) AS postings
  FROM transactions t
 WHERE t.tenant_id = $1 AND t.source_id IS NOT NULL AND t.voided_at IS NULL
   AND t.reversed_by_transaction_id IS NULL AND t.reverses_transaction_id IS NULL
 GROUP BY t.source_kind, t.source_id
HAVING count(*) > 1`,
  subjectKey: (row) => `${s(row.source_kind)}:${s(row.source_id)}`,
  toFinding: (row) => ({
    subject: { sourceKind: s(row.source_kind), sourceId: s(row.source_id), postings: s(row.postings) },
    message: `${s(row.source_kind).replace(/_/g, ' ')} ${s(row.source_id)} has ${s(row.postings)} live entries.`,
  }),
});
