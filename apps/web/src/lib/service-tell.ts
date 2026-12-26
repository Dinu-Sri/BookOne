import 'server-only';
import { platformSql } from '@bookone/db';
import { ORDER_EVENT } from '@bookone/partners';
import { notifyInApp, queueEmail } from '@/lib/notify';

/**
 * Telling people about marketplace orders and fees (docs/PARTNER_PROGRAMME_DESIGN.md 12.3, 17; migration 120). The database writes an
 * event for every step; each is told once, to the side that did not do it, by the action that caused it or by the daily job.
 */
const sqlp = () => platformSql();

export async function tellOperators(subject: string, body: string, dedupe: string): Promise<void> {
  const rows = await sqlp()`SELECT DISTINCT lower(email) AS email FROM users WHERE role = 'super_admin' AND voided_at IS NULL`;
  for (const u of rows) await queueEmail({ to: String(u.email), template: 'marketplace_operator', subject, body, dedupeKey: `${dedupe}:${String(u.email)}` });
}

/** The provider's people: those who work on orders, or those who see money. */
export async function tellProvider(partnerId: string, who: 'work' | 'money' | 'all', title: string, body: string, dedupe: string, link: string): Promise<void> {
  const roles = { work: ['owner', 'admin', 'agent'], money: ['owner', 'admin', 'finance'], all: ['owner', 'admin', 'agent', 'finance'] }[who];
  const rows = await sqlp()`
    SELECT DISTINCT m.user_id, coalesce(u.email, m.email) AS email FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
     WHERE m.partner_id = ${partnerId} AND m.status = 'active' AND m.hub_role = ANY (${roles})`;
  for (const r of rows) {
    await notifyInApp({ userId: String(r.user_id), partnerId, title, body, link });
    await queueEmail({ to: String(r.email), userId: String(r.user_id), template: 'marketplace', subject: title, body, dedupeKey: `${dedupe}:${String(r.user_id)}` });
  }
}

type OrderRef = { id: string; number: string; title: string; tenantId: string; partnerId: string; placedBy: string; company: string; provider: string };

export async function orderRef(id: string): Promise<OrderRef> {
  const [r] = await sqlp()`
    SELECT o.id, o.number, o.tenant_id, o.partner_id, o.placed_by, v.title, t.name AS company, coalesce(p.trading_name, p.legal_name) AS provider
      FROM service_orders o JOIN service_listing_versions v ON v.id = o.version_id JOIN tenants t ON t.id = o.tenant_id JOIN partner_orgs p ON p.id = o.partner_id WHERE o.id = ${id}`;
  if (!r) throw new Error('That order was not found.');
  return { id: String(r.id), number: `S-${String(r.number)}`, title: String(r.title), tenantId: String(r.tenant_id), partnerId: String(r.partner_id), placedBy: String(r.placed_by), company: String(r.company), provider: String(r.provider) };
}

/** The person who placed the order; when they left the company, its owners and admins. */
export async function tellCustomer(o: OrderRef, title: string, body: string, dedupe: string): Promise<void> {
  const rows = await sqlp()`
    WITH placer AS (SELECT u.id, u.email FROM users u WHERE u.id = ${o.placedBy}::uuid AND public.service_company_member(${o.tenantId}::uuid, u.id))
    SELECT id, email FROM placer
    UNION SELECT u.id, u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id
           WHERE NOT EXISTS (SELECT 1 FROM placer) AND m.tenant_id = ${o.tenantId} AND m.kind = 'member' AND public.access_grant_can_decide(m.tenant_id, m.user_id, false)`;
  for (const r of rows) await queueEmail({ to: String(r.email), template: 'marketplace', subject: title, body: `${body}\n\nOpen it in BookOne: Services → Service orders.`, dedupeKey: `${dedupe}:${String(r.id)}` });
}

/** Who hears of an event, besides nobody: the side that did it knows. */
const CUSTOMER = new Set(['quoted', 'quote_expired', 'extra_quoted', 'part_paid', 'paid', 'charge_paid', 'paid_too_much', 'in_progress', 'delivered', 'accepted', 'cancelled', 'refund', 'refunded', 'unpaid', 'charge_overdue', 'answer_delivery', 'no_answer', 'month_due', 'dispute_replied', 'dispute_no_reply', 'dispute_in_mediation', 'dispute_decided']);
const PROVIDER = new Set(['placed', 'quote_declined', 'quote_expired', 'awaiting_payment', 'extra_accepted', 'part_paid', 'paid', 'charge_paid', 'paid_too_much', 'in_progress', 'accepted', 'cancelled', 'refunded', 'charge_overdue', 'no_answer', 'cancel_asked', 'charge_back', 'dispute_open', 'dispute_no_reply', 'dispute_in_mediation', 'dispute_decided', 'dispute_withdrawn']);
const MONEY = new Set(['part_paid', 'paid', 'charge_paid', 'paid_too_much', 'charge_back', 'charge_overdue']);

/** Tells every event nobody was told of yet. Two processes never tell one twice: the update claims it. */
export async function tellOrderEvents(orderId?: string): Promise<number> {
  const rows = await sqlp()`
    UPDATE service_order_events SET told_at = now() WHERE told_at IS NULL AND ${orderId ? sqlp()`order_id = ${orderId}` : sqlp()`true`}
    RETURNING id, order_id, what, side, detail`;
  for (const e of rows.sort((a, b) => Number(a.id) - Number(b.id))) {
    const what = String(e.what);
    const o = await orderRef(String(e.order_id));
    const title = `${ORDER_EVENT[what] ?? what}: ${o.number} ${o.title}`;
    const detail = e.detail ? `\n\n${String(e.detail)}` : '';
    if (CUSTOMER.has(what) && e.side !== 'customer') await tellCustomer(o, title, `${o.provider}${detail}`, `service_event:${String(e.id)}:c`);
    if (PROVIDER.has(what) && e.side !== 'provider') {
      await tellProvider(o.partnerId, MONEY.has(what) ? 'all' : 'work', title, `${o.company}${detail}`, `service_event:${String(e.id)}:p`, `/hub/services/orders/${o.id}`);
    }
    if (what === 'dispute_replied' || what === 'dispute_no_reply') await tellOperators(title, `${o.company} and ${o.provider}\n\nControl Room → Marketplace → Disputes.`, `service_event:${String(e.id)}:o`);
  }
  return rows.length;
}
