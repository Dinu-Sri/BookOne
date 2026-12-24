import 'server-only';
import { platformSql } from '@bookone/db';
import { grantsFromTemplateKey } from '@bookone/auth';
import { notifyInApp } from '@/lib/notify';

/**
 * Access grants (docs/PARTNER_PROGRAMME_DESIGN.md section 8; migration 106, guard G27; CoreGuard CG-R05).
 *
 * A company gives a partner access to its books (Company → Access → Give access), or approves the partner's request
 * (Hub → Clients → Request access), for a purpose, in one of its jobs, for a limited time. While the grant is live each
 * covered partner member may open the books (Hub → Clients → Open books): an external membership in the grant's job,
 * which the session re-checks on every request (packages/auth `andMem`, `access_grant_live`). Everything an external
 * member changes carries the grant (audit_log.via_grant_id) and, with every page it opens, is in the company's access log.
 * The database enforces the rules (G27); this module writes through the platform login after checking who is asking.
 */
const sqlp = () => platformSql();
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

/** Plain refusals from guard G27 ("COREGUARD G27: …"). */
export function grantErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/tenant_memberships_user_alive_uidx/.test(message)) return 'You already work in this company. Open it from the company menu.';
  const m = /^(?:COREGUARD )?G27:\s*(.+)$/.exec(message);
  if (m) return m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1) + (m[1]!.endsWith('.') ? '' : '.');
  return message;
}

export const PURPOSE_WORDS: Record<string, string> = {
  ticket: 'Support ticket',
  order: 'Service order',
  engagement: 'Ongoing work',
  support: 'Support partner',
  reseller_admin: 'Reseller admin',
  bookone_support: 'BookOne support',
};

/** How long a company can give or approve ongoing work for, in days (the database's maximum is a setting, 366 now). */
export const ACCESS_LENGTHS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '3 months' },
  { value: '180', label: '6 months' },
  { value: '365', label: '12 months' },
];

// ---------- What a job can do ----------

/** The permissions that make a job sensitive (design 8.5): team, settings, banking and payments, danger zone. */
const SENSITIVE = /^(team\.|company\.[a-z_]+\.write$|accounting\.(cashbook|reconciliation)\.write$|(sales|purchase)\.payments\.write$)/;

export type JobChoice = { id: string; name: string; slug: string; templateKey?: string | null; write: boolean; sensitive: boolean };

/** A company's jobs with what each can do: writes, and the sensitive writes only an owner may hand out. */
export async function companyJobs(tenantId: string): Promise<JobChoice[]> {
  const roles = await sqlp()`
    SELECT r.id, r.name, r.slug, r.template_key, r.customized_at,
           coalesce((SELECT json_agg(json_build_object('key', p.permission_key, 'level', p.level))
                       FROM tenant_role_permissions p WHERE p.role_id = r.id AND p.voided_at IS NULL), '[]') AS perms
      FROM tenant_roles r WHERE r.tenant_id = ${tenantId} AND r.voided_at IS NULL ORDER BY r.name`;
  return roles.map((r) => {
    const grants: { key: string; level: string }[] =
      r.template_key && !r.customized_at ? grantsFromTemplateKey(String(r.template_key)) : (r.perms as { key: string; level: string }[]);
    const writes = grants.filter((g) => g.level === 'write').map((g) => g.key);
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      templateKey: r.template_key ? String(r.template_key) : null,
      write: writes.length > 0,
      sensitive: writes.some((k) => SENSITIVE.test(k)) || String(r.template_key ?? r.slug) === 'owner',
    };
  });
}

async function jobOf(tenantId: string, roleId: string): Promise<JobChoice> {
  const job = (await companyJobs(tenantId)).find((j) => j.id === roleId);
  if (!job) throw new Error('Choose one of the company’s jobs.');
  return job;
}

// ---------- The company's side (Company → Access) ----------

export type GrantRow = {
  id: string;
  partnerId: string;
  partnerName: string;
  members: string;
  job: string;
  purpose: string;
  status: string;
  write: boolean;
  sensitive: boolean;
  note: string | null;
  startsAt: string;
  endsAt: string;
  createdAt: string;
  requestedByKind: string;
  declineReason: string | null;
  endReason: string | null;
  endedAt: string | null;
  tenantId: string;
  tenantName: string;
  /** Days asked for (requests). */
  days: number;
};

const grantSelect = (where: ReturnType<ReturnType<typeof sqlp>>) => sqlp()`
  SELECT g.id, g.partner_id, coalesce(p.trading_name, p.legal_name) AS partner_name, g.member_ids,
         (SELECT string_agg(m.email, ', ' ORDER BY m.email) FROM partner_members m WHERE m.id = ANY (g.member_ids)) AS member_emails,
         r.name AS job, g.purpose, g.status, g.write_access, g.sensitive, g.note, g.starts_at, g.ends_at, g.created_at,
         g.requested_by_kind, g.decline_reason, g.end_reason, g.ended_at, g.tenant_id, t.name AS tenant_name,
         greatest(1, round(extract(epoch FROM g.ends_at - g.starts_at) / 86400))::int AS days
    FROM access_grants g
    JOIN partner_orgs p ON p.id = g.partner_id
    JOIN tenant_roles r ON r.id = g.role_id
    JOIN tenants t ON t.id = g.tenant_id
   WHERE ${where}
   ORDER BY CASE g.status WHEN 'requested' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, g.created_at DESC`;

function toGrant(r: Record<string, unknown>): GrantRow {
  return {
    id: String(r.id),
    partnerId: String(r.partner_id),
    partnerName: String(r.partner_name),
    members: r.member_ids ? String(r.member_emails ?? '') : 'All its agents',
    job: String(r.job),
    purpose: String(r.purpose),
    status: String(r.status),
    write: Boolean(r.write_access),
    sensitive: Boolean(r.sensitive),
    note: r.note ? String(r.note) : null,
    startsAt: iso(r.starts_at)!,
    endsAt: iso(r.ends_at)!,
    createdAt: iso(r.created_at)!,
    requestedByKind: String(r.requested_by_kind),
    declineReason: r.decline_reason ? String(r.decline_reason) : null,
    endReason: r.end_reason ? String(r.end_reason) : null,
    endedAt: iso(r.ended_at),
    tenantId: String(r.tenant_id),
    tenantName: String(r.tenant_name),
    days: Number(r.days),
  };
}

export async function companyGrants(tenantId: string): Promise<GrantRow[]> {
  const rows = await grantSelect(sqlp()`g.tenant_id = ${tenantId}`);
  return rows.map(toGrant);
}

export type AccessLogRow = { id: string; at: string; partnerName: string; person: string; kind: string; what: string };

/** The company's access log: every page opened and every change made under a grant, newest first. */
export async function companyAccessLog(tenantId: string, limit = 300): Promise<AccessLogRow[]> {
  const rows = await sqlp()`
    SELECT l.id, l.at, coalesce(p.trading_name, p.legal_name) AS partner_name, coalesce(u.name, u.email) AS person, l.kind, l.what
      FROM external_access_log l
      JOIN access_grants g ON g.id = l.grant_id
      JOIN partner_orgs p ON p.id = g.partner_id
      JOIN users u ON u.id = l.user_id
     WHERE l.tenant_id = ${tenantId}
     ORDER BY l.at DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    id: String(r.id),
    at: iso(r.at)!,
    partnerName: String(r.partner_name),
    person: String(r.person),
    kind: String(r.kind),
    what: String(r.what),
  }));
}

/** An active partner by its email or one of its referral codes (what the partner gives the company). */
export async function findPartner(query: string): Promise<{ id: string; name: string } | null> {
  const q = query.trim();
  if (q.length < 3) return null;
  const [row] = await sqlp()`
    SELECT p.id, coalesce(p.trading_name, p.legal_name) AS name FROM partner_orgs p
     WHERE p.status = 'active' AND p.kind <> 'bookone'
       AND (lower(p.email) = lower(${q})
            OR EXISTS (SELECT 1 FROM referral_codes c WHERE c.partner_id = p.id AND upper(c.code) = upper(${q})))
     LIMIT 1`;
  return row ? { id: String(row.id), name: String(row.name) } : null;
}

async function companyAudit(tenantId: string, userId: string, action: string, grantId: string, notes: string): Promise<void> {
  await sqlp()`
    INSERT INTO audit_log (tenant_id, user_id, action, table_name, record_id, notes)
    VALUES (${tenantId}, ${userId}, ${action}, 'access_grants', ${grantId}, ${notes.slice(0, 500)})`.catch(() => undefined);
}

/** The partner's people who should hear about a grant: its owners and admins, and who asked. */
async function notifyPartner(partnerId: string, title: string, body: string, alsoUser?: string): Promise<void> {
  const rows = await sqlp()`
    SELECT DISTINCT user_id FROM partner_members WHERE partner_id = ${partnerId} AND status = 'active'
       AND (hub_role IN ('owner', 'admin') OR user_id = ${alsoUser ?? ''})`;
  for (const r of rows) await notifyInApp({ userId: String(r.user_id), partnerId, title, body, link: '/hub/clients' });
}

/** The company's owners and admins (their sign-in ids), who decide requests (design 8.5). */
async function notifyCompany(tenantId: string, title: string, body: string): Promise<void> {
  const rows = await sqlp()`
    SELECT DISTINCT a.id FROM tenant_memberships m
      JOIN users u ON u.id = m.user_id
      JOIN auth_users a ON lower(a.email) = lower(u.email)
      LEFT JOIN tenant_roles r ON r.id = m.primary_role_id
     WHERE m.tenant_id = ${tenantId} AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL
       AND coalesce(r.template_key, r.slug, m.role) IN ('owner', 'admin')`;
  for (const r of rows) await notifyInApp({ userId: String(r.id), title, body, link: '/company/access' });
}

async function tenantName(tenantId: string): Promise<string> {
  const [t] = await sqlp()`SELECT name FROM tenants WHERE id = ${tenantId}`;
  return t ? String(t.name) : 'the company';
}

/** The company gives a partner access (design 8.4). A sensitive job needs the owner and the company's name retyped. */
export async function giveAccess(input: {
  tenantId: string;
  userId: string;
  partnerId: string;
  roleId: string;
  days: number;
  note: string;
  confirmName?: string;
}): Promise<string> {
  const job = await jobOf(input.tenantId, input.roleId);
  const name = await tenantName(input.tenantId);
  if (job.sensitive && (input.confirmName ?? '').trim().toLowerCase() !== name.trim().toLowerCase()) {
    throw new Error(`This job can change team, settings, banking or payments. Type the company's name, ${name}, to confirm.`);
  }
  if (!Number.isInteger(input.days) || input.days < 1) throw new Error('Choose how long.');
  const [row] = await sqlp()`
    INSERT INTO access_grants (tenant_id, partner_id, purpose, role_id, write_access, sensitive, note, ends_at, status, requested_by_kind, requested_by, granted_by)
    VALUES (${input.tenantId}, ${input.partnerId},
            -- The company's support partner gets standing support access: it ends when the partner changes (design 10.2).
            CASE WHEN EXISTS (SELECT 1 FROM support_links l WHERE l.tenant_id = ${input.tenantId} AND l.partner_id = ${input.partnerId} AND l.status = 'active')
                 THEN 'support' ELSE 'engagement' END, ${input.roleId}, ${job.write}, ${job.sensitive}, ${input.note.trim() || null},
            now() + make_interval(days => ${input.days}), 'active', 'company', ${input.userId}, ${input.userId})
    RETURNING id, (SELECT coalesce(trading_name, legal_name) FROM partner_orgs WHERE id = ${input.partnerId}) AS partner_name`;
  const id = String(row!.id);
  await companyAudit(input.tenantId, input.userId, 'ACCESS_GIVE', id, `Gave ${row!.partner_name} access as ${job.name} for ${input.days} days.`);
  await notifyPartner(input.partnerId, `${name} gave you access to its books`, `As ${job.name}, for ${input.days} days. Open them from Clients.`);
  return id;
}

/** Approve a partner's request as asked or narrower (another job, a shorter time), or decline it with a reason. */
export async function decideRequest(input: {
  tenantId: string;
  userId: string;
  grantId: string;
  approve: boolean;
  roleId?: string;
  days?: number;
  reason?: string;
  confirmName?: string;
}): Promise<void> {
  const [g] = await sqlp()`SELECT * FROM access_grants WHERE id = ${input.grantId} AND tenant_id = ${input.tenantId}`;
  if (!g || g.status !== 'requested') throw new Error('That request has already been decided.');
  const name = await tenantName(input.tenantId);
  if (!input.approve) {
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new Error('Say why you decline.');
    await sqlp()`
      UPDATE access_grants SET status = 'declined', decided_by = ${input.userId}, decided_at = now(), decline_reason = ${reason}
       WHERE id = ${input.grantId}`;
    await companyAudit(input.tenantId, input.userId, 'ACCESS_DECLINE', input.grantId, `Declined a request: ${reason}`);
    await notifyPartner(String(g.partner_id), `${name} declined your access request`, reason, String(g.requested_by));
    return;
  }
  const roleId = input.roleId || String(g.role_id);
  const job = await jobOf(input.tenantId, roleId);
  const asked = Math.max(1, Math.round((new Date(g.ends_at as Date).getTime() - new Date(g.starts_at as Date).getTime()) / 86_400_000));
  const days = Math.min(input.days || asked, asked);
  if (job.sensitive && (input.confirmName ?? '').trim().toLowerCase() !== name.trim().toLowerCase()) {
    throw new Error(`This job can change team, settings, banking or payments. Type the company's name, ${name}, to confirm.`);
  }
  await sqlp()`
    UPDATE access_grants SET status = 'active', role_id = ${roleId}, write_access = ${job.write}, sensitive = ${job.sensitive},
           starts_at = now(), ends_at = now() + make_interval(days => ${days}), granted_by = ${input.userId}, decided_by = ${input.userId}, decided_at = now()
     WHERE id = ${input.grantId}`;
  await companyAudit(input.tenantId, input.userId, 'ACCESS_APPROVE', input.grantId, `Approved access as ${job.name} for ${days} days.`);
  await notifyPartner(String(g.partner_id), `${name} approved your access request`, `As ${job.name}, for ${days} days. Open the books from Clients.`, String(g.requested_by));
}

/** Revoke a live grant at once (design 8.4): the partner's people are out of the books on their next click. */
export async function revokeGrant(input: { tenantId: string; userId: string; grantId: string; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say why you revoke it.');
  const [g] = await sqlp()`
    UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = ${input.userId}, end_reason = ${reason}
     WHERE id = ${input.grantId} AND tenant_id = ${input.tenantId} AND status = 'active'
     RETURNING partner_id`;
  if (!g) throw new Error('That access has already ended.');
  await companyAudit(input.tenantId, input.userId, 'ACCESS_REVOKE', input.grantId, `Revoked access: ${reason}`);
  await notifyPartner(String(g.partner_id), `${await tenantName(input.tenantId)} ended your access`, reason);
}

// ---------- The partner's side (Hub → Clients) ----------

export type ClientCompany = { tenantId: string; name: string; source: string; grants: GrantRow[]; live: GrantRow | null; pending: GrantRow | null };

/**
 * The companies a partner works with: those that joined through it (a live referral attribution) and those that ever
 * gave it access, those it supports (P2b-1) and those it bills as their reseller (P3).
 */
export async function partnerClients(partnerId: string): Promise<ClientCompany[]> {
  const companies = await sqlp()`
    SELECT t.id, t.name, 'referral' AS source FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
     WHERE a.partner_id = ${partnerId} AND a.status IN ('pending', 'active')
    UNION
    SELECT t.id, t.name, 'support' FROM support_links l JOIN tenants t ON t.id = l.tenant_id WHERE l.partner_id = ${partnerId} AND l.status = 'active'
    UNION
    SELECT t.id, t.name, 'reseller' FROM reseller_links l JOIN tenants t ON t.id = l.tenant_id WHERE l.partner_id = ${partnerId} AND l.status = 'active'
    UNION
    SELECT DISTINCT t.id, t.name, 'access' FROM access_grants g JOIN tenants t ON t.id = g.tenant_id WHERE g.partner_id = ${partnerId}
    ORDER BY 2, 3 DESC`;
  const grants = (await grantSelect(sqlp()`g.partner_id = ${partnerId}`)).map(toGrant);
  const now = Date.now();
  const byTenant = new Map<string, ClientCompany>();
  for (const c of companies) {
    const id = String(c.id);
    if (byTenant.has(id)) continue;
    const mine = grants.filter((g) => g.tenantId === id);
    byTenant.set(id, {
      tenantId: id,
      name: String(c.name),
      source: String(c.source),
      grants: mine,
      live: mine.find((g) => g.status === 'active' && new Date(g.endsAt).getTime() > now) ?? null,
      pending: mine.find((g) => g.status === 'requested') ?? null,
    });
  }
  return [...byTenant.values()];
}

/** The jobs a partner may ask for in one of its client companies. */
export async function clientJobs(partnerId: string, tenantId: string): Promise<JobChoice[]> {
  if (!(await partnerClients(partnerId)).some((c) => c.tenantId === tenantId)) throw new Error('That company is not one of your clients.');
  return companyJobs(tenantId);
}

/** A partner's agent asks a client company for access (design 8.5). The company's owners and admins are told. */
export async function requestAccess(input: { partnerId: string; authUserId: string; tenantId: string; roleId: string; days: number; note: string }): Promise<string> {
  const job = (await clientJobs(input.partnerId, input.tenantId)).find((j) => j.id === input.roleId);
  if (!job) throw new Error('Choose one of the company’s jobs.');
  if (!input.note.trim()) throw new Error('Say what you need the access for.');
  const [row] = await sqlp()`
    INSERT INTO access_grants (tenant_id, partner_id, purpose, role_id, write_access, sensitive, note, ends_at, status, requested_by_kind, requested_by)
    VALUES (${input.tenantId}, ${input.partnerId}, 'engagement', ${input.roleId}, ${job.write}, ${job.sensitive}, ${input.note.trim()},
            now() + make_interval(days => ${input.days}), 'requested', 'partner', ${input.authUserId})
    RETURNING id, (SELECT coalesce(trading_name, legal_name) FROM partner_orgs WHERE id = ${input.partnerId}) AS partner_name`;
  await notifyCompany(
    input.tenantId,
    `${row!.partner_name} asks for access to your books`,
    `As ${job.name}, for ${input.days} days: ${input.note.trim()}. Approve or decline in Company → Access.`,
  );
  return String(row!.id);
}

/**
 * A partner's person opens a client's books (design 8.3): its external membership in the grant's job (made now if it has
 * none), and the company becomes the one it works in. `userId` is the person's BookOne user (the signed-in session).
 */
export async function openBooks(input: { partnerId: string; grantId: string; userId: string }): Promise<string> {
  const [g] = await sqlp()`
    SELECT g.tenant_id, g.role_id, r.slug, public.access_grant_live(g.id, ${input.userId}) AS live
      FROM access_grants g JOIN tenant_roles r ON r.id = g.role_id
     WHERE g.id = ${input.grantId} AND g.partner_id = ${input.partnerId}`;
  if (!g) throw new Error('That access is not your partnership’s.');
  if (!g.live) throw new Error('This access is not open to you: it has ended, or it names other people of your partnership.');
  const tenantId = String(g.tenant_id);
  const [current] = await sqlp()`
    SELECT id, kind, grant_id FROM tenant_memberships WHERE tenant_id = ${tenantId} AND user_id = ${input.userId} AND voided_at IS NULL`;
  if (current?.kind === 'member') throw new Error('You already work in this company. Open it from the company menu.');
  if (!current) {
    await sqlp()`
      INSERT INTO tenant_memberships (tenant_id, user_id, role, primary_role_id, status, kind, grant_id)
      VALUES (${tenantId}, ${input.userId}, ${g.slug}, ${g.role_id}, 'active', 'external', ${input.grantId})`;
  } else if (String(current.grant_id) !== input.grantId) {
    // Another live grant already gives this person a membership: it moves to the one opened now.
    await sqlp()`UPDATE tenant_memberships SET grant_id = ${input.grantId}, primary_role_id = ${g.role_id}, role = ${g.slug}, updated_at = now() WHERE id = ${current.id}`;
  }
  await sqlp()`UPDATE users SET active_tenant_id = ${tenantId} WHERE id = ${input.userId}`;
  return tenantId;
}

// ---------- In the books ----------

export type ExternalAccess = { partnerName: string; job: string; endsAt: string };

/** For the banner: who this person is in the company as, and until when. Logs the page it opened (design 8.4). */
export async function externalAccessFor(input: { grantId: string; tenantId: string; userId: string; path: string | null }): Promise<ExternalAccess | null> {
  const [g] = await sqlp()`
    SELECT coalesce(p.trading_name, p.legal_name) AS partner_name, r.name AS job, g.ends_at
      FROM access_grants g JOIN partner_orgs p ON p.id = g.partner_id JOIN tenant_roles r ON r.id = g.role_id
     WHERE g.id = ${input.grantId} AND g.tenant_id = ${input.tenantId}`;
  if (!g) return null;
  if (input.path) {
    // Once per page and person in 30 seconds: a page and its layout both ask, and a refresh is the same visit.
    const what = input.path.slice(0, 200);
    await sqlp()`
      INSERT INTO external_access_log (grant_id, tenant_id, user_id, kind, what)
      SELECT ${input.grantId}, ${input.tenantId}, ${input.userId}, 'page', ${what}
       WHERE NOT EXISTS (SELECT 1 FROM external_access_log l
                          WHERE l.grant_id = ${input.grantId} AND l.user_id = ${input.userId} AND l.kind = 'page'
                            AND l.what = ${what} AND l.at > now() - interval '30 seconds')`.catch(() => undefined);
  }
  return { partnerName: String(g.partner_name), job: String(g.job), endsAt: iso(g.ends_at)! };
}

/** The housekeeping sweep (with the billing housekeeping): expire, lapse, revoke, end (0 before migration 106). */
export async function sweepAccessGrants(): Promise<number> {
  try {
    const [row] = await sqlp()`SELECT public.access_grants_sweep() AS n`;
    return Number(row?.n ?? 0);
  } catch (error) {
    if (error instanceof Error && /access_grants_sweep/.test(error.message) && /does not exist/.test(error.message)) return 0;
    throw error;
  }
}
