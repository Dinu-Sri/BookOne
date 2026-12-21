import { defineCheck, s } from '../define';

/**
 * Access grants (migration 106; docs/PARTNER_PROGRAMME_DESIGN.md section 8). Guard G27 lets an external membership exist
 * only with a live grant and ends it with the grant; the session re-checks the grant on every request; the sweep expires
 * grants at their end. This check finds what got past them: an external membership still open while its grant is over;
 * a grant still active more than an hour past its end (the sweep did not run); something an outside person did in the
 * company (the access log) outside the time its grant was live. Runs on every company.
 */
export const CG_R05 = defineCheck({
  id: 'CG-R05',
  revision: 1,
  title: 'Outside access without a live grant',
  explain:
    "Someone from a partner is in the company's books, or did something there, without access the company had given at that time; or access that has ended is still marked as active.",
  remediation:
    'Open Company → Access and revoke anything that should not be there; ask BookOne support to look at the access log rows. A grant left active past its end means the access sweep is not running: check the billing housekeeping job.',
  area: 'platform',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT 'membership' AS kind, m.id::text AS ref
  FROM tenant_memberships m JOIN access_grants g ON g.id = m.grant_id
 WHERE m.tenant_id = $1 AND m.kind = 'external' AND m.voided_at IS NULL AND m.status = 'active'
   AND NOT (g.status = 'active' AND now() < g.ends_at + interval '1 hour')
UNION ALL
SELECT 'overdue', g.id::text
  FROM access_grants g
 WHERE g.tenant_id = $1 AND g.status = 'active' AND g.ends_at < now() - interval '1 hour'
UNION ALL
SELECT 'action', l.id::text
  FROM external_access_log l JOIN access_grants g ON g.id = l.grant_id
 WHERE l.tenant_id = $1
   AND (g.decided_at IS NULL OR g.status IN ('requested', 'declined', 'lapsed')
        OR l.at < g.starts_at OR l.at >= g.ends_at OR (g.ended_at IS NOT NULL AND l.at > g.ended_at))`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'membership'
        ? "A partner's person can still open the company's books, but the access the company gave has ended."
        : kind === 'overdue'
          ? 'Access given to a partner is still active more than an hour after it should have ended.'
          : "The access log shows a partner's person in the company's books outside the time its access was live.";
    return { subject: { kind, ref: s(row.ref) }, message };
  },
});
