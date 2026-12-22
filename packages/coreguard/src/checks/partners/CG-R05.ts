import { defineCheck, s } from '../define';

const MESSAGES: Record<string, string> = {
  membership: "A partner's person can still open the company's books, but the access the company gave has ended.",
  overdue: 'Access given to a partner is still active more than an hour after it should have ended.',
  action: "The access log shows a partner's person in the company's books outside the time its access was live.",
  ticket: 'Access given for a support ticket is still active although the ticket is closed.',
  emergency: "BookOne's emergency access was opened without two operators, for more than 24 hours, or with permission to change things.",
  emergency_change: "Something was changed in the company's books under BookOne's emergency access, which is read-only.",
};

/**
 * Access grants (migration 106; docs/PARTNER_PROGRAMME_DESIGN.md section 8). Guard G27 lets an external membership exist
 * only with a live grant and ends it with the grant; the session re-checks the grant on every request; the sweep expires
 * grants at their end. This check finds what got past them: an external membership still open while its grant is over;
 * a grant still active more than an hour past its end (the sweep did not run); something an outside person did in the
 * company (the access log) outside the time its grant was live. Since migration 107 also: access from a ticket that is
 * closed; emergency access (design 8.6) without two operators, longer than 24 hours or able to change things; and
 * something changed under emergency access. Runs on every company.
 */
export const CG_R05 = defineCheck({
  id: 'CG-R05',
  revision: 2,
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
        OR l.at < g.starts_at OR l.at >= g.ends_at OR (g.ended_at IS NOT NULL AND l.at > g.ended_at))
UNION ALL
SELECT 'ticket', g.id::text
  FROM access_grants g JOIN support_tickets t ON t.id = g.purpose_id
 WHERE g.tenant_id = $1 AND g.status = 'active' AND t.status = 'closed'
   AND (g.purpose = 'ticket' OR (g.purpose = 'bookone_support' AND g.requested_by_kind <> 'system'))
UNION ALL
SELECT 'emergency', g.id::text
  FROM access_grants g LEFT JOIN emergency_access_requests e ON e.id = g.purpose_id AND e.tenant_id = g.tenant_id
 WHERE g.tenant_id = $1 AND g.purpose = 'bookone_support' AND g.requested_by_kind = 'system'
   AND (e.id IS NULL OR e.status <> 'approved' OR e.decided_by IS NULL OR e.decided_by = e.requested_by
        OR g.write_access OR g.sensitive OR g.ends_at - g.starts_at > interval '24 hours')
UNION ALL
SELECT 'emergency_change', l.id::text
  FROM external_access_log l JOIN access_grants g ON g.id = l.grant_id
 WHERE l.tenant_id = $1 AND g.purpose = 'bookone_support' AND g.requested_by_kind = 'system' AND l.kind = 'write'
   AND l.what !~* '^(view|read|export|print|download)'`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message = MESSAGES[kind] ?? MESSAGES.action!;
    return { subject: { kind, ref: s(row.ref) }, message };
  },
});
