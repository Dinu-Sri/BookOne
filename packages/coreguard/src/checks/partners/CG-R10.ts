import { defineCheck, s } from '../define';

/**
 * Nothing is posted in a company while it is read-only or suspended (migration 090; docs/PARTNER_PROGRAMME_DESIGN.md 6.10).
 * Guard G26 part 8 refuses such postings; this check finds any that got past it (the maintenance path, or rows from
 * before the guard). It reads the company's access history (tenant_access_events), which the database writes itself.
 */
export const CG_R10 = defineCheck({
  id: 'CG-R10',
  revision: 1,
  title: 'Posting while the company was read-only or suspended',
  explain:
    'A journal entry, document, stock movement or settlement was created while the company was read-only or suspended, when nothing may be posted.',
  remediation:
    'Find out how it was posted (Control Room → audit, and the CoreGuard bypass log). If it should not exist, reverse it once the company is active again.',
  area: 'platform',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH ev AS (
  SELECT to_status, created_at AS from_at, lead(created_at) OVER (ORDER BY created_at, id) AS to_at
    FROM tenant_access_events WHERE tenant_id = $1
),
blocked AS (
  SELECT to_status, from_at, coalesce(to_at, 'infinity'::timestamptz) AS to_at FROM ev WHERE to_status IN ('read_only', 'suspended')
),
since AS (SELECT min(from_at) AS at FROM blocked),
p AS (
  SELECT 'journal_entry' AS kind, id::text AS ref, created_at FROM journal_entries WHERE tenant_id = $1 AND created_at >= (SELECT at FROM since)
  UNION ALL
  SELECT 'document', coalesce(document_number, id::text), created_at FROM business_documents WHERE tenant_id = $1 AND created_at >= (SELECT at FROM since)
  UNION ALL
  SELECT 'stock_movement', id::text, created_at FROM inventory_movements WHERE tenant_id = $1 AND created_at >= (SELECT at FROM since)
  UNION ALL
  SELECT 'settlement', id::text, created_at FROM settlement_allocations WHERE tenant_id = $1 AND created_at >= (SELECT at FROM since)
)
SELECT p.kind, p.ref, b.to_status AS state, to_char(p.created_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD HH24:MI') AS at
  FROM p JOIN blocked b ON p.created_at >= b.from_at AND p.created_at < b.to_at`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind).replace('_', ' ');
    const state = s(row.state) === 'suspended' ? 'suspended' : 'read-only';
    return {
      subject: { kind: s(row.kind), ref: s(row.ref), state: s(row.state) },
      message: `A ${kind} (${s(row.ref)}) was created on ${s(row.at)} while the company was ${state}.`,
    };
  },
});
