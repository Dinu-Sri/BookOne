import { defineCheck, s } from '../define';

/**
 * Nothing is posted in a company while it is read-only or suspended (migrations 090 and 096; docs/PARTNER_PROGRAMME_DESIGN.md
 * 6.10). Guard G26 part 8 refuses such postings; this check finds any that got past it (the maintenance path, or rows
 * from before the guard). It reads both histories the database writes itself: the company's own status
 * (tenant_access_events) and its subscription's (platform_subscription_events), and takes the stricter at each moment.
 * Revision 2 also finds a trial that ended more than a day ago and still gives full access (design 6.11: the billing
 * job moves it to read-only). Revision 3 (migration 097) also finds an unpaid BookOne invoice past the read-only step
 * (Control Room → Billing → Settings) while the company still has full access (design 6.1: dunning). Revision 4
 * (migration 098) counts subscription invoices only: an unpaid AI credits invoice is never chased, it just adds no credits.
 */
export const CG_R10 = defineCheck({
  id: 'CG-R10',
  revision: 4,
  title: 'Posting while the company was read-only or suspended',
  explain:
    'A journal entry, document, stock movement or settlement was created while the company was read-only or suspended, when nothing may be posted; or a trial ended more than a day ago, or a BookOne invoice is unpaid past the read-only step, and the company still has full access.',
  remediation:
    'Find out how it was posted (Control Room → audit, and the CoreGuard bypass log). If it should not exist, reverse it once the company is active again. For an ended trial, check the billing job ran, then make the company read-only or give it a subscription in Control Room → Companies → Subscription. For an unpaid invoice, check the billing job ran; record the payment, void the invoice, or let dunning make the company read-only.',
  area: 'platform',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH sub AS (SELECT public.tenant_subscription_id($1) AS id),
pts AS (
  SELECT created_at AS at FROM tenant_access_events WHERE tenant_id = $1
  UNION
  SELECT created_at FROM platform_subscription_events WHERE subscription_id = (SELECT id FROM sub)
),
st AS (
  SELECT at, lead(at) OVER (ORDER BY at) AS next_at,
         (SELECT e.to_status FROM tenant_access_events e WHERE e.tenant_id = $1 AND e.created_at <= pts.at
           ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS company_status,
         (SELECT e.to_status FROM platform_subscription_events e WHERE e.subscription_id = (SELECT id FROM sub) AND e.created_at <= pts.at
           ORDER BY e.created_at DESC, e.seq DESC LIMIT 1) AS sub_status
    FROM pts
),
blocked AS (
  SELECT CASE WHEN company_status = 'suspended' OR public.platform_subscription_state(sub_status) = 'suspended' THEN 'suspended'
              ELSE 'read_only' END AS to_status,
         at AS from_at, coalesce(next_at, 'infinity'::timestamptz) AS to_at
    FROM st
   WHERE company_status IN ('read_only', 'suspended') OR public.platform_subscription_state(sub_status) <> 'full'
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
  FROM p JOIN blocked b ON p.created_at >= b.from_at AND p.created_at < b.to_at
UNION ALL
SELECT 'trial', s.id::text, 'trial_ended', to_char(s.trial_ends_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM-DD HH24:MI')
  FROM platform_subscriptions s
 WHERE s.tenant_id = $1 AND s.status = 'trial' AND s.trial_ends_at < now() - interval '1 day'
UNION ALL
SELECT 'dunning', i.document_number, s.status, to_char(i.due_date, 'YYYY-MM-DD')
  FROM platform_invoices i
  JOIN platform_subscriptions s ON s.id = i.subscription_id
  JOIN platform_billing_settings b ON b.id = 1
 WHERE i.tenant_id = $1 AND i.kind = 'subscription' AND i.status = 'open' AND s.status IN ('active', 'past_due')
   AND i.due_date + b.read_only_after_days + 1 < current_date`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    if (s(row.kind) === 'dunning') {
      return {
        subject: { kind: 'dunning', ref: s(row.ref), state: s(row.state) },
        message: `BookOne invoice ${s(row.ref)} fell due on ${s(row.at)}, is unpaid past the read-only step, and the company still has full access.`,
      };
    }
    if (s(row.kind) === 'trial') {
      return {
        subject: { kind: 'trial', ref: s(row.ref), state: 'trial_ended' },
        message: `The trial ended on ${s(row.at)}, more than a day ago, and the company still has full access.`,
      };
    }
    const kind = s(row.kind).replace('_', ' ');
    const state = s(row.state) === 'suspended' ? 'suspended' : 'read-only';
    return {
      subject: { kind: s(row.kind), ref: s(row.ref), state: s(row.state) },
      message: `A ${kind} (${s(row.ref)}) was created on ${s(row.at)} while the company was ${state}.`,
    };
  },
});
