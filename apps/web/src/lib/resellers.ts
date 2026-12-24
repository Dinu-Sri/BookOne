import 'server-only';
import { platformSql } from '@bookone/db';
import { longDate } from '@/lib/billing-words';
import { resellerSettings } from '@/lib/platform-invoices';
import { RESELLER_MAY, RESELLER_NEVER } from '@/lib/reseller-words';
import { supportErrorText, tellCompanySide, tellPartnerSide } from '@/lib/support-links';

/**
 * Resellers and their clients (docs/PARTNER_PROGRAMME_DESIGN.md section 11 and 11.9; migration 109, guard G26 part 6): a
 * reseller invites a company, the company's owner or admin accepts, and BookOne then bills the reseller instead of the
 * company. The database keeps the rules and the dates; this module tells both sides of every change once. The money is in
 * lib/reseller-invoices.ts.
 */
const sqlp = () => platformSql();
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export function resellerErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/reseller_links_pair_uq/.test(message)) return 'This company and this reseller already have an open invitation or link.';
  return supportErrorText(error);
}

export type ResellerLink = {
  id: string;
  tenantId: string;
  tenantName: string;
  partnerId: string;
  partnerName: string;
  partnerEmail: string;
  partnerPhone: string;
  status: string;
  /** The company agreed that the reseller manages its package, add-ons and people requests (migration 114). */
  manages: boolean;
  /** The reseller created the company; it waits for its owner while the link is proposed. */
  createdCompany: boolean;
  note: string | null;
  /** The company's BookOne subscription: trial, active, … */
  subscription: string | null;
  startsOn: string | null;
  endsOn: string | null;
  endedOn: string | null;
  endKind: string | null;
  endReason: string | null;
  createdAt: string;
};

const linkSelect = (where: ReturnType<ReturnType<typeof sqlp>>) => sqlp()`
  SELECT l.*, t.name AS tenant_name, coalesce(o.trading_name, o.legal_name) AS partner_name, o.email AS partner_email, o.phone AS partner_phone,
         s.status AS subscription
    FROM reseller_links l JOIN tenants t ON t.id = l.tenant_id JOIN partner_orgs o ON o.id = l.partner_id
    LEFT JOIN platform_subscriptions s ON s.tenant_id = l.tenant_id
   WHERE ${where} ORDER BY l.created_at DESC`;

const toLink = (r: Record<string, unknown>): ResellerLink => ({
  id: String(r.id),
  tenantId: String(r.tenant_id),
  tenantName: String(r.tenant_name),
  partnerId: String(r.partner_id),
  partnerName: String(r.partner_name),
  partnerEmail: String(r.partner_email ?? ''),
  partnerPhone: String(r.partner_phone ?? ''),
  status: String(r.status),
  manages: Boolean(r.manages),
  createdCompany: Boolean(r.created_company),
  note: r.note ? String(r.note) : null,
  subscription: r.subscription ? String(r.subscription) : null,
  startsOn: day(r.started_on ?? r.starts_on),
  endsOn: day(r.ends_on),
  endedOn: day(r.ended_on),
  endKind: r.end_kind ? String(r.end_kind) : null,
  endReason: r.end_reason ? String(r.end_reason) : null,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
});

export const resellerClients = async (partnerId: string) => (await linkSelect(sqlp()`l.partner_id = ${partnerId}`)).map(toLink);

export type CompanyReseller = {
  current: ResellerLink | null;
  planned: ResellerLink | null;
  invitations: ResellerLink[];
  /** The reseller has not paid BookOne for so long that the company may move to direct billing today. */
  canLeaveNow: boolean;
};

export async function companyReseller(tenantId: string): Promise<CompanyReseller> {
  const links = (await linkSelect(sqlp()`l.tenant_id = ${tenantId} AND l.status IN ('proposed', 'scheduled', 'active')`)).map(toLink);
  const current = links.find((l) => l.status === 'active') ?? null;
  const [r] = current
    ? await sqlp()`SELECT public.reseller_days_overdue(${current.partnerId}) >= reseller_direct_after_days AS now FROM platform_billing_settings WHERE id = 1`
    : [];
  return { current, planned: links.find((l) => l.status === 'scheduled') ?? null, invitations: links.filter((l) => l.status === 'proposed'), canLeaveNow: Boolean(r?.now) };
}

/** What a reseller pays BookOne a month, before VAT. */
export async function wholesalePrices(): Promise<Array<{ code: string; amount: string }>> {
  const rows = await sqlp()`
    SELECT DISTINCT ON (p.product_code) p.product_code, p.amount::text AS amount FROM platform_prices p
     WHERE p.audience = 'wholesale' AND p.period = 'month' AND p.effective_from <= public.colombo_today()
     ORDER BY p.product_code, p.effective_from DESC`;
  const order = ['licence', 'extra_company', 'extra_website'];
  return rows.map((r) => ({ code: String(r.product_code), amount: String(r.amount) })).sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
}

export async function applyForReseller(partnerId: string): Promise<void> {
  await sqlp()`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'reseller') ON CONFLICT (partner_id, role) DO NOTHING`;
}

/**
 * Invites the companies this person owns or runs. It always answers the same, so an email cannot be used to find out who
 * uses BookOne. A complimentary company, an extra company and the reseller's own company are left out.
 */
export async function inviteClient(input: { partnerId: string; userId: string; email: string; note: string }): Promise<void> {
  const email = input.email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter the email of the company’s owner or an admin.');
  const rows = await sqlp()`
    SELECT DISTINCT t.id, t.name FROM users u JOIN tenant_memberships m ON m.user_id = u.id JOIN tenants t ON t.id = m.tenant_id
      JOIN platform_subscriptions s ON s.tenant_id = t.id AND s.status <> 'complimentary'
     WHERE lower(u.email) = ${email} AND t.voided_at IS NULL AND public.access_grant_can_decide(t.id, u.id, false)
       AND NOT public.partner_owns_company(${input.partnerId}, t.id)
       AND t.id IS DISTINCT FROM (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1) LIMIT 5`;
  for (const t of rows) {
    const [l] = await sqlp()`
      INSERT INTO reseller_links (tenant_id, partner_id, proposed_by, note)
      VALUES (${t.id}, ${input.partnerId}, ${input.userId}, ${input.note.trim().slice(0, 500) || null})
      ON CONFLICT (tenant_id, partner_id) WHERE status IN ('proposed', 'scheduled', 'active') DO NOTHING
      RETURNING id, (SELECT coalesce(trading_name, legal_name) FROM partner_orgs WHERE id = ${input.partnerId}) AS name`;
    if (l) await tellCompanySide(String(t.id), `${String(l.name)} would like to bill you for BookOne`, `You would pay ${String(l.name)} instead of BookOne, and it may ${RESELLER_MAY}. ${RESELLER_NEVER} Accept or decline in Company → Subscription of ${String(t.name)}.`, `reseller_invite:${String(l.id)}`);
  }
}

async function ownLink(input: { linkId: string; tenantId?: string; partnerId?: string }): Promise<void> {
  const [l] = await sqlp()`SELECT tenant_id, partner_id FROM reseller_links WHERE id = ${input.linkId}`;
  if (!l || (input.tenantId ? String(l.tenant_id) !== input.tenantId : String(l.partner_id) !== input.partnerId)) throw new Error('That reseller link was not found.');
}

/** The company accepts or declines. Returns the link's new status: active, scheduled or declined. */
export async function answerReseller(input: { linkId: string; tenantId: string; userId: string; accept: boolean }): Promise<string> {
  await ownLink(input);
  let status = 'declined';
  if (input.accept) {
    const [r] = await sqlp()`SELECT public.reseller_link_accept(${input.linkId}, ${input.userId}) AS status`;
    status = String(r!.status);
  } else {
    const rows = await sqlp()`
      UPDATE reseller_links SET status = 'declined', ended_by = ${input.userId}, end_reason = 'The company declined.'
       WHERE id = ${input.linkId} AND status = 'proposed' AND public.access_grant_can_decide(tenant_id, ${input.userId}, false) RETURNING id`;
    if (!rows[0]) throw new Error('Only an owner or admin answers, and only once.');
  }
  await tellResellerChanges();
  return status;
}

export async function withdrawInvitation(input: { linkId: string; partnerId: string; by: string }): Promise<void> {
  await ownLink(input);
  // A company the reseller created, that nobody joined, is put away with it (migration 114).
  const rows = await sqlp()`UPDATE reseller_links SET status = 'withdrawn', ended_by = ${input.by}, end_reason = 'Withdrawn.' WHERE id = ${input.linkId} AND status = 'proposed' RETURNING id`;
  if (!rows[0]) throw new Error('This has already been answered.');
}

/** Either side ends it, from the 1st of next month (a company whose reseller is long overdue: today). Returns the day. */
export async function leaveReseller(input: { linkId: string; by: string; reason: string; tenantId?: string; partnerId?: string }): Promise<string> {
  await ownLink(input);
  if (!input.reason.trim()) throw new Error('Say why.');
  const [r] = await sqlp()`SELECT public.reseller_link_leave(${input.linkId}, ${input.by}, ${input.reason.trim().slice(0, 500)})::text AS d`;
  await tellResellerChanges();
  return String(r!.d);
}

export async function keepReseller(tenantId: string, userId: string): Promise<void> {
  await sqlp()`SELECT public.reseller_link_keep(${tenantId}, ${userId})`;
  await tellResellerChanges();
}

/** Each change of a link is told once to both sides: by the action that made it, or by the housekeeping. */
export async function tellResellerChanges(): Promise<number> {
  const rows = await linkSelect(sqlp()`l.told_at IS NULL AND l.status <> 'proposed'`);
  const grace = rows.length ? (await resellerSettings()).graceDays : 0;
  for (const r of rows) {
    const l = toLink(r);
    const claimed = await sqlp()`UPDATE reseller_links SET told_at = now() WHERE id = ${l.id} AND told_at IS NULL RETURNING id`;
    if (!claimed[0] || l.status === 'withdrawn') continue;
    const key = `reseller_link:${l.id}:${l.status}:${l.endsOn ?? ''}:${Date.now()}`;
    const [company, partner] =
      l.status === 'active' && l.endsOn
        ? [`${l.partnerName} stops billing you for BookOne on ${longDate(l.endsOn)}`, `You stop billing ${l.tenantName} for BookOne on ${longDate(l.endsOn)}`]
        : l.status === 'active'
          ? [`${l.partnerName} bills you for BookOne now`, `You bill ${l.tenantName} for BookOne now`]
          : l.status === 'scheduled'
            ? [`${l.partnerName} bills you for BookOne from ${longDate(l.startsOn)}`, `You bill ${l.tenantName} for BookOne from ${longDate(l.startsOn)}`]
            : l.status === 'ended'
              ? ['BookOne bills you directly now', `You no longer bill ${l.tenantName} for BookOne`]
              : l.status === 'declined'
                ? [`You declined to be billed by ${l.partnerName}`, `${l.tenantName} declined to be billed by you`]
                : [`The invitation from ${l.partnerName} lapsed`, `Your invitation to ${l.tenantName} lapsed`];
    const next =
      l.status === 'ended'
        ? l.endKind === 'left'
          ? 'BookOne sends your next invoice, at its public price. Nothing in your company changes.'
          : `Your company is safe and nothing in it changes. BookOne sends its first invoice in ${grace} days, at its public price.`
        : l.status === 'active' && !l.endsOn
          ? `BookOne sends you no licence invoice while this lasts; ${l.partnerName} does. AI credits you still buy from BookOne.`
          : '';
    await tellCompanySide(l.tenantId, company, [l.endReason, next, 'See Company → Subscription.'].filter(Boolean).join('\n\n'), `${key}:c`);
    await tellPartnerSide(l.partnerId, partner, l.endReason ?? 'See Clients in the Partner Hub.', `${key}:p`);
  }
  return rows.length;
}
