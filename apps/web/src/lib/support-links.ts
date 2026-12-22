import 'server-only';
import { platformSql } from '@bookone/db';
import { notifyInApp, queueEmail } from '@/lib/notify';

/**
 * Support partners (docs/PARTNER_PROGRAMME_DESIGN.md 10.2, 10.7; migration 107, guard G27 part 2): a company and a partner
 * agree on one support partner per company; a change starts at the company's next billing period. The database keeps the
 * rules and the dates; this module checks nothing twice and tells both sides of every change once.
 */
const sqlp = () => platformSql();
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** A refusal from the support rules, in plain words. */
export function supportErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/support_links_pair_uq/.test(message)) return 'This company and this partner already have an open invitation or link.';
  if (/emergency_access_open_uq/.test(message)) return 'There is already an emergency request for this company waiting for a second operator.';
  const m = /^(?:(?:COREGUARD )?G\d+|support|partners):\s*(.+)$/.exec(message);
  const text = m ? m[1]! : message;
  return text.charAt(0).toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? '' : '.');
}

export type SupportLink = {
  id: string;
  tenantId: string;
  tenantName: string;
  partnerId: string;
  partnerName: string;
  status: string;
  proposedByKind: string;
  note: string | null;
  startsOn: string | null;
  endsOn: string | null;
  endReason: string | null;
  createdAt: string;
};

const linkSelect = (where: ReturnType<ReturnType<typeof sqlp>>) => sqlp()`
  SELECT l.*, t.name AS tenant_name, coalesce(o.trading_name, o.legal_name) AS partner_name
    FROM support_links l JOIN tenants t ON t.id = l.tenant_id JOIN partner_orgs o ON o.id = l.partner_id
   WHERE ${where} ORDER BY l.created_at DESC`;

const toLink = (r: Record<string, unknown>): SupportLink => ({
  id: String(r.id),
  tenantId: String(r.tenant_id),
  tenantName: String(r.tenant_name),
  partnerId: String(r.partner_id),
  partnerName: String(r.partner_name),
  status: String(r.status),
  proposedByKind: String(r.proposed_by_kind),
  note: r.note ? String(r.note) : null,
  startsOn: day(r.starts_on),
  endsOn: day(r.ends_on),
  endReason: r.end_reason ? String(r.end_reason) : null,
  createdAt: iso(r.created_at)!,
});

export const companyLinks = async (tenantId: string) => (await linkSelect(sqlp()`l.tenant_id = ${tenantId}`)).map(toLink);
export const partnerLinks = async (partnerId: string) => (await linkSelect(sqlp()`l.partner_id = ${partnerId}`)).map(toLink);

// ---------- Directory and profile ----------

export type DirectoryPartner = {
  id: string;
  name: string;
  district: string | null;
  tier: string;
  summary: string;
  languages: string[];
  industries: string[];
  /** Average rating and how many, shown from three ratings. */
  rating: number | null;
  ratings: number;
};

export async function supportDirectory(): Promise<DirectoryPartner[]> {
  const rows = await sqlp()`
    SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name, o.district, o.tier, s.summary, s.languages, s.industries,
           r.avg, coalesce(r.n, 0) AS n
      FROM support_profiles s JOIN partner_orgs o ON o.id = s.partner_id
      LEFT JOIN LATERAL (SELECT avg(csat_score) AS avg, count(csat_score)::int AS n FROM support_tickets WHERE partner_id = o.id) r ON true
     WHERE s.listed AND public.is_support_partner(o.id)
     ORDER BY name`;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    district: r.district ? String(r.district) : null,
    tier: String(r.tier),
    summary: String(r.summary),
    languages: r.languages as string[],
    industries: r.industries as string[],
    rating: Number(r.n) >= 3 ? Math.round(Number(r.avg) * 10) / 10 : null,
    ratings: Number(r.n),
  }));
}

export type SupportProfile = { summary: string; languages: string[]; industries: string[]; listed: boolean };

export async function supportProfile(partnerId: string): Promise<SupportProfile | null> {
  const [r] = await sqlp()`SELECT * FROM support_profiles WHERE partner_id = ${partnerId}`;
  return r ? { summary: String(r.summary), languages: r.languages as string[], industries: r.industries as string[], listed: Boolean(r.listed) } : null;
}

export async function saveSupportProfile(partnerId: string, userId: string, p: SupportProfile): Promise<void> {
  if (p.summary.trim().length < 20) throw new Error('Say in a sentence or two what you help with (at least 20 letters).');
  if (p.languages.length === 0) throw new Error('Choose at least one language.');
  await sqlp()`
    INSERT INTO support_profiles (partner_id, summary, languages, industries, listed, updated_by)
    VALUES (${partnerId}, ${p.summary.trim().slice(0, 600)}, ${p.languages}, ${p.industries.slice(0, 10)}, ${p.listed}, ${userId})
    ON CONFLICT (partner_id) DO UPDATE SET summary = excluded.summary, languages = excluded.languages, industries = excluded.industries,
      listed = excluded.listed, updated_by = excluded.updated_by, updated_at = now()`;
}

/** The partner applies for the support role: the role row; its terms are accepted with acceptNewTerms (lib/partners). */
export async function applyForSupport(partnerId: string): Promise<void> {
  await sqlp()`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'support') ON CONFLICT (partner_id, role) DO NOTHING`;
}

// ---------- Choosing, inviting, answering, ending ----------

export async function chooseSupportPartner(input: { tenantId: string; userId: string; partnerId: string; note: string }): Promise<void> {
  const [l] = await sqlp()`
    INSERT INTO support_links (tenant_id, partner_id, proposed_by_kind, proposed_by, note)
    VALUES (${input.tenantId}, ${input.partnerId}, 'company', ${input.userId}, ${input.note.trim().slice(0, 500) || null})
    RETURNING id, (SELECT name FROM tenants WHERE id = ${input.tenantId}) AS name`;
  await tellPartnerSide(input.partnerId, `${String(l!.name)} asks you to be its support partner`, `Accept or decline in Clients.${input.note.trim() ? `\n\n${input.note.trim()}` : ''}`, `support_ask:${String(l!.id)}`);
}

/**
 * A partner invites the companies this person owns or runs. It always answers the same, so an email cannot be used to
 * find out who uses BookOne.
 */
export async function inviteCompany(input: { partnerId: string; userId: string; email: string; note: string }): Promise<void> {
  const email = input.email.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter the email of the company’s owner or an admin.');
  const rows = await sqlp()`
    SELECT DISTINCT t.id, t.name FROM users u JOIN tenant_memberships m ON m.user_id = u.id JOIN tenants t ON t.id = m.tenant_id
     WHERE lower(u.email) = ${email} AND t.voided_at IS NULL AND public.access_grant_can_decide(t.id, u.id, false) LIMIT 5`;
  for (const t of rows) {
    const [l] = await sqlp()`
      INSERT INTO support_links (tenant_id, partner_id, proposed_by_kind, proposed_by, note)
      VALUES (${t.id}, ${input.partnerId}, 'partner', ${input.userId}, ${input.note.trim().slice(0, 500) || null})
      ON CONFLICT (tenant_id, partner_id) WHERE status IN ('proposed', 'scheduled', 'active') DO NOTHING
      RETURNING id, (SELECT coalesce(trading_name, legal_name) FROM partner_orgs WHERE id = ${input.partnerId}) AS name`;
    if (l) await tellCompanySide(String(t.id), `${String(l.name)} would like to be your support partner`, `Accept or decline in Company → Support partner of ${String(t.name)}.`, `support_invite:${String(l.id)}`);
  }
}

/** The other side answers. Returns the link's new status: active, scheduled or declined. */
export async function answerLink(input: { linkId: string; by: string; accept: boolean; tenantId?: string; partnerId?: string }): Promise<string> {
  await ownLink(input);
  let status = 'declined';
  if (input.accept) {
    const [r] = await sqlp()`SELECT public.support_link_accept(${input.linkId}, ${input.by}) AS status`;
    status = String(r!.status);
  } else {
    const rows = await sqlp()`UPDATE support_links SET status = 'declined', decided_by = ${input.by}, decided_at = now() WHERE id = ${input.linkId} AND status = 'proposed' RETURNING id`;
    if (!rows[0]) throw new Error('This has already been answered.');
  }
  await tellLinkChanges();
  return status;
}

export async function withdrawLink(input: { linkId: string; by: string; tenantId?: string; partnerId?: string }): Promise<void> {
  await ownLink(input);
  const rows = await sqlp()`
    UPDATE support_links SET status = 'withdrawn', ended_by = ${input.by}, end_reason = 'Withdrawn.'
     WHERE id = ${input.linkId} AND status = 'proposed' AND proposed_by_kind = ${input.tenantId ? 'company' : 'partner'} RETURNING id`;
  if (!rows[0]) throw new Error('This has already been answered.');
}

/** Ends the link, now or from the next billing period. Returns the date it ends. */
export async function leaveLink(input: { linkId: string; by: string; reason: string; tenantId?: string; partnerId?: string }): Promise<string> {
  await ownLink(input);
  if (!input.reason.trim()) throw new Error('Say why.');
  const [r] = await sqlp()`SELECT public.support_link_leave(${input.linkId}, ${input.by}, ${input.reason.trim().slice(0, 500)})::text AS d`;
  await tellLinkChanges();
  return String(r!.d);
}

export async function keepSupportPartner(tenantId: string, userId: string): Promise<void> {
  await sqlp()`SELECT public.support_link_keep(${tenantId}, ${userId})`;
  await tellLinkChanges();
}

async function ownLink(input: { linkId: string; tenantId?: string; partnerId?: string }): Promise<void> {
  const [l] = await sqlp()`SELECT tenant_id, partner_id FROM support_links WHERE id = ${input.linkId}`;
  if (!l || (input.tenantId ? String(l.tenant_id) !== input.tenantId : String(l.partner_id) !== input.partnerId)) throw new Error('That support partner link was not found.');
}

// ---------- Telling both sides ----------

/** The partner's owners and admins, in the Hub and by email. */
export async function tellPartnerSide(partnerId: string, title: string, body: string, dedupe: string, link = '/hub/clients', agents = false): Promise<void> {
  const rows = await sqlp()`
    SELECT DISTINCT m.user_id, coalesce(u.email, m.email) AS email FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
     WHERE m.partner_id = ${partnerId} AND m.status = 'active' AND m.hub_role = ANY (${agents ? ['owner', 'admin', 'agent'] : ['owner', 'admin']})`;
  for (const r of rows) {
    await notifyInApp({ userId: String(r.user_id), partnerId, title, body, link });
    await queueEmail({ to: String(r.email), userId: String(r.user_id), template: 'support', subject: title, body, dedupeKey: `${dedupe}:${String(r.user_id)}` });
  }
}

/** The company's owners and admins, by email (the app itself shows it on Company → Support partner). */
export async function tellCompanySide(tenantId: string, title: string, body: string, dedupe: string): Promise<void> {
  const rows = await sqlp()`
    SELECT DISTINCT u.id, u.email FROM tenant_memberships m JOIN users u ON u.id = m.user_id
     WHERE m.tenant_id = ${tenantId} AND m.kind = 'member' AND public.access_grant_can_decide(m.tenant_id, m.user_id, false)`;
  for (const r of rows) await queueEmail({ to: String(r.email), template: 'support', subject: title, body, dedupeKey: `${dedupe}:${String(r.id)}` });
}

const longDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** Each change of a link is told once to both sides: by the action that made it, or by the housekeeping. */
export async function tellLinkChanges(): Promise<number> {
  const rows = await linkSelect(sqlp()`l.told_at IS NULL AND l.status <> 'proposed'`);
  for (const r of rows) {
    const l = toLink(r);
    const claimed = await sqlp()`UPDATE support_links SET told_at = now() WHERE id = ${l.id} AND told_at IS NULL RETURNING id`;
    if (!claimed[0] || l.status === 'withdrawn') continue;
    const key = `support_link:${l.id}:${l.status}:${l.endsOn ?? ''}:${Date.now()}`;
    const [company, partner] =
      l.status === 'active' && l.endsOn
        ? [`${l.partnerName} stops being your support partner on ${longDay(l.endsOn)}`, `You stop supporting ${l.tenantName} on ${longDay(l.endsOn)}`]
        : l.status === 'active'
          ? [`${l.partnerName} is your support partner now`, `You are ${l.tenantName}'s support partner now`]
          : l.status === 'scheduled'
            ? [`${l.partnerName} becomes your support partner on ${longDay(l.startsOn)}`, `You become ${l.tenantName}'s support partner on ${longDay(l.startsOn)}`]
            : l.status === 'ended'
              ? [`${l.partnerName} is no longer your support partner`, `You are no longer ${l.tenantName}'s support partner`]
              : l.status === 'declined'
                ? [`The invitation from ${l.partnerName} was declined or your request was not accepted`, `The support partner link with ${l.tenantName} was declined`]
                : [`The support partner link with ${l.partnerName} lapsed`, `The support partner link with ${l.tenantName} lapsed`];
    const after = l.status === 'ended' ? '\n\nBookOne support answers its tickets unless another support partner was chosen. Access given for support has ended.' : '';
    await tellCompanySide(l.tenantId, company, `${l.endReason ?? 'See Company → Support partner.'}${after}`, `${key}:c`);
    await tellPartnerSide(l.partnerId, partner, l.endReason ?? 'See Clients in the Partner Hub.', `${key}:p`);
  }
  return rows.length;
}

/** With the housekeeping: planned changes on their date, unanswered proposals, resolved tickets, old requests; then the notices. */
export async function sweepSupport(): Promise<number> {
  try {
    const [r] = await sqlp()`SELECT public.support_sweep() AS n`;
    return Number(r?.n ?? 0) + (await tellLinkChanges());
  } catch (error) {
    if (error instanceof Error && /support_sweep/.test(error.message) && /does not exist/.test(error.message)) return 0;
    throw error;
  }
}

/** Owners and admins of the company: they choose its support partner and see every ticket. */
export async function isCompanyManager(tenantId: string, userId: string): Promise<boolean> {
  const [r] = await sqlp()`SELECT public.access_grant_can_decide(${tenantId}, ${userId}, false) AS ok`;
  return Boolean(r?.ok);
}
