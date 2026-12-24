import 'server-only';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { platformDb, platformSql, sql, tenantMemberships } from '@bookone/db';
import { companyJobs } from '@/lib/access-grants';
import { freeSlug, insertNewCompany, seedNewCompanyJobs } from '@/lib/new-company';
import { queueEmail } from '@/lib/notify';
import { modulesForPlan, normalizeModules, type TenantModules } from '@/lib/platform-modules';
import { eventWords, PACKAGE_MODULES, RESELLER_MAY, RESELLER_NEVER } from '@/lib/reseller-words';
import { tellCompanySide, tellPartnerSide } from '@/lib/support-links';

/**
 * The reseller's daily work (docs/PARTNER_PROGRAMME_DESIGN.md 11.10; migration 114, guards G26 part 6 and G27): it creates a
 * client company, sets its package, adds companies and websites, and asks for people. Its authority is the link the company
 * accepted; the database checks it on every write, so nothing here opens the books. Reads name the partner and the client.
 */
const sqlp = () => platformSql();
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('hex');
const EMAIL = /^\S+@\S+\.\S+$/;

export type ClientCompanyRow = {
  tenantId: string;
  name: string;
  /** The company the licence is for; the others are extra companies on it. */
  main: boolean;
  modules: TenantModules;
  /** Only a company's modules are the reseller's to set; a sole proprietorship follows its own plan. */
  canSet: boolean;
  websites: { open: number; slots: number };
};
export type ClientAddOn = { id: string; product: string; company: string; since: string };
export type ClientPerson = { key: string; company: string; name: string; email: string; job: string; status: 'active' | 'disabled' | 'requested' | 'invited'; inviteId: string | null };
export type ClientWorkData = {
  linkId: string;
  tenantId: string;
  name: string;
  endsOn: string | null;
  companies: ClientCompanyRow[];
  addOns: ClientAddOn[];
  people: ClientPerson[];
  jobs: Record<string, { id: string; name: string }[]>;
  events: { id: string; at: string; company: string; by: string; what: string }[];
};

const partnerName = async (partnerId: string) =>
  String((await sqlp()`SELECT coalesce(trading_name, legal_name) AS name FROM partner_orgs WHERE id = ${partnerId}`)[0]?.name ?? 'Your reseller');

/** The jobs a reseller may ask for: never one that runs the company or its team (guard G27). */
const askableJobs = async (tenantId: string) =>
  (await companyJobs(tenantId)).filter((j) => !['owner', 'admin'].includes(j.slug) && !['owner', 'admin'].includes(j.templateKey ?? '')).map((j) => ({ id: j.id, name: j.name }));

/** One client a reseller manages, or null when it does not (or no longer). */
export async function clientWork(partnerId: string, tenantId: string): Promise<ClientWorkData | null> {
  const [l] = await sqlp()`
    SELECT l.id, l.ends_on::text AS ends_on, t.name, s.id AS subscription_id FROM reseller_links l JOIN tenants t ON t.id = l.tenant_id JOIN platform_subscriptions s ON s.tenant_id = t.id
     WHERE l.tenant_id = ${tenantId} AND l.id = public.reseller_client_link(${partnerId}, ${tenantId})`;
  if (!l) return null;
  const companies = await sqlp()`
    SELECT t.id, t.name, t.modules, t.plan, t.entity_kind, t.id = ${tenantId} AS main,
           public.company_open_websites(t.id) AS open_sites, public.company_website_slots(t.id) AS slots
      FROM tenants t
     WHERE t.voided_at IS NULL AND (t.id = ${tenantId} OR t.id IN (
             SELECT i.related_tenant_id FROM platform_subscription_items i WHERE i.subscription_id = ${l.subscription_id} AND i.product_code = 'extra_company' AND i.ends_at IS NULL))
     ORDER BY t.id <> ${tenantId}, t.name`;
  const ids = companies.map((c) => String(c.id));
  const [addOns, people, asked, events, jobs] = await Promise.all([
    sqlp()`SELECT i.id, i.product_code, i.starts_at, coalesce(t.name, ${String(l.name)}) AS company FROM platform_subscription_items i LEFT JOIN tenants t ON t.id = i.related_tenant_id
            WHERE i.subscription_id = ${l.subscription_id} AND i.product_code IN ('extra_company', 'extra_website') AND i.ends_at IS NULL ORDER BY i.starts_at`,
    sqlp()`SELECT m.id, t.name AS company, u.name, u.email, coalesce(r.name, m.role) AS job, m.status FROM tenant_memberships m JOIN users u ON u.id = m.user_id JOIN tenants t ON t.id = m.tenant_id
             LEFT JOIN tenant_roles r ON r.id = m.primary_role_id
            WHERE m.tenant_id = ANY (${ids}::uuid[]) AND m.kind = 'member' AND m.voided_at IS NULL ORDER BY t.id <> ${tenantId}, t.name, u.name`,
    sqlp()`SELECT i.id, t.name AS company, i.email, r.name AS job, i.status FROM tenant_invites i JOIN tenants t ON t.id = i.tenant_id LEFT JOIN tenant_roles r ON r.id = i.role_id
            WHERE i.partner_link_id = ${l.id} AND i.voided_at IS NULL AND i.status IN ('requested', 'pending') AND i.expires_at > now() ORDER BY i.created_at DESC`,
    sqlp()`SELECT e.id, e.created_at, e.what, t.name AS company, coalesce(u.name, u.email, 'A person of yours') AS by_name FROM reseller_client_events e JOIN tenants t ON t.id = e.tenant_id
             LEFT JOIN auth_users u ON u.id = e.by_user WHERE e.link_id = ${l.id} ORDER BY e.id DESC LIMIT 200`,
    Promise.all(ids.map(async (id) => [id, await askableJobs(id)] as const)),
  ]);
  return {
    linkId: String(l.id),
    tenantId,
    name: String(l.name),
    endsOn: l.ends_on ? String(l.ends_on) : null,
    companies: companies.map((c) => ({
      tenantId: String(c.id),
      name: String(c.name),
      main: Boolean(c.main),
      modules: normalizeModules(c.modules, String(c.plan ?? 'starter')),
      canSet: String(c.entity_kind) === 'company',
      websites: { open: Number(c.open_sites), slots: Number(c.slots) },
    })),
    addOns: addOns.map((a) => ({ id: String(a.id), product: String(a.product_code), company: String(a.company), since: iso(a.starts_at) })),
    people: [
      ...asked.map((i) => ({ key: String(i.id), company: String(i.company), name: '', email: String(i.email), job: String(i.job ?? ''), status: i.status === 'requested' ? ('requested' as const) : ('invited' as const), inviteId: String(i.id) })),
      ...people.map((p) => ({ key: String(p.id), company: String(p.company), name: String(p.name ?? ''), email: String(p.email), job: String(p.job ?? ''), status: p.status === 'active' ? ('active' as const) : ('disabled' as const), inviteId: null })),
    ],
    jobs: Object.fromEntries(jobs),
    events: events.map((e) => ({ id: String(e.id), at: iso(e.created_at), company: String(e.company), by: String(e.by_name), what: eventWords(String(e.what)) })),
  };
}

// ---------- A new client company ----------

async function sendOwnerInvitation(input: { linkId: string; origin: string; by: string }): Promise<void> {
  const [r] = await sqlp()`
    SELECT i.id, i.email, t.name AS company, l.note, l.partner_id, l.proposed_by, l.created_at + make_interval(days => (SELECT proposal_days FROM support_settings WHERE id = 1)) AS until
      FROM reseller_links l JOIN tenants t ON t.id = l.tenant_id JOIN tenant_invites i ON i.partner_link_id = l.id AND i.status = 'pending' AND i.voided_at IS NULL
     WHERE l.id = ${input.linkId} AND l.status = 'proposed' AND l.created_company`;
  if (!r) throw new Error('This has already been answered.');
  const token = newToken();
  await sqlp()`UPDATE tenant_invites SET token_hash = ${hash(token)}, expires_at = ${r.until as Date}, updated_at = now() WHERE id = ${r.id}`;
  const name = await partnerName(String(r.partner_id));
  await queueEmail({
    to: String(r.email),
    template: 'reseller_client',
    subject: `${name} set up ${String(r.company)} in BookOne for you`,
    body: [
      `${name} made a BookOne company for you: ${String(r.company)}. Open this link to become its owner. Your free trial starts then.`,
      `${input.origin}/invite/${token}`,
      `${name} bills you for BookOne, at the price you agree with it. It may ${RESELLER_MAY}. ${RESELLER_NEVER}`,
      r.note ? `It says: ${String(r.note)}` : '',
      `The link works until ${new Date(iso(r.until)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Colombo' })}. If you did not expect this, ignore this email.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    dedupeKey: `reseller_client:${String(r.id)}:${randomUUID()}`,
  });
}

/** A company for a new client: on trial, with an invitation for its owner. Nobody is in it until the owner accepts. */
export async function createClientCompany(input: { partnerId: string; userId: string; name: string; email: string; note: string; modules: string[]; origin: string }): Promise<void> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (name.length < 2 || name.length > 160) throw new Error('Enter the company’s name.');
  if (!EMAIL.test(email) || email.length > 320) throw new Error('Enter the owner’s email.');
  if (!PACKAGE_MODULES.some((m) => input.modules.includes(m))) throw new Error('Choose at least one module.');
  const [own] = await sqlp()`SELECT 1 AS x FROM partner_members WHERE partner_id = ${input.partnerId} AND status = 'active' AND lower(email) = ${email}`;
  if (own) throw new Error('That is one of your own people. Use the email of the client’s owner.');
  const modules = modulesForPlan('starter');
  for (const m of PACKAGE_MODULES) modules[m] = input.modules.includes(m);
  const slug = await freeSlug(name);
  const made = await platformDb().transaction(async (tx) => {
    const tenantId = await insertNewCompany(tx, { name, slug, modules });
    await tx.execute(sql`SELECT public.platform_start_trial(${tenantId}::uuid, NULL)`);
    // The trial waits for the owner: it starts again, in full, when the invitation is accepted (migration 114).
    await tx.execute(sql`UPDATE platform_subscriptions SET trial_ends_at = trial_ends_at + make_interval(days => (SELECT proposal_days FROM support_settings WHERE id = 1)) WHERE tenant_id = ${tenantId}::uuid`);
    const rows = (await tx.execute(sql`
      INSERT INTO reseller_links (tenant_id, partner_id, proposed_by, note, created_company)
      VALUES (${tenantId}::uuid, ${input.partnerId}::uuid, ${input.userId}, ${input.note.trim().slice(0, 500) || null}, true) RETURNING id`)) as unknown as { id: string }[];
    return { tenantId, linkId: String(rows[0]!.id) };
  });
  try {
    const role = await seedNewCompanyJobs(made.tenantId);
    await sqlp()`INSERT INTO tenant_invites (tenant_id, email, role_id, token_hash, status, expires_at, partner_link_id, requested_by)
                 VALUES (${made.tenantId}, ${email}, ${role}, ${hash(newToken())}, 'pending', now() + interval '1 day', ${made.linkId}, ${input.userId})`;
    await sendOwnerInvitation({ linkId: made.linkId, origin: input.origin, by: input.userId });
  } catch (error) {
    // Without an invitation nobody could ever open it: put it away.
    await sqlp()`UPDATE reseller_links SET status = 'withdrawn', ended_by = ${input.userId}, end_reason = 'The invitation could not be made.' WHERE id = ${made.linkId} AND status = 'proposed'`;
    throw error;
  }
}

export async function resendOwnerInvitation(input: { linkId: string; partnerId: string; userId: string; origin: string }): Promise<void> {
  const [l] = await sqlp()`SELECT 1 AS x FROM reseller_links WHERE id = ${input.linkId} AND partner_id = ${input.partnerId}`;
  if (!l) throw new Error('That reseller link was not found.');
  await sendOwnerInvitation({ linkId: input.linkId, origin: input.origin, by: input.userId });
}

// ---------- Package and add-ons ----------

export async function setPackage(input: { partnerId: string; userId: string; tenantId: string; modules: string[] }): Promise<boolean> {
  const changed = await sqlp().begin(async (tx) => {
    const [t] = await tx`SELECT modules, plan FROM tenants WHERE id = ${input.tenantId} AND public.reseller_client_link(${input.partnerId}, id) IS NOT NULL FOR UPDATE`;
    if (!t) throw new Error('You do not manage this company.');
    const now = normalizeModules(t.modules, String(t.plan ?? 'starter'));
    let n = 0;
    for (const m of PACKAGE_MODULES) {
      const on = input.modules.includes(m);
      if (now[m] === on) continue;
      await tx`SELECT public.reseller_module_set(${input.partnerId}, ${input.tenantId}, ${input.userId}, ${m}, ${on}, ${JSON.stringify(now)}::text::jsonb)`;
      n += 1;
    }
    return n > 0;
  });
  if (changed) await tellClientEvents();
  return changed;
}

export async function addClientCompany(input: { partnerId: string; userId: string; tenantId: string; name: string }): Promise<void> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 160) throw new Error('Enter the company’s name.');
  const owners = await sqlp()`
    SELECT m.user_id FROM tenant_memberships m LEFT JOIN tenant_roles r ON r.id = m.primary_role_id
     WHERE m.tenant_id = ${input.tenantId} AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL
       AND public.reseller_client_link(${input.partnerId}, m.tenant_id) IS NOT NULL AND coalesce(r.template_key, r.slug, m.role) = 'owner'`;
  if (!owners[0]) throw new Error('This client has no owner to give the new company to.');
  const slug = await freeSlug(name);
  const tenantId = await platformDb().transaction(async (tx) => {
    const id = await insertNewCompany(tx, { name, slug, modules: modulesForPlan('starter') });
    await tx.insert(tenantMemberships).values(owners.map((o) => ({ tenantId: id, userId: String(o.user_id), role: 'owner', status: 'active' })));
    await tx.execute(sql`SELECT public.reseller_addon_add(${input.partnerId}::uuid, ${input.tenantId}::uuid, ${input.userId}, 'extra_company', ${id}::uuid)`);
    return id;
  });
  const role = await seedNewCompanyJobs(tenantId);
  await sqlp()`UPDATE tenant_memberships SET primary_role_id = ${role} WHERE tenant_id = ${tenantId} AND primary_role_id IS NULL`;
  await tellClientEvents();
}

export async function addClientWebsite(input: { partnerId: string; userId: string; tenantId: string }): Promise<void> {
  await sqlp()`SELECT public.reseller_addon_add(${input.partnerId}, ${input.tenantId}, ${input.userId}, 'extra_website')`;
  await tellClientEvents();
}

export async function endAddOn(input: { partnerId: string; userId: string; itemId: string }): Promise<void> {
  await sqlp()`SELECT public.reseller_addon_end(${input.partnerId}, ${input.itemId}, ${input.userId})`;
  await tellClientEvents();
}

// ---------- People ----------

export async function askForPerson(input: { partnerId: string; userId: string; tenantId: string; email: string; roleId: string }): Promise<void> {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 320) throw new Error('Enter the person’s email.');
  const [l] = await sqlp()`SELECT public.reseller_client_link_for(${input.partnerId}, ${input.tenantId}, ${input.userId}) AS id`;
  const job = (await askableJobs(input.tenantId)).find((j) => j.id === input.roleId);
  if (!job) throw new Error('Choose one of the company’s jobs.');
  const [there] = await sqlp()`
    SELECT 1 AS x FROM tenant_memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ${input.tenantId} AND m.voided_at IS NULL AND lower(u.email) = ${email}
     UNION ALL SELECT 1 FROM tenant_invites WHERE tenant_id = ${input.tenantId} AND lower(email) = ${email} AND voided_at IS NULL AND status IN ('requested', 'pending') AND expires_at > now()`;
  if (there) throw new Error('This person is already in the company, or invited.');
  await sqlp().begin(async (tx) => {
    // An older request or invitation that ran out no longer waits.
    await tx`UPDATE tenant_invites SET status = 'revoked', voided_at = now(), updated_at = now() WHERE tenant_id = ${input.tenantId} AND lower(email) = ${email} AND voided_at IS NULL AND status IN ('requested', 'pending')`;
    await tx`INSERT INTO tenant_invites (tenant_id, email, role_id, token_hash, status, expires_at, partner_link_id, requested_by)
             VALUES (${input.tenantId}, ${email}, ${job.id}, ${hash(newToken())}, 'requested', now() + interval '30 days', ${l!.id}, ${input.userId})`;
    await tx`INSERT INTO reseller_client_events (link_id, tenant_id, by_user, what) VALUES (${l!.id}, ${input.tenantId}, ${input.userId}, ${`Asked to add ${email} as ${job.name}. Approve or decline in Company → Team`.slice(0, 300)})`;
  });
  await tellClientEvents();
}

export async function withdrawPerson(input: { partnerId: string; userId: string; inviteId: string }): Promise<void> {
  const rows = await sqlp()`
    UPDATE tenant_invites i SET status = 'revoked', voided_at = now(), updated_at = now() FROM reseller_links l
     WHERE i.id = ${input.inviteId} AND l.id = i.partner_link_id AND l.partner_id = ${input.partnerId} AND i.status = 'requested' RETURNING i.id`;
  if (!rows[0]) throw new Error('The company has already answered.');
}

export type AskedPerson = { id: string; email: string; job: string; reseller: string };

/** Company → Team: the people its reseller asked for. */
export async function askedPeople(tenantId: string): Promise<AskedPerson[]> {
  const rows = await sqlp()`
    SELECT i.id, i.email, r.name AS job, coalesce(o.trading_name, o.legal_name) AS reseller FROM tenant_invites i JOIN reseller_links l ON l.id = i.partner_link_id
      JOIN partner_orgs o ON o.id = l.partner_id LEFT JOIN tenant_roles r ON r.id = i.role_id
     WHERE i.tenant_id = ${tenantId} AND i.status = 'requested' AND i.voided_at IS NULL AND i.expires_at > now() ORDER BY i.created_at`;
  return rows.map((r) => ({ id: String(r.id), email: String(r.email), job: String(r.job ?? '—'), reseller: String(r.reseller) }));
}

/** An owner or admin of the company answers; a person it approves gets the invitation by email. */
export async function answerPerson(input: { tenantId: string; userId: string; inviteId: string; approve: boolean; origin: string }): Promise<void> {
  const token = newToken();
  const row = await sqlp().begin(async (tx) => {
    const [r] = input.approve
      ? await tx`UPDATE tenant_invites SET status = 'pending', decided_by = ${input.userId}, token_hash = ${hash(token)}, expires_at = now() + interval '7 days', updated_at = now()
                  WHERE id = ${input.inviteId} AND tenant_id = ${input.tenantId} AND status = 'requested' AND voided_at IS NULL RETURNING id, email, partner_link_id`
      : await tx`UPDATE tenant_invites SET status = 'revoked', decided_by = ${input.userId}, voided_at = now(), updated_at = now()
                  WHERE id = ${input.inviteId} AND tenant_id = ${input.tenantId} AND status = 'requested' AND voided_at IS NULL RETURNING id, email, partner_link_id`;
    if (!r) throw new Error('This has already been answered.');
    await tx`INSERT INTO audit_log (tenant_id, user_id, action, table_name, record_id, notes)
             VALUES (${input.tenantId}, ${input.userId}, 'UPDATE', 'tenant_invites', ${input.inviteId}, ${`${input.approve ? 'Approved' : 'Declined'} ${String(r.email)}, asked for by the reseller.`})`;
    return r;
  });
  const [l] = await sqlp()`SELECT l.partner_id, t.name FROM reseller_links l, tenants t WHERE l.id = ${row.partner_link_id} AND t.id = ${input.tenantId}`;
  if (input.approve) {
    await queueEmail({
      to: String(row.email),
      template: 'team_invite',
      subject: `Join ${String(l!.name)} in BookOne`,
      body: `${String(l!.name)} invites you to its BookOne company. Open this link within 7 days, and sign in or make an account with this email:\n\n${input.origin}/invite/${token}`,
      dedupeKey: `team_invite:${input.inviteId}`,
    });
  }
  await tellPartnerSide(String(l!.partner_id), `${String(l!.name)} ${input.approve ? 'approved' : 'declined'} ${String(row.email)}`, input.approve ? 'The person has the invitation now.' : 'Ask the company why before you ask again.', `reseller_person:${input.inviteId}`);
}

// ---------- What the company sees ----------

/** Each change a reseller made is told to the company once, the changes of one moment together. */
export async function tellClientEvents(): Promise<number> {
  const rows = await sqlp()`
    WITH told AS (UPDATE reseller_client_events SET told_at = now() WHERE told_at IS NULL RETURNING id, link_id, tenant_id, what)
    SELECT told.tenant_id, t.name, coalesce(o.trading_name, o.legal_name) AS partner, array_agg(told.what ORDER BY told.id) AS what
      FROM told JOIN tenants t ON t.id = told.tenant_id JOIN reseller_links l ON l.id = told.link_id JOIN partner_orgs o ON o.id = l.partner_id
     GROUP BY told.tenant_id, t.name, o.trading_name, o.legal_name`;
  for (const r of rows) {
    const asked = (r.what as string[]).every((w) => w.startsWith('Asked to add'));
    await tellCompanySide(
      String(r.tenant_id),
      asked ? `${String(r.partner)} asks to add a person to ${String(r.name)}` : `${String(r.partner)} changed what ${String(r.name)} has in BookOne`,
      `${(r.what as string[]).map((w) => `${eventWords(w)}.`).join('\n')}\n\nQuestions about your package go to ${String(r.partner)}.`,
      `reseller_event:${String(r.tenant_id)}:${randomUUID()}`,
    );
  }
  return rows.length;
}

/** The reseller that bills this company (or the company whose licence it is on), and the modules it left out of the package. */
export async function companyPackage(tenantId: string): Promise<{ reseller: string; manages: boolean; off: string[]; websites: { open: number; slots: number } } | null> {
  const [r] = await sqlp()`
    SELECT coalesce(o.trading_name, o.legal_name) AS name, l.manages, public.company_open_websites(${tenantId}) AS open_sites, public.company_website_slots(${tenantId}) AS slots,
           (SELECT array_agg(module::text ORDER BY module) FROM reseller_modules_off WHERE tenant_id = ${tenantId} AND on_at IS NULL) AS off
      FROM platform_subscriptions s JOIN reseller_links l ON l.tenant_id = s.tenant_id AND l.status = 'active' JOIN partner_orgs o ON o.id = l.partner_id
     WHERE s.id = public.tenant_subscription_id(${tenantId})`;
  return r ? { reseller: String(r.name), manages: Boolean(r.manages), off: (r.off as string[] | null) ?? [], websites: { open: Number(r.open_sites), slots: Number(r.slots) } } : null;
}

export async function letResellerManage(input: { linkId: string; tenantId: string; userId: string }): Promise<void> {
  const rows = await sqlp()`UPDATE reseller_links SET manages = true, manages_by = ${input.userId} WHERE id = ${input.linkId} AND tenant_id = ${input.tenantId} AND status IN ('scheduled', 'active') AND NOT manages RETURNING id`;
  if (!rows[0]) throw new Error('That reseller link was not found.');
}

/** Who answers a company's tickets first: its support partner, else the reseller that manages it. Null: BookOne. */
export async function firstHelper(tenantId: string): Promise<{ name: string; reseller: boolean } | null> {
  const [r] = await sqlp()`
    SELECT coalesce(o.trading_name, o.legal_name) AS name, public.reseller_client_link(o.id, ${tenantId}) IS NOT NULL AS reseller FROM partner_orgs o WHERE o.id = public.first_line_partner(${tenantId})`;
  return r ? { name: String(r.name), reseller: Boolean(r.reseller) } : null;
}

/** The companies whose tickets a partner answers first. */
export async function answeredCompanies(partnerId: string): Promise<{ tenantId: string; name: string }[]> {
  const rows = await sqlp()`
    SELECT t.id, t.name FROM tenants t WHERE t.voided_at IS NULL AND t.id IN (SELECT tenant_id FROM public.partner_helped_companies(${partnerId})) AND public.first_line_partner(t.id) = ${partnerId} ORDER BY t.name`;
  return rows.map((r) => ({ tenantId: String(r.id), name: String(r.name) }));
}
