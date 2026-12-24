import { defineCheck, s } from '../define';

const MESSAGES: Record<string, (what: string) => string> = {
  module: (what) => `The module "${what}" is recorded as left out of this company's package by a reseller, but the reseller link is over or the module is on.`,
  person: (what) => `${what} joined, or may join, because a reseller asked, without the company's approval.`,
  addon: (what) => `An add-on (${what}) is on the reseller's bill, but the reseller did not add it.`,
  ticket: (what) => `Ticket T-${what} is with a partner that no longer answers for this company.`,
};

/**
 * The reseller's daily work (migration 114; docs/PARTNER_PROGRAMME_DESIGN.md 11.10). Guards G26 and G27 refuse these when they
 * happen; this check looks again, so a change made past the guards, or a hand-over that did not finish, is found.
 */
export const CG_R14 = defineCheck({
  id: 'CG-R14',
  revision: 1,
  title: "A reseller's work on a client outside what the company agreed",
  explain:
    'A module stays off after the reseller left, a person a reseller asked for joined without the company approving, an add-on is billed that the reseller did not add, or a ticket is still with a partner that no longer answers for the company.',
  remediation:
    'Module: turn it on for the company in Control Room → Modules. Person: ask the owner; if they did not agree, end the membership in Company → Team and look at what that person did. Add-on: end it and credit the reseller. Ticket: the next run of the billing job moves it to BookOne; check that the job runs.',
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT 'module' AS kind, o.id::text AS ref, o.module::text AS what
  FROM reseller_modules_off o JOIN tenants t ON t.id = o.tenant_id JOIN reseller_links l ON l.id = o.link_id
 WHERE o.tenant_id = $1 AND o.on_at IS NULL AND (l.status <> 'active' OR coalesce(t.modules ->> o.module, 'true') = 'true')
UNION ALL
SELECT 'person', i.id::text, i.email::text
  FROM tenant_invites i JOIN reseller_links l ON l.id = i.partner_link_id
 WHERE i.tenant_id = $1 AND i.status IN ('pending', 'accepted') AND i.decided_by IS NULL
   AND NOT (l.created_company AND l.tenant_id = i.tenant_id
            AND EXISTS (SELECT 1 FROM tenant_roles r WHERE r.id = i.role_id AND coalesce(r.template_key, r.slug) = 'owner'))
UNION ALL
SELECT 'addon', i.id::text, i.product_code::text
  FROM platform_subscriptions x JOIN reseller_links l ON l.tenant_id = x.tenant_id AND l.status = 'active' AND l.manages
  JOIN platform_subscription_items i ON i.subscription_id = x.id
 WHERE x.tenant_id = $1 AND i.reseller_link_id IS NULL AND i.ends_at IS NULL AND i.created_at > greatest(l.manages_at, l.started_on::timestamptz + interval '1 day')
UNION ALL
SELECT 'ticket', k.id::text, k.number::text
  FROM support_tickets k
 WHERE k.tenant_id = $1 AND k.partner_id IS NOT NULL AND k.status <> 'closed' AND k.updated_at < now() - interval '1 day'
   AND k.partner_id IS DISTINCT FROM public.first_line_partner(k.tenant_id)
   AND NOT EXISTS (SELECT 1 FROM support_links l WHERE l.tenant_id = k.tenant_id AND l.partner_id = k.partner_id AND l.status IN ('active', 'scheduled'))`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => ({ subject: { kind: s(row.kind), ref: s(row.ref) }, message: MESSAGES[s(row.kind)]!(s(row.what)) }),
});
