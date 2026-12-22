import 'server-only';
import { platformSql } from '@bookone/db';

/**
 * Client health (docs/PARTNER_PROGRAMME_DESIGN.md 10.5): what a support partner sees of a company it supports without any
 * access to its books: the subscription, counts and dates, never an amount, a name or a document of the books. Only while
 * the support link is active. The company reads the same list on Company → Support partner.
 */
const sqlp = () => platformSql();
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export type HealthTone = 'success' | 'warning' | 'danger';
export type ClientHealth = {
  tenantId: string;
  name: string;
  tone: HealthTone;
  label: string;
  /** Why it is amber or red, the worst first. */
  reasons: string[];
  subscription: string;
  period: 'month' | 'year';
  renewsOn: string | null;
  trialEndsAt: string | null;
  addOns: string[];
  access: string;
  aiUsedPct: number | null;
  setup: { companyDetails: boolean; openingBalances: boolean; firstInvoice: boolean; bankReconciliation: boolean };
  documents: { week: number; month: number };
  people: { week: number; month: number };
  findings: { critical: number; high: number; other: number };
  tickets: { open: number; late: number };
};

const DAY = 86_400_000;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export async function supportedHealth(partnerId: string): Promise<ClientHealth[]> {
  const rows = await sqlp()`
    SELECT t.id, t.name, t.created_at, d.state, s.status, s.billing_period, s.current_period_end::text AS renews_on, s.trial_ends_at, s.cancel_at_period_end,
           (SELECT array_agg(DISTINCT p.name ORDER BY p.name) FROM platform_subscription_items i JOIN platform_products p ON p.code = i.product_code
             WHERE i.subscription_id = s.id AND i.starts_at <= now() AND (i.ends_at IS NULL OR i.ends_at > now())) AS add_ons,
           ai.pct AS ai_pct,
           EXISTS (SELECT 1 FROM company_profiles c WHERE c.tenant_id = t.id AND c.voided_at IS NULL AND coalesce(c.address_line_1, '') <> '') AS has_details,
           EXISTS (SELECT 1 FROM opening_balance_runs o WHERE o.tenant_id = t.id AND o.status = 'posted' AND o.voided_at IS NULL) AS has_opening,
           EXISTS (SELECT 1 FROM business_documents b WHERE b.tenant_id = t.id AND b.document_type IN ('sales_invoice', 'pos_sale') AND b.posted_at IS NOT NULL AND b.voided_at IS NULL) AS has_invoice,
           EXISTS (SELECT 1 FROM bank_reconciliation_sessions r WHERE r.tenant_id = t.id) AS has_reconciliation,
           doc.week AS doc_week, doc.month AS doc_month, ppl.week AS people_week, ppl.month AS people_month,
           f.critical, f.high, f.other, k.open, k.late
      FROM support_links l
      JOIN tenants t ON t.id = l.tenant_id
      LEFT JOIN LATERAL public.tenant_access_detail(t.id) d ON true
      LEFT JOIN platform_subscriptions s ON s.id = public.tenant_subscription_id(t.id)
      LEFT JOIN LATERAL (SELECT round(sum(a.used) * 100 / nullif(sum(a.credits), 0))::int AS pct FROM ai_credit_lots a
                          WHERE a.tenant_id = t.id AND a.source IN ('allowance', 'trial') AND a.valid_from <= now() AND a.expires_at > now()) ai ON true
      LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE b.created_at > now() - interval '7 days')::int AS week, count(*)::int AS month
                           FROM business_documents b WHERE b.tenant_id = t.id AND b.created_at > now() - interval '30 days') doc ON true
      LEFT JOIN LATERAL (SELECT count(DISTINCT a.user_id) FILTER (WHERE a.created_at > now() - interval '7 days')::int AS week, count(DISTINCT a.user_id)::int AS month
                           FROM audit_log a WHERE a.tenant_id = t.id AND a.created_at > now() - interval '30 days' AND a.via_grant_id IS NULL) ppl ON true
      LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE x.severity = 'critical')::int AS critical, count(*) FILTER (WHERE x.severity = 'high')::int AS high,
                                count(*) FILTER (WHERE x.severity NOT IN ('critical', 'high'))::int AS other
                           FROM coreguard.findings x WHERE x.tenant_id = t.id AND x.status = 'open') f ON true
      LEFT JOIN LATERAL (SELECT count(*)::int AS open, count(*) FILTER (WHERE y.fix_due < now() OR (y.first_responded_at IS NULL AND y.first_due < now()))::int AS late
                           FROM support_tickets y WHERE y.tenant_id = t.id AND y.status NOT IN ('resolved', 'closed')) k ON true
     WHERE l.partner_id = ${partnerId}::uuid AND l.status = 'active'
     ORDER BY t.name`;
  const list = rows.map(toHealth);
  const rank = { danger: 0, warning: 1, success: 2 };
  return list.sort((a, b) => rank[a.tone] - rank[b.tone] || a.name.localeCompare(b.name));
}

function toHealth(r: Record<string, unknown>): ClientHealth {
  const n = (k: string) => Number(r[k] ?? 0);
  const status = r.status ? String(r.status) : 'none';
  const access = r.state ? String(r.state) : 'full';
  const age = (Date.now() - new Date(iso(r.created_at)!).getTime()) / DAY;
  const trialEndsAt = status === 'trial' ? iso(r.trial_ends_at) : null;
  const trialLeft = trialEndsAt ? Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / DAY) : null;
  const setup = { companyDetails: Boolean(r.has_details), openingBalances: Boolean(r.has_opening), firstInvoice: Boolean(r.has_invoice), bankReconciliation: Boolean(r.has_reconciliation) };
  const aiUsedPct = r.ai_pct == null ? null : n('ai_pct');
  const red: string[] = [];
  const amber: string[] = [];
  if (access === 'suspended') red.push('Its books are closed');
  else if (access === 'read_only') red.push('Its books are read-only');
  if (n('critical')) red.push(`${n('critical')} critical check${n('critical') === 1 ? '' : 's'} failing`);
  if (n('late')) red.push(`${n('late')} late ticket${n('late') === 1 ? '' : 's'}`);
  if (status === 'past_due') amber.push('Its BookOne bill is late');
  if (trialLeft !== null && trialLeft <= 7 && access === 'full') amber.push(trialLeft <= 0 ? 'Its trial is over' : `Its trial ends in ${days(trialLeft)}`);
  if (r.cancel_at_period_end) amber.push('It stops at the end of this period');
  if (n('high')) amber.push(`${n('high')} important check${n('high') === 1 ? '' : 's'} failing`);
  if (age > 14 && !n('doc_month') && !n('people_month')) amber.push('Nothing done for 30 days');
  else if (age > 14 && !n('doc_week') && !n('people_week')) amber.push('Nothing done for 7 days');
  if (age > 30 && Object.values(setup).some((v) => !v)) amber.push('Set-up not finished');
  if (aiUsedPct !== null && aiUsedPct >= 80) amber.push(`${aiUsedPct} % of its AI credits used`);
  const tone: HealthTone = red.length ? 'danger' : amber.length ? 'warning' : 'success';
  return {
    tenantId: String(r.id),
    name: String(r.name),
    tone,
    label: tone === 'danger' ? 'Needs help now' : tone === 'warning' ? 'Call soon' : 'Fine',
    reasons: [...red, ...amber],
    subscription: status,
    period: r.billing_period === 'year' ? 'year' : 'month',
    renewsOn: r.renews_on ? String(r.renews_on) : null,
    trialEndsAt,
    addOns: (r.add_ons as string[] | null) ?? [],
    access,
    aiUsedPct,
    setup,
    documents: { week: n('doc_week'), month: n('doc_month') },
    people: { week: n('people_week'), month: n('people_month') },
    findings: { critical: n('critical'), high: n('high'), other: n('other') },
    tickets: { open: n('open'), late: n('late') },
  };
}
