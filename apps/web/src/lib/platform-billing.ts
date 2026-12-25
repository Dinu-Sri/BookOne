import 'server-only';

import { platformSql } from '@bookone/db';
import { OPERATOR_SUBSCRIPTION_STATUSES, parsePriceInput, reasonsFor, statusNeedsReason } from '@/lib/billing-words';

/**
 * BookOne's own billing, P0b (docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.11): the licence, prices and subscriptions.
 * The rules are in the database (migration 096, guard G26 parts 1 and 7); this file reads and writes through the platform
 * login, because subscriptions and prices are BookOne's records, not a company's. Every write is an operator's
 * (Control Room, super admin), except ending trials, which the billing job does.
 */
const sqlp = () => platformSql();

/** Before migration 096 is installed, billing is simply not there. */
function missingBilling(error: unknown): boolean {
  return error instanceof Error && /platform_(subscriptions|prices|products|billing_settings|expire_trials)|tenant_access_detail/.test(error.message) && /does not exist/.test(error.message);
}

const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : value ? String(value) : null);
const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const dateText = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return text(value).slice(0, 10);
};

// ---------- The access detail (banner, suspended page, Settings → Subscription) ----------

export type AccessDetail = {
  state: 'full' | 'read_only' | 'suspended';
  source: 'company' | 'subscription' | null;
  reason: string | null;
  note: string | null;
  subscriptionStatus: string | null;
  trialEndsAt: string | null;
};

/** Why a company is in its access state (`public.tenant_access_detail`). Ends the company's trial first if it is over. */
export async function accessDetailFor(tenantId: string): Promise<AccessDetail | null> {
  try {
    await sqlp()`SELECT public.platform_expire_trials(${tenantId}::uuid)`;
    const rows = await sqlp()`SELECT * FROM public.tenant_access_detail(${tenantId}::uuid)`;
    const r = rows[0];
    if (!r) return null;
    const state = r.state === 'read_only' || r.state === 'suspended' ? r.state : 'full';
    return {
      state,
      source: r.source === 'company' || r.source === 'subscription' ? r.source : null,
      reason: r.reason ? String(r.reason) : null,
      note: r.note ? String(r.note) : null,
      subscriptionStatus: r.subscription_status ? String(r.subscription_status) : null,
      trialEndsAt: iso(r.trial_ends_at),
    };
  } catch (error) {
    if (missingBilling(error)) return null;
    throw error;
  }
}

// ---------- The billing job ----------

const INTERVAL_MS = 10 * 60 * 1000;

/** Ends every trial that is over (read-only, reason trial_ended), issues renewals and runs dunning. Returns how many changes. */
export async function runBillingHousekeepingOnce(): Promise<number> {
  try {
    const rows = await sqlp()`SELECT public.platform_expire_trials(NULL) AS n`;
    // P3: resellers first, so a company that moves today is not invoiced by BookOne too (lib/reseller-invoices.ts, migration 109).
    const { runResellersOnce } = await import('@/lib/reseller-invoices');
    const resellers = await runResellersOnce().catch((error) => ({ failures: [error instanceof Error ? error.message : String(error)] }));
    if (resellers.failures.length > 0) console.error('[resellers] not done:', resellers.failures.join('; '));
    // P0c: renewals are invoiced and unpaid invoices dunned (lib/platform-invoices.ts).
    const { runInvoicingOnce } = await import('@/lib/platform-invoices');
    const invoicing = await runInvoicingOnce();
    if (invoicing.failures.length > 0) console.error('[billing] renewals not invoiced:', invoicing.failures.join('; '));
    // P4: orders of the services marketplace and BookOne's fees on them (lib/service-fees.ts, migration 120).
    const { runMarketplaceOnce } = await import('@/lib/service-fees');
    const market = await runMarketplaceOnce().catch((error) => ({ failures: [error instanceof Error ? error.message : String(error)] }));
    if (market.failures.length > 0) console.error('[marketplace] not done:', market.failures.join('; '));
    // P1: referral attribution and commission (lib/referrals.ts, migration 103).
    const { runReferralsOnce } = await import('@/lib/referrals');
    await runReferralsOnce().catch((error) => console.error('[referrals] job failed:', error instanceof Error ? error.message : error));
    // P2: access grants (lib/access-grants.ts, migration 106): expire, lapse, revoke a suspended partner's, end leavers'.
    const { sweepAccessGrants } = await import('@/lib/access-grants');
    await sweepAccessGrants().catch((error) => console.error('[access] sweep failed:', error instanceof Error ? error.message : error));
    // P2b-1: support partners, tickets and emergency requests (lib/support-links.ts, migration 107).
    const { sweepSupport } = await import('@/lib/support-links');
    await sweepSupport().catch((error) => console.error('[support] sweep failed:', error instanceof Error ? error.message : error));
    // P2b-2: quarterly reviews of support partners, access that ends soon and changes partners made (migration 108).
    const { tellQualityReviews } = await import('@/lib/support-share');
    await tellQualityReviews().catch((error) => console.error('[support] reviews not told:', error instanceof Error ? error.message : error));
    const { sweepAccessNotices } = await import('@/lib/access-notices');
    await sweepAccessNotices().catch((error) => console.error('[access] notices failed:', error instanceof Error ? error.message : error));
    // P1: fraud review (lib/partner-review.ts, migration 105): findings hold a partner's payouts until decided.
    const { runFraudScan } = await import('@/lib/partner-review');
    await runFraudScan().catch((error) => console.error('[partners] fraud scan failed:', error instanceof Error ? error.message : error));
    // P1: each ended month's partner commission is booked in the billing company (lib/partner-payouts.ts, migration 104).
    const { bookCommissionMonths } = await import('@/lib/partner-payouts');
    const booking = await bookCommissionMonths(null).catch((error) => ({ booked: 0, waiting: [error instanceof Error ? error.message : String(error)] }));
    const g = globalThis as { __bookoneBookingLog?: number };
    if (booking.waiting.length > 0 && Date.now() - (g.__bookoneBookingLog ?? 0) > 3_600_000) {
      g.__bookoneBookingLog = Date.now();
      console.warn('[partners] commission not booked:', booking.waiting.join('; '));
    }
    return Number(rows[0]?.n ?? 0) + invoicing.renewals + invoicing.dunning;
  } catch (error) {
    if (missingBilling(error)) return 0;
    throw error;
  }
}

/** Started lazily by the first page load in this process; every ten minutes after. */
export function startBillingBackground() {
  const g = globalThis as { __bookoneBillingBackground?: NodeJS.Timeout };
  if (g.__bookoneBillingBackground) return;
  if (process.env.BILLING_BACKGROUND === 'off') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  void runBillingHousekeepingOnce().catch(() => undefined);
  // Notifications (migration 102) are sent by the same process, every minute.
  void import('@/lib/notify').then((m) => m.startNotifyBackground()).catch(() => undefined);
  g.__bookoneBillingBackground = setInterval(() => {
    void runBillingHousekeepingOnce().catch(() => undefined);
  }, INTERVAL_MS);
  g.__bookoneBillingBackground.unref?.();
}

// ---------- Prices and settings ----------

export type PriceRow = {
  id: string;
  productCode: string;
  productKind: string;
  audience: string;
  period: string;
  amount: string;
  effectiveFrom: string;
  note: string | null;
  createdAt: string;
  /** current: in force today; upcoming: starts later; past: superseded. */
  standing: 'current' | 'upcoming' | 'past';
};

export type BillingSettings = { trialDays: number; vatRateBp: number };

export async function listPrices(): Promise<PriceRow[]> {
  const rows = await sqlp()`
    SELECT p.id, p.product_code, pr.kind, p.audience, p.period, p.amount::text AS amount, p.effective_from, p.note, p.created_at,
           CASE WHEN p.effective_from > public.colombo_today() THEN 'upcoming'
                WHEN p.effective_from = (SELECT max(q.effective_from) FROM platform_prices q
                                          WHERE q.product_code = p.product_code AND q.audience = p.audience
                                            AND q.period = p.period AND q.effective_from <= public.colombo_today()) THEN 'current'
                ELSE 'past' END AS standing
      FROM platform_prices p JOIN platform_products pr ON pr.code = p.product_code
     ORDER BY pr.sort_order, p.audience DESC, p.period, p.effective_from DESC`;
  return rows.map((r) => ({
    id: text(r.id),
    productCode: text(r.product_code),
    productKind: text(r.kind),
    audience: text(r.audience),
    period: text(r.period),
    amount: text(r.amount),
    effectiveFrom: dateText(r.effective_from),
    note: r.note ? String(r.note) : null,
    createdAt: iso(r.created_at) ?? '',
    standing: r.standing === 'current' || r.standing === 'upcoming' ? r.standing : 'past',
  }));
}

export async function billingSettings(): Promise<BillingSettings> {
  const rows = await sqlp()`SELECT trial_days, vat_rate_bp FROM platform_billing_settings WHERE id = 1`;
  return { trialDays: Number(rows[0]?.trial_days ?? 14), vatRateBp: Number(rows[0]?.vat_rate_bp ?? 1800) };
}

/** A new price version (guard G26 part 7 also checks it). Throws a plain-words error. */
export async function addPrice(input: {
  productCode: string;
  audience: string;
  period: string;
  amount: string;
  effectiveFrom: string;
  note: string;
  actorUserId: string;
}): Promise<void> {
  const amount = parsePriceInput(input.amount);
  if (!amount) throw new Error('Enter the price in rupees, for example 7500 or 7500.00.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) throw new Error('Choose the date the new price starts.');
  if (input.audience !== 'public' && input.audience !== 'wholesale') throw new Error('Choose who the price is for.');
  const [product] = await sqlp()`SELECT kind FROM platform_products WHERE code = ${input.productCode}`;
  if (!product) throw new Error('Choose what the price is for.');
  const kind = String(product.kind);
  if (kind === 'ai_pack') {
    if (input.audience !== 'public') throw new Error('AI credits are sold only by BookOne, so an AI pack has no partner price.');
    if (input.period !== 'once') throw new Error('An AI pack is sold once.');
  } else if (input.period !== 'month' && input.period !== 'year') {
    throw new Error('The licence and add-ons are priced by the month or by the year.');
  }
  const [today] = await sqlp()`SELECT public.colombo_today()::text AS d`;
  if (input.effectiveFrom < String(today?.d ?? '')) throw new Error('A new price starts today or later, never in the past.');
  const [clash] = await sqlp()`
    SELECT 1 FROM platform_prices
     WHERE product_code = ${input.productCode} AND audience = ${input.audience} AND period = ${input.period}
       AND effective_from = ${input.effectiveFrom}::date`;
  if (clash) throw new Error('There is already a price from that date. Choose another date.');
  await sqlp()`
    INSERT INTO platform_prices (product_code, audience, period, amount, effective_from, note, created_by)
    VALUES (${input.productCode}, ${input.audience}, ${input.period}, ${amount}::numeric, ${input.effectiveFrom}::date,
            ${input.note || null}, ${input.actorUserId}::uuid)`;
}

export async function saveBillingSettings(input: { trialDays: number; vatRateBp: number; actorUserId: string }): Promise<void> {
  if (!Number.isInteger(input.trialDays) || input.trialDays < 1 || input.trialDays > 90) throw new Error('A trial is 1 to 90 days.');
  if (!Number.isInteger(input.vatRateBp) || input.vatRateBp < 0 || input.vatRateBp > 5000) throw new Error('Enter a VAT rate from 0 to 50 %.');
  await sqlp()`
    UPDATE platform_billing_settings SET trial_days = ${input.trialDays}, vat_rate_bp = ${input.vatRateBp},
           updated_at = now(), updated_by = ${input.actorUserId}::uuid
     WHERE id = 1`;
}

// ---------- Subscriptions ----------

export type SubscriptionListRow = {
  tenantId: string;
  name: string;
  slug: string;
  companyStatus: string;
  subscriptionId: string | null;
  status: string | null;
  /** The company this one is an extra company of, when it is not the licence company. */
  extraOf: { tenantId: string; name: string } | null;
  trialEndsAt: string | null;
  billingPeriod: string | null;
  /** The reseller that bills it. */
  reseller: string | null;
  statusChangedAt: string | null;
};

export async function listSubscriptions(): Promise<SubscriptionListRow[]> {
  const rows = await sqlp()`
    SELECT t.id, t.name, t.slug, t.status AS company_status, s.id AS sub_id, s.status, s.trial_ends_at, s.billing_period,
           s.status_changed_at, s.tenant_id AS licence_tenant, lt.name AS licence_name,
           (SELECT coalesce(o.trading_name, o.legal_name) FROM partner_orgs o WHERE o.id = s.reseller_partner_id AND s.billing_owner = 'reseller') AS reseller
      FROM tenants t
      LEFT JOIN platform_subscriptions s ON s.id = public.tenant_subscription_id(t.id)
      LEFT JOIN tenants lt ON lt.id = s.tenant_id
     WHERE t.voided_at IS NULL AND coalesce(t.status, 'active') <> 'archived'
     ORDER BY t.name`;
  return rows.map((r) => ({
    tenantId: text(r.id),
    name: text(r.name),
    slug: text(r.slug),
    companyStatus: text(r.company_status) || 'active',
    subscriptionId: r.sub_id ? String(r.sub_id) : null,
    status: r.status ? String(r.status) : null,
    extraOf: r.licence_tenant && String(r.licence_tenant) !== String(r.id) ? { tenantId: String(r.licence_tenant), name: text(r.licence_name) } : null,
    trialEndsAt: iso(r.trial_ends_at),
    billingPeriod: r.billing_period ? String(r.billing_period) : null,
    reseller: r.reseller ? String(r.reseller) : null,
    statusChangedAt: iso(r.status_changed_at),
  }));
}

export type SubscriptionDetail = {
  id: string;
  tenantId: string;
  tenantName: string;
  status: string;
  reason: string | null;
  note: string | null;
  billingPeriod: string;
  /** The reseller that bills this company, when BookOne does not. */
  reseller: { id: string; name: string } | null;
  trialEndsAt: string | null;
  createdAt: string;
  licencePrice: { amount: string; period: string; audience: string } | null;
  items: Array<{
    id: string;
    productCode: string;
    relatedTenantId: string | null;
    relatedTenantName: string | null;
    startsAt: string;
    endsAt: string | null;
    price: string | null;
  }>;
  history: Array<{ at: string; from: string | null; to: string; reason: string | null; note: string | null; actor: string | null }>;
};

/** The subscription that covers a company (its own, or the one it is an extra company on), with add-ons and history. */
export async function subscriptionForTenant(tenantId: string): Promise<SubscriptionDetail | null> {
  try {
    const [s] = await sqlp()`
      SELECT s.*, t.name AS tenant_name, p.amount::text AS price_amount, p.period AS price_period, p.audience AS price_audience,
             coalesce(o.trading_name, o.legal_name) AS reseller_name
        FROM platform_subscriptions s
        LEFT JOIN partner_orgs o ON o.id = s.reseller_partner_id AND s.billing_owner = 'reseller'
        JOIN tenants t ON t.id = s.tenant_id
        LEFT JOIN platform_prices p ON p.id = s.licence_price_id
       WHERE s.id = public.tenant_subscription_id(${tenantId}::uuid)`;
    if (!s) return null;
    const items = await sqlp()`
      SELECT i.id, i.product_code, i.related_tenant_id, t.name AS related_name, i.starts_at, i.ends_at, p.amount::text AS price
        FROM platform_subscription_items i
        LEFT JOIN tenants t ON t.id = i.related_tenant_id
        LEFT JOIN platform_prices p ON p.id = i.price_id
       WHERE i.subscription_id = ${s.id}
       ORDER BY i.starts_at DESC`;
    const history = await sqlp()`
      SELECT e.created_at, e.from_status, e.to_status, e.reason, e.note, u.email AS actor
        FROM platform_subscription_events e
        LEFT JOIN users u ON u.id = e.actor_user_id
       WHERE e.subscription_id = ${s.id}
       ORDER BY e.created_at DESC, e.seq DESC
       LIMIT 200`;
    return {
      id: text(s.id),
      tenantId: text(s.tenant_id),
      tenantName: text(s.tenant_name),
      status: text(s.status),
      reason: s.status_reason ? String(s.status_reason) : null,
      note: s.status_note ? String(s.status_note) : null,
      billingPeriod: text(s.billing_period) || 'month',
      reseller: s.reseller_name ? { id: text(s.reseller_partner_id), name: text(s.reseller_name) } : null,
      trialEndsAt: iso(s.trial_ends_at),
      createdAt: iso(s.created_at) ?? '',
      licencePrice: s.price_amount ? { amount: text(s.price_amount), period: text(s.price_period), audience: text(s.price_audience) } : null,
      items: items.map((i) => ({
        id: text(i.id),
        productCode: text(i.product_code),
        relatedTenantId: i.related_tenant_id ? String(i.related_tenant_id) : null,
        relatedTenantName: i.related_name ? String(i.related_name) : null,
        startsAt: iso(i.starts_at) ?? '',
        endsAt: iso(i.ends_at),
        price: i.price ? String(i.price) : null,
      })),
      history: history.map((e) => ({
        at: iso(e.created_at) ?? '',
        from: e.from_status ? String(e.from_status) : null,
        to: text(e.to_status),
        reason: e.reason ? String(e.reason) : null,
        note: e.note ? String(e.note) : null,
        actor: e.actor ? String(e.actor) : null,
      })),
    };
  } catch (error) {
    if (missingBilling(error)) return null;
    throw error;
  }
}

/** An operator changes a subscription's status (guard G26 part 1 also checks it). */
export async function setSubscriptionStatus(input: {
  subscriptionId: string;
  status: string;
  reason: string | null;
  note: string;
  actorUserId: string;
}): Promise<{ tenantId: string; from: string }> {
  if (!(OPERATOR_SUBSCRIPTION_STATUSES as readonly string[]).includes(input.status)) throw new Error('Choose a status.');
  const reason = input.reason && reasonsFor(input.status).includes(input.reason) ? input.reason : null;
  if (statusNeedsReason(input.status) && !reason) throw new Error('Choose why.');
  const [current] = await sqlp()`SELECT tenant_id, status FROM platform_subscriptions WHERE id = ${input.subscriptionId}::uuid`;
  if (!current) throw new Error('Subscription not found.');
  if (String(current.status) === input.status) throw new Error('The subscription already has that status.');
  await sqlp()`
    UPDATE platform_subscriptions
       SET status = ${input.status}, status_reason = ${reason}, status_note = ${input.note || null},
           status_changed_by = ${input.actorUserId}::uuid
     WHERE id = ${input.subscriptionId}::uuid`;
  return { tenantId: String(current.tenant_id), from: String(current.status) };
}

/** An operator moves a trial's end (only while it is a trial). */
export async function setTrialEnd(input: { subscriptionId: string; endsOn: string }): Promise<{ tenantId: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.endsOn)) throw new Error('Choose the day the trial ends.');
  const [current] = await sqlp()`SELECT tenant_id, status FROM platform_subscriptions WHERE id = ${input.subscriptionId}::uuid`;
  if (!current) throw new Error('Subscription not found.');
  if (String(current.status) !== 'trial') throw new Error('Only a running trial can be extended.');
  const [today] = await sqlp()`SELECT public.colombo_today()::text AS d`;
  if (input.endsOn < String(today?.d ?? '')) throw new Error('The trial cannot end in the past.');
  // The trial ends at the end of that day in Sri Lanka.
  await sqlp()`
    UPDATE platform_subscriptions
       SET trial_ends_at = ((${input.endsOn}::date + 1)::timestamp AT TIME ZONE 'Asia/Colombo')
     WHERE id = ${input.subscriptionId}::uuid`;
  return { tenantId: String(current.tenant_id) };
}

export async function setBillingPeriod(input: { subscriptionId: string; period: string }): Promise<{ tenantId: string }> {
  if (input.period !== 'month' && input.period !== 'year') throw new Error('Choose monthly or yearly.');
  const rows = await sqlp()`
    UPDATE platform_subscriptions SET billing_period = ${input.period} WHERE id = ${input.subscriptionId}::uuid RETURNING tenant_id`;
  if (!rows[0]) throw new Error('Subscription not found.');
  return { tenantId: String(rows[0].tenant_id) };
}

/** A company with no subscription gets one: a trial, or complimentary with a reason. */
export async function startSubscription(input: {
  tenantId: string;
  kind: 'trial' | 'complimentary';
  reason: string | null;
  note: string;
  actorUserId: string;
}): Promise<void> {
  let covered;
  try {
    [covered] = await sqlp()`SELECT public.tenant_subscription_id(${input.tenantId}::uuid) AS id`;
  } catch (error) {
    if (missingBilling(error) || (error instanceof Error && /tenant_subscription_id/.test(error.message))) return; // before 096
    throw error;
  }
  if (covered?.id) throw new Error('This company already has a subscription.');
  if (input.kind === 'trial') {
    await sqlp()`SELECT public.platform_start_trial(${input.tenantId}::uuid, ${input.actorUserId}::uuid)`;
    return;
  }
  const reason = input.reason && reasonsFor('complimentary').includes(input.reason) ? input.reason : null;
  if (!reason) throw new Error('Choose why the company is complimentary.');
  await sqlp()`
    INSERT INTO platform_subscriptions (tenant_id, status, status_reason, status_note, status_changed_by)
    VALUES (${input.tenantId}::uuid, 'complimentary', ${reason}, ${input.note || null}, ${input.actorUserId}::uuid)`;
}

/** Control Room's audit trail (platform_audit_events) for billing changes. */
export async function writeBillingAudit(input: {
  actorUserId: string;
  tenantId: string | null;
  action: string;
  summary: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  await sqlp()`
    INSERT INTO platform_audit_events (actor_user_id, target_tenant_id, action, summary, meta)
    VALUES (${input.actorUserId}::uuid, ${input.tenantId}::uuid, ${input.action}, ${input.summary.slice(0, 500)},
            ${input.meta ? JSON.stringify(input.meta) : null}::jsonb)`;
}
