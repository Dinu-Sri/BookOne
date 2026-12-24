import 'server-only';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { platformSql } from '@bookone/db';
import { normalisePhone, normaliseRegNo } from '@bookone/partners';
import { encryptField, hashField, maskTail, decryptField, partnerDataKeys } from '@bookone/partners/crypto';
import { notifyInApp, queueEmail } from '@/lib/notify';
import { hubCan } from '@bookone/partners';

/**
 * Referrals and commission (docs/PARTNER_PROGRAMME_DESIGN.md 9.1-9.4, 9.7, 9.10, 9.11; migration 103). Codes and links,
 * registered leads, who brought each company (attribution), disputes and the commission ledger. Platform tables, read and
 * written with the platform login: Hub calls name the partner and check the person's membership; company calls name the
 * company the person is signed in to. The database keeps the rules (guard G26 parts 2 and 3) and the commission job
 * (public.referral_run_once) does the arithmetic; CoreGuard CG-R01, CG-R02 and CG-R06 check it.
 */
const sqlp = () => platformSql();

export const REFERRAL_COOKIE = 'bookone_ref';
export const VISITOR_COOKIE = 'bookone_vid';
export const REFERRAL_COOKIE_DAYS = 90;

const missing = (error: unknown) => error instanceof Error && /referral_|partner_commission/.test(error.message) && /does not exist/.test(error.message);
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const money = (v: unknown): string => (v == null ? '0.00' : Number(v).toFixed(2));

/** A code as typed: capitals, letters, digits and inner dashes, 4 to 24. */
export function normaliseCode(input: string): string | null {
  const v = input.trim().toUpperCase().replace(/\s+/g, '-');
  return /^[A-Z0-9][A-Z0-9-]{2,22}[A-Z0-9]$/.test(v) ? v : null;
}

async function memberRole(partnerId: string, userId: string): Promise<string> {
  const [r] = await sqlp()`
    SELECT hub_role FROM partner_members WHERE partner_id = ${partnerId}::uuid AND user_id = ${userId} AND status = 'active'`;
  if (!r) throw new Error('You are not a member of this partner.');
  return String(r.hub_role);
}

async function isLiveReferrer(partnerId: string): Promise<boolean> {
  const [r] = await sqlp()`SELECT public.partner_is_live_referrer(${partnerId}::uuid) AS live`;
  return Boolean(r?.live);
}

async function referralTermsSettings(partnerId: string): Promise<{ leadDays: number; disputeDays: number; holdDays: number; rateBp: number }> {
  const [r] = await sqlp()`
    SELECT t.settings, t.rates FROM partner_roles ro JOIN programme_terms t ON t.id = ro.terms_id
     WHERE ro.partner_id = ${partnerId}::uuid AND ro.role = 'referrer' AND ro.status = 'active'`;
  const settings = (r?.settings ?? {}) as Record<string, unknown>;
  const rates = (r?.rates ?? {}) as Record<string, unknown>;
  return {
    leadDays: Number(settings.lead_valid_days ?? 90),
    disputeDays: Number(settings.dispute_days ?? 30),
    holdDays: Number(settings.hold_days ?? 45),
    rateBp: Number(rates.commission_bp ?? 1500),
  };
}

async function partnerContacts(partnerId: string): Promise<{ userId: string; email: string }[]> {
  const rows = await sqlp()`
    SELECT m.user_id, coalesce(u.email, m.email) AS email
      FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
     WHERE m.partner_id = ${partnerId}::uuid AND m.status = 'active' AND m.hub_role IN ('owner', 'admin')`;
  return rows.map((r) => ({ userId: String(r.user_id), email: String(r.email) }));
}

async function tellPartner(partnerId: string, input: { template: string; subject: string; body: string; dedupeKey: string; link?: string }) {
  for (const c of await partnerContacts(partnerId)) {
    const fresh = await queueEmail({ to: c.email, userId: c.userId, template: input.template, subject: input.subject, body: input.body, dedupeKey: `${input.dedupeKey}:${c.userId}` });
    if (fresh) await notifyInApp({ userId: c.userId, partnerId, title: input.subject, body: input.body, link: input.link ?? '/hub/referrals' });
  }
}

// ---------- Codes and links ----------

export type ReferralCodeRow = {
  id: string;
  code: string;
  campaign: string | null;
  isDefault: boolean;
  active: boolean;
  clicks30: number;
  signups: number;
  paying: number;
  createdAt: string;
};

/** The partner's codes; a live referrer gets a default code the first time. */
async function listCodes(partnerId: string, legalName: string, userId: string): Promise<ReferralCodeRow[]> {
  const read = () => sqlp()`
    SELECT c.id, c.code, c.campaign, c.is_default, c.active, c.created_at,
           (SELECT count(*) FROM referral_clicks k WHERE k.code_id = c.id AND k.landed_at > now() - interval '30 days')::int AS clicks30,
           (SELECT count(*) FROM referral_attributions a WHERE a.source IN ('code', 'link') AND a.source_id = c.id AND a.status <> 'void')::int AS signups,
           (SELECT count(*) FROM referral_attributions a WHERE a.source IN ('code', 'link') AND a.source_id = c.id AND a.status IN ('active', 'ended'))::int AS paying
      FROM referral_codes c WHERE c.partner_id = ${partnerId}::uuid
     ORDER BY c.is_default DESC, c.created_at`;
  let rows = await read();
  if (!rows.some((r) => r.is_default) && (await isLiveReferrer(partnerId))) {
    const stem = legalName.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 10) || 'BOOKONE';
    for (let i = 0; i < 5; i += 1) {
      const code = `${stem.length >= 3 ? stem : `${stem}BK1`}-${randomBytes(2).toString('hex').toUpperCase()}`;
      try {
        await sqlp()`INSERT INTO referral_codes (partner_id, code, is_default, created_by) VALUES (${partnerId}::uuid, ${code}, true, ${userId})`;
        break;
      } catch (error) {
        if (!(error instanceof Error && /referral_codes_code_uq/.test(error.message))) throw error;
      }
    }
    rows = await read();
  }
  return rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    campaign: r.campaign ? String(r.campaign) : null,
    isDefault: Boolean(r.is_default),
    active: Boolean(r.active),
    clicks30: Number(r.clicks30),
    signups: Number(r.signups),
    paying: Number(r.paying),
    createdAt: iso(r.created_at) ?? '',
  }));
}

export async function createReferralCode(partnerId: string, userId: string, input: { code: string; campaign: string }): Promise<void> {
  await memberRole(partnerId, userId);
  const code = normaliseCode(input.code);
  if (!code) throw new Error('A code is 4 to 24 letters, numbers or dashes, for example KASUN-2027.');
  if (!(await isLiveReferrer(partnerId))) throw new Error('Codes are for live referrers. BookOne approves your referrer role first.');
  const [{ n }] = (await sqlp()`SELECT count(*)::int AS n FROM referral_codes WHERE partner_id = ${partnerId}::uuid`) as unknown as Array<{ n: number }>;
  if (n >= 20) throw new Error('A partner can have up to 20 codes. Turn one off and reuse it for the new campaign.');
  await sqlp()`
    INSERT INTO referral_codes (partner_id, code, campaign, created_by)
    VALUES (${partnerId}::uuid, ${code}, ${input.campaign.trim().slice(0, 80) || null}, ${userId})`;
}

export async function setReferralCodeActive(partnerId: string, userId: string, codeId: string, active: boolean): Promise<void> {
  await memberRole(partnerId, userId);
  const rows = await sqlp()`
    UPDATE referral_codes SET active = ${active} WHERE id = ${codeId}::uuid AND partner_id = ${partnerId}::uuid RETURNING id`;
  if (!rows[0]) throw new Error('Code not found.');
}

/** A visit through /r/<code>: records it once per visitor a day. Returns the code when it is live, else null. */
export async function recordReferralVisit(rawCode: string, visitorId: string, utm: Record<string, string>): Promise<string | null> {
  const code = normaliseCode(rawCode);
  if (!code) return null;
  try {
    const [c] = await sqlp()`
      SELECT c.id, c.partner_id FROM referral_codes c
       WHERE c.code = ${code} AND c.active AND public.partner_is_live_referrer(c.partner_id)`;
    if (!c) return null;
    const visitor = createHash('sha256').update(`bookone-visit:${visitorId}`).digest('hex');
    await sqlp()`
      INSERT INTO referral_clicks (code_id, partner_id, visitor_hash, utm)
      SELECT ${String(c.id)}::uuid, ${String(c.partner_id)}::uuid, ${visitor}, ${Object.keys(utm).length ? JSON.stringify(utm) : null}::text::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM referral_clicks WHERE code_id = ${String(c.id)}::uuid AND visitor_hash = ${visitor}
                           AND landed_at > now() - interval '1 day')`;
    return code;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

// ---------- Leads (9.3 source 1) ----------

export type LeadRow = {
  id: string;
  businessName: string;
  regNo: string | null;
  phone: string | null;
  contactName: string | null;
  notes: string | null;
  status: string;
  registeredAt: string;
  expiresAt: string;
  renewed: boolean;
  companyName: string | null;
};

export async function registerLead(
  partnerId: string,
  userId: string,
  input: { businessName: string; regNo: string; phone: string; contactName: string; notes: string },
): Promise<void> {
  await memberRole(partnerId, userId);
  if (!(await isLiveReferrer(partnerId))) throw new Error('Leads are registered by live referrers.');
  const name = input.businessName.trim();
  if (name.length < 2) throw new Error('Enter the business name.');
  const regNo = input.regNo.trim() ? normaliseRegNo(input.regNo) : null;
  if (input.regNo.trim() && !regNo) throw new Error('Enter the business registration number as on the certificate, for example PV 12345.');
  const phone = input.phone.trim() ? normalisePhone(input.phone) : null;
  if (input.phone.trim() && !phone) throw new Error('Enter a phone number with 9 to 15 digits.');
  if (!regNo && !phone) throw new Error('Enter the registration number or a phone number, so BookOne can match the business when it signs up.');
  const { leadDays } = await referralTermsSettings(partnerId);
  const id = randomUUID();
  const keys = partnerDataKeys();
  await sqlp()`
    INSERT INTO referral_leads (id, partner_id, business_name, reg_no_enc, reg_no_hash, phone_enc, phone_hash, contact_name, notes, registered_by, expires_at)
    VALUES (${id}::uuid, ${partnerId}::uuid, ${name.slice(0, 200)},
            ${regNo ? encryptField(regNo, 'reg_no', id, keys.encryption) : null}, ${regNo ? hashField(regNo, 'reg_no', keys.hashing) : null},
            ${phone ? encryptField(phone, 'phone', id, keys.encryption) : null}, ${phone ? hashField(phone, 'phone', keys.hashing) : null},
            ${input.contactName.trim().slice(0, 120) || null}, ${input.notes.trim().slice(0, 1000) || null}, ${userId},
            now() + make_interval(days => ${leadDays}))`;
}

export async function renewLead(partnerId: string, userId: string, leadId: string, note: string): Promise<void> {
  await memberRole(partnerId, userId);
  if (note.trim().length < 5) throw new Error('Say how you are still in touch with the business (for example the date of your last meeting).');
  const { leadDays } = await referralTermsSettings(partnerId);
  const rows = await sqlp()`
    UPDATE referral_leads
       SET renewed = true, expires_at = now() + make_interval(days => ${leadDays}),
           notes = left(coalesce(notes || E'\n', '') || ${`Renewed: ${note.trim()}`}, 1000)
     WHERE id = ${leadId}::uuid AND partner_id = ${partnerId}::uuid AND status = 'active' RETURNING id`;
  if (!rows[0]) throw new Error('Lead not found.');
}

export async function withdrawLead(partnerId: string, userId: string, leadId: string): Promise<void> {
  await memberRole(partnerId, userId);
  const rows = await sqlp()`
    UPDATE referral_leads SET status = 'withdrawn' WHERE id = ${leadId}::uuid AND partner_id = ${partnerId}::uuid AND status = 'active' RETURNING id`;
  if (!rows[0]) throw new Error('Lead not found.');
}

async function listLeads(partnerId: string): Promise<LeadRow[]> {
  const keys = partnerDataKeys();
  const rows = await sqlp()`
    SELECT l.*, t.name AS company_name FROM referral_leads l LEFT JOIN tenants t ON t.id = l.tenant_id
     WHERE l.partner_id = ${partnerId}::uuid ORDER BY l.registered_at DESC LIMIT 500`;
  const open = (v: unknown, field: 'reg_no' | 'phone', id: string) => {
    if (!v) return null;
    try {
      const plain = decryptField(String(v), field, id, keys.encryption);
      return field === 'phone' ? maskTail(plain, 3) : plain;
    } catch {
      return '••••';
    }
  };
  return rows.map((r) => ({
    id: String(r.id),
    businessName: String(r.business_name),
    regNo: open(r.reg_no_enc, 'reg_no', String(r.id)),
    phone: open(r.phone_enc, 'phone', String(r.id)),
    contactName: r.contact_name ? String(r.contact_name) : null,
    notes: r.notes ? String(r.notes) : null,
    status: String(r.status),
    registeredAt: iso(r.registered_at) ?? '',
    expiresAt: iso(r.expires_at) ?? '',
    renewed: Boolean(r.renewed),
    companyName: r.company_name ? String(r.company_name) : null,
  }));
}

// ---------- What the Hub shows ----------

export type ReferralCustomerRow = { id: string; name: string; source: string; status: string; startedAt: string; lockedAt: string | null; earned: string };
export type CommissionEntryRow = { id: string; kind: string; amount: string; basis: string | null; ratePct: string | null; company: string; releaseOn: string | null; reason: string | null; createdAt: string };
export type CommissionTotals = { accrued: string; released: string; clawedBack: string; adjusted: string; paidOut: string; held: string; balance: string };
export type HubReferrals = {
  live: boolean;
  canSeeMoney: boolean;
  rateBp: number;
  holdDays: number;
  leadDays: number;
  codes: ReferralCodeRow[];
  leads: LeadRow[];
  customers: ReferralCustomerRow[];
  totals: CommissionTotals | null;
  entries: CommissionEntryRow[];
};

function totalsOf(rows: Array<Record<string, unknown>>, balances: { held: unknown; balance: unknown }): CommissionTotals {
  const sum = (kind: string) => rows.filter((r) => r.kind === kind).reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0);
  const c = (n: number) => (n / 100).toFixed(2);
  // Held and payable come from the database (migration 104): per accrual a clawback first takes back what is not yet
  // released, and only the rest comes out of what was; payouts less returned payouts come off the payable balance.
  return {
    accrued: c(sum('accrue')),
    released: c(sum('release')),
    clawedBack: c(sum('clawback')),
    adjusted: c(sum('adjust')),
    paidOut: c(sum('payout') - sum('payout_return')),
    held: money(balances.held),
    balance: money(balances.balance),
  };
}

async function ledgerFor(partnerId: string, limit = 300): Promise<{ totals: CommissionTotals; entries: CommissionEntryRow[] }> {
  const all = await sqlp()`SELECT kind, amount FROM partner_commission_entries WHERE partner_id = ${partnerId}::uuid`;
  const [balances] = await sqlp()`
    SELECT public.partner_held_balance(${partnerId}::uuid) AS held, public.partner_payable_balance(${partnerId}::uuid) AS balance`;
  const rows = await sqlp()`
    SELECT e.id, e.kind, e.amount, e.basis, e.rate_bp, e.release_on, e.reason, e.created_at,
           CASE WHEN a.hide_name THEN 'A company (name hidden)' ELSE coalesce(t.name, '') END AS company
      FROM partner_commission_entries e
      LEFT JOIN referral_attributions a ON a.id = e.attribution_id
      LEFT JOIN tenants t ON t.id = a.tenant_id
     WHERE e.partner_id = ${partnerId}::uuid
     ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit}`;
  return {
    totals: totalsOf(all as unknown as Array<Record<string, unknown>>, { held: balances?.held, balance: balances?.balance }),
    entries: rows.map((r) => ({
      id: String(r.id),
      kind: String(r.kind),
      amount: money(r.amount),
      basis: r.basis == null ? null : money(r.basis),
      ratePct: r.rate_bp == null ? null : (Number(r.rate_bp) / 100).toFixed(2).replace(/\.00$/, ''),
      company: String(r.company || '—'),
      releaseOn: day(r.release_on),
      reason: r.reason ? String(r.reason) : null,
      createdAt: iso(r.created_at) ?? '',
    })),
  };
}

export async function hubReferrals(partnerId: string, userId: string, legalName: string): Promise<HubReferrals | null> {
  try {
    const role = await memberRole(partnerId, userId);
    const live = await isLiveReferrer(partnerId);
    const settings = await referralTermsSettings(partnerId);
    const canSeeMoney = hubCan(role, 'money');
    const customers = await sqlp()`
      SELECT a.id, a.source, a.status, a.started_at, a.locked_at,
             CASE WHEN a.hide_name THEN 'A company (name hidden)' ELSE t.name END AS name,
             coalesce((SELECT sum(e.amount) FROM partner_commission_entries e WHERE e.attribution_id = a.id AND e.kind = 'accrue'), 0)
               - coalesce((SELECT sum(e.amount) FROM partner_commission_entries e WHERE e.attribution_id = a.id AND e.kind = 'clawback'), 0) AS earned
        FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
       WHERE a.partner_id = ${partnerId}::uuid AND a.status <> 'proposed'
       ORDER BY a.started_at DESC LIMIT 500`;
    const ledger = canSeeMoney ? await ledgerFor(partnerId) : null;
    return {
      live,
      canSeeMoney,
      rateBp: settings.rateBp,
      holdDays: settings.holdDays,
      leadDays: settings.leadDays,
      codes: await listCodes(partnerId, legalName, userId),
      leads: await listLeads(partnerId),
      customers: customers.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        source: String(r.source),
        status: String(r.status),
        startedAt: iso(r.started_at) ?? '',
        lockedAt: iso(r.locked_at),
        earned: canSeeMoney ? money(r.earned) : '',
      })),
      totals: ledger?.totals ?? null,
      entries: ledger?.entries ?? [],
    };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

// ---------- The company's side (Settings → Subscription) ----------

export type CompanyReferral = {
  attribution: {
    id: string;
    partnerName: string;
    source: string;
    status: string;
    startedAt: string;
    hideName: boolean;
    disputeOpen: boolean;
    canDispute: boolean;
    /** The welcome discount of the terms (design 9.2): rate, months it lasts and months used on invoices so far. */
    welcome: { ratePct: string; months: number; used: number } | null;
  } | null;
  canEnterCode: boolean;
};

/** Months of welcome discount the company has had on invoices that are not void (0 before migration 105). */
async function welcomeMonthsUsed(tenantId: string): Promise<number> {
  try {
    const [r] = await sqlp()`SELECT public.welcome_months_used(${tenantId}::uuid) AS n`;
    return Number(r?.n ?? 0);
  } catch {
    return 0;
  }
}

export async function companyReferral(tenantId: string): Promise<CompanyReferral | null> {
  try {
    const [a] = await sqlp()`
      SELECT a.id, a.source, a.status, a.started_at, a.hide_name, coalesce(o.trading_name, o.legal_name) AS partner_name,
             coalesce((t.settings->>'dispute_days')::int, 30) AS dispute_days,
             coalesce((t.rates->>'welcome_discount_bp')::int, 0) AS welcome_bp, coalesce((t.rates->>'welcome_discount_months')::int, 0) AS welcome_months,
             (SELECT min(p.cleared_on) FROM platform_payments p WHERE p.tenant_id = a.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL) AS first_paid,
             EXISTS (SELECT 1 FROM referral_disputes d WHERE d.attribution_id = a.id AND d.status = 'open') AS dispute_open
        FROM referral_attributions a
        JOIN partner_orgs o ON o.id = a.partner_id
        JOIN programme_terms t ON t.id = a.terms_id
       WHERE a.tenant_id = ${tenantId}::uuid AND a.status IN ('pending', 'active')`;
    const [{ paid }] = (await sqlp()`
      SELECT EXISTS (SELECT 1 FROM platform_payments WHERE tenant_id = ${tenantId}::uuid AND kind = 'payment' AND cleared_on IS NOT NULL) AS paid`) as unknown as Array<{ paid: boolean }>;
    const [billing] = await sqlp()`SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1`;
    const isBilling = billing?.billing_tenant_id && String(billing.billing_tenant_id) === tenantId;
    if (!a) return { attribution: null, canEnterCode: !paid && !isBilling };
    const firstPaid = a.first_paid ? new Date(String(day(a.first_paid))) : null;
    const withinWindow = !firstPaid || Date.now() - firstPaid.getTime() <= Number(a.dispute_days) * 86_400_000;
    return {
      attribution: {
        id: String(a.id),
        partnerName: String(a.partner_name),
        source: String(a.source),
        status: String(a.status),
        startedAt: iso(a.started_at) ?? '',
        hideName: Boolean(a.hide_name),
        disputeOpen: Boolean(a.dispute_open),
        canDispute: withinWindow && !a.dispute_open,
        welcome: Number(a.welcome_bp) > 0 && Number(a.welcome_months) > 0
          ? { ratePct: String(Number(a.welcome_bp) / 100), months: Number(a.welcome_months), used: await welcomeMonthsUsed(tenantId) }
          : null,
      },
      canEnterCode: false,
    };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

const ATTRIBUTE_TEXT: Record<string, string> = {
  invalid: 'Enter the code as the partner gave it, for example KASUN-2027.',
  not_found: 'That code was not found. Check it with the partner who gave it to you.',
  already: 'This company already joined through a partner.',
  paid: 'A code can be added only before the first payment to BookOne.',
  own: 'A company cannot use the code of a partner its own people belong to.',
  error: 'The code could not be added. Try again.',
};

/** The company's keyed registration-number hash, to refuse a partner's own company (9.8). */
async function companyRegHash(tenantId: string): Promise<string | null> {
  const [p] = await sqlp()`SELECT registration_number FROM company_profiles WHERE tenant_id = ${tenantId}::uuid AND voided_at IS NULL LIMIT 1`;
  const reg = p?.registration_number ? normaliseRegNo(String(p.registration_number)) : null;
  return reg ? hashField(reg, 'reg_no', partnerDataKeys().hashing) : null;
}

export async function enterReferralCode(tenantId: string, userId: string, rawCode: string): Promise<string> {
  const code = normaliseCode(rawCode);
  if (!code) throw new Error(ATTRIBUTE_TEXT.invalid);
  const [r] = await sqlp()`SELECT public.referral_attribute_code(${tenantId}::uuid, ${`code:${code}`}, ${userId}, ${await companyRegHash(tenantId)}) AS outcome`;
  const outcome = String(r?.outcome ?? 'error');
  if (outcome !== 'ok') throw new Error(ATTRIBUTE_TEXT[outcome] ?? ATTRIBUTE_TEXT.error);
  await announceAttribution(tenantId);
  return code;
}

async function announceAttribution(tenantId: string) {
  const [a] = await sqlp()`
    SELECT a.id, a.partner_id, a.hide_name, t.name FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
     WHERE a.tenant_id = ${tenantId}::uuid AND a.status = 'pending'`;
  if (!a) return;
  const name = a.hide_name ? 'A new company' : String(a.name);
  await tellPartner(String(a.partner_id), {
    template: 'referral_signup',
    subject: `${name} joined BookOne through you`,
    body: `${name} signed up for BookOne with your code or link. Commission starts with its first cleared payment. See Partner Hub → Referrals.`,
    dedupeKey: `referral_signup:${String(a.id)}`,
  });
}

export async function setReferralNameHidden(tenantId: string, hide: boolean): Promise<void> {
  const rows = await sqlp()`
    UPDATE referral_attributions SET hide_name = ${hide}
     WHERE tenant_id = ${tenantId}::uuid AND status IN ('pending', 'active') RETURNING id`;
  if (!rows[0]) throw new Error('This company did not join through a partner.');
}

export async function disputeReferral(tenantId: string, userId: string, statement: string): Promise<void> {
  const text = statement.trim();
  if (text.length < 10) throw new Error('Tell BookOne in a sentence why this is not right.');
  const info = await companyReferral(tenantId);
  const a = info?.attribution;
  if (!a) throw new Error('This company did not join through a partner.');
  if (!a.canDispute) throw new Error(a.disputeOpen ? 'A dispute about this is already open.' : 'The time to dispute this has passed. Contact BookOne support.');
  await sqlp()`
    INSERT INTO referral_disputes (attribution_id, raised_by_kind, raised_by, statement)
    VALUES (${a.id}::uuid, 'customer', ${userId}, ${text.slice(0, 2000)})`;
}

// ---------- Control Room ----------

export type AttributionRow = {
  id: string;
  tenantId: string;
  company: string;
  partnerId: string;
  partner: string;
  source: string;
  status: string;
  ratePct: string;
  startedAt: string;
  lockedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  reason: string | null;
  evidence: string | null;
  createdBy: string;
  approvedBy: string | null;
  earned: string;
};

export async function listAttributions(filter: { partnerId?: string } = {}): Promise<AttributionRow[]> {
  try {
    const rows = await sqlp()`
      SELECT a.*, t.name AS company, coalesce(o.trading_name, o.legal_name) AS partner,
             coalesce((SELECT sum(e.amount) FROM partner_commission_entries e WHERE e.attribution_id = a.id AND e.kind = 'accrue'), 0)
               - coalesce((SELECT sum(e.amount) FROM partner_commission_entries e WHERE e.attribution_id = a.id AND e.kind = 'clawback'), 0) AS earned
        FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id JOIN partner_orgs o ON o.id = a.partner_id
       WHERE ${filter.partnerId ? sqlp()`a.partner_id = ${filter.partnerId}::uuid` : sqlp()`true`}
       ORDER BY CASE a.status WHEN 'proposed' THEN 0 WHEN 'pending' THEN 1 WHEN 'active' THEN 2 ELSE 3 END, a.created_at DESC
       LIMIT 1000`;
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      company: String(r.company),
      partnerId: String(r.partner_id),
      partner: String(r.partner),
      source: String(r.source),
      status: String(r.status),
      ratePct: (Number(r.rate_bp) / 100).toFixed(2).replace(/\.00$/, ''),
      startedAt: iso(r.started_at) ?? '',
      lockedAt: iso(r.locked_at),
      endedAt: iso(r.ended_at),
      endReason: r.end_reason ? String(r.end_reason) : null,
      reason: r.reason ? String(r.reason) : null,
      evidence: r.evidence ? String(r.evidence) : null,
      createdBy: String(r.created_by),
      approvedBy: r.approved_by ? String(r.approved_by) : null,
      earned: money(r.earned),
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function proposeManualAttribution(input: { tenantId: string; partnerId: string; reason: string; evidence: string }, operatorId: string): Promise<void> {
  if (input.reason.trim().length < 5 || input.evidence.trim().length < 5) throw new Error('Give the reason and the evidence (for example the introduction email).');
  const [ro] = await sqlp()`
    SELECT ro.terms_id, (t.rates->>'commission_bp')::int AS rate FROM partner_roles ro JOIN programme_terms t ON t.id = ro.terms_id
     WHERE ro.partner_id = ${input.partnerId}::uuid AND ro.role = 'referrer' AND ro.status = 'active'`;
  if (!ro) throw new Error('That partner is not a live referrer.');
  await sqlp()`
    INSERT INTO referral_attributions (tenant_id, partner_id, source, terms_id, rate_bp, company_reg_hash, status, reason, evidence, created_by)
    VALUES (${input.tenantId}::uuid, ${input.partnerId}::uuid, 'manual', ${String(ro.terms_id)}::uuid, ${Number(ro.rate)},
            ${await companyRegHash(input.tenantId)}, 'proposed', ${input.reason.trim().slice(0, 500)}, ${input.evidence.trim().slice(0, 1000)}, ${operatorId})`;
}

export async function approveAttribution(id: string, operatorId: string): Promise<{ tenantId: string }> {
  const rows = await sqlp()`
    UPDATE referral_attributions SET status = 'pending', approved_by = ${operatorId}
     WHERE id = ${id}::uuid AND status = 'proposed' RETURNING tenant_id`;
  if (!rows[0]) throw new Error('That attribution is not waiting for approval.');
  await announceAttribution(String(rows[0].tenant_id)).catch(() => undefined);
  return { tenantId: String(rows[0].tenant_id) };
}

export async function closeAttribution(id: string, operatorId: string, reason: string): Promise<{ status: string }> {
  const why = reason.trim();
  if (why.length < 3) throw new Error('Say why.');
  const [a] = await sqlp()`SELECT status FROM referral_attributions WHERE id = ${id}::uuid`;
  if (!a) throw new Error('Attribution not found.');
  const to = String(a.status) === 'active' ? 'ended' : 'void';
  await sqlp()`
    UPDATE referral_attributions SET status = ${to}, end_reason = ${why.slice(0, 40)}
     WHERE id = ${id}::uuid AND status IN ('proposed', 'pending', 'active')`;
  void operatorId;
  return { status: to };
}

export type DisputeRow = {
  id: string;
  attributionId: string;
  company: string;
  partner: string;
  attributionStatus: string;
  raisedByKind: string;
  statement: string;
  status: string;
  decision: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export async function listDisputes(): Promise<DisputeRow[]> {
  try {
    const rows = await sqlp()`
      SELECT d.*, a.status AS attribution_status, t.name AS company, coalesce(o.trading_name, o.legal_name) AS partner
        FROM referral_disputes d
        JOIN referral_attributions a ON a.id = d.attribution_id
        JOIN tenants t ON t.id = a.tenant_id
        JOIN partner_orgs o ON o.id = a.partner_id
       ORDER BY CASE d.status WHEN 'open' THEN 0 ELSE 1 END, d.created_at DESC LIMIT 500`;
    return rows.map((r) => ({
      id: String(r.id),
      attributionId: String(r.attribution_id),
      company: String(r.company),
      partner: String(r.partner),
      attributionStatus: String(r.attribution_status),
      raisedByKind: String(r.raised_by_kind),
      statement: String(r.statement),
      status: String(r.status),
      decision: r.decision ? String(r.decision) : null,
      createdAt: iso(r.created_at) ?? '',
      decidedAt: iso(r.decided_at),
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

/** Upheld: the attribution is void (before the lock) or ends (after it). Commission already earned stays; correct it with an adjustment. */
export async function decideDispute(id: string, operatorId: string, verdict: 'upheld' | 'rejected', decision: string): Promise<void> {
  const text = decision.trim();
  if (text.length < 5) throw new Error('Write the decision and why.');
  await sqlp().begin(async (tx) => {
    const [d] = await tx`
      UPDATE referral_disputes SET status = ${verdict}, decision = ${text.slice(0, 1000)}, decided_by = ${operatorId}
       WHERE id = ${id}::uuid AND status = 'open' RETURNING attribution_id`;
    if (!d) throw new Error('That dispute is not open.');
    if (verdict === 'upheld') {
      await tx`
        UPDATE referral_attributions
           SET status = CASE WHEN status = 'active' THEN 'ended' ELSE 'void' END, end_reason = 'dispute_upheld'
         WHERE id = ${String(d.attribution_id)}::uuid AND status IN ('proposed', 'pending', 'active')`;
    }
  });
}

export async function partnerCommission(partnerId: string): Promise<{ totals: CommissionTotals; entries: CommissionEntryRow[] } | null> {
  try {
    return await ledgerFor(partnerId, 500);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

// ---------- The job ----------

/**
 * Lead matching (9.3 source 1): a company created in the last year whose registration number or phone matches an active
 * lead is attributed to that lead's partner, replacing a weaker code or link attribution that has not locked yet. The
 * keyed hashes are computed here (the key is not in the database).
 */
export async function matchLeadsOnce(): Promise<number> {
  const keys = partnerDataKeys();
  const rows = await sqlp()`
    SELECT p.tenant_id, p.registration_number, p.phone
      FROM company_profiles p JOIN tenants t ON t.id = p.tenant_id
     WHERE p.voided_at IS NULL AND t.created_at > now() - interval '1 year'
       AND (p.registration_number IS NOT NULL OR p.phone IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM referral_attributions a WHERE a.tenant_id = p.tenant_id AND a.status IN ('active', 'ended'))
       AND NOT EXISTS (SELECT 1 FROM referral_attributions a WHERE a.tenant_id = p.tenant_id AND a.source IN ('lead', 'manual') AND a.status IN ('proposed', 'pending'))
       AND NOT EXISTS (SELECT 1 FROM platform_payments x WHERE x.tenant_id = p.tenant_id AND x.kind = 'payment' AND x.cleared_on IS NOT NULL)
     LIMIT 500`;
  let matched = 0;
  for (const r of rows) {
    const tenantId = String(r.tenant_id);
    const reg = r.registration_number ? normaliseRegNo(String(r.registration_number)) : null;
    const phone = r.phone ? normalisePhone(String(r.phone)) : null;
    const regHash = reg ? hashField(reg, 'reg_no', keys.hashing) : null;
    const phoneHash = phone ? hashField(phone, 'phone', keys.hashing) : null;
    // Registration number is matched exactly; a phone match needs the business name too (9.3), so it waits for an operator.
    if (!regHash) continue;
    const [lead] = await sqlp()`
      SELECT l.id, l.partner_id FROM referral_leads l
       WHERE l.status = 'active' AND l.expires_at > now() AND l.reg_no_hash = ${regHash}
         AND public.partner_is_live_referrer(l.partner_id)
       ORDER BY l.registered_at LIMIT 1`;
    void phoneHash;
    if (!lead) continue;
    try {
      await sqlp().begin(async (tx) => {
        const [ro] = await tx`
          SELECT ro.terms_id, (t.rates->>'commission_bp')::int AS rate FROM partner_roles ro JOIN programme_terms t ON t.id = ro.terms_id
           WHERE ro.partner_id = ${String(lead.partner_id)}::uuid AND ro.role = 'referrer' AND ro.status = 'active'`;
        if (!ro) return;
        await tx`
          UPDATE referral_attributions SET status = 'void', end_reason = 'replaced_by_lead'
           WHERE tenant_id = ${tenantId}::uuid AND status = 'pending' AND source IN ('code', 'link')`;
        await tx`
          INSERT INTO referral_attributions (tenant_id, partner_id, source, source_id, terms_id, rate_bp, company_reg_hash, status, created_by)
          VALUES (${tenantId}::uuid, ${String(lead.partner_id)}::uuid, 'lead', ${String(lead.id)}::uuid, ${String(ro.terms_id)}::uuid,
                  ${Number(ro.rate)}, ${regHash}, 'pending', 'lead-match')`;
        await tx`UPDATE referral_leads SET status = 'converted', tenant_id = ${tenantId}::uuid WHERE id = ${String(lead.id)}::uuid`;
      });
      matched += 1;
      await announceAttribution(tenantId).catch(() => undefined);
    } catch (error) {
      // Self-referral and other refusals: leave it; CoreGuard and the operator see the lead.
      if (!(error instanceof Error && /G26|referral_/.test(error.message))) throw error;
    }
  }
  return matched;
}

export type ReferralRun = { locked: number; void: number; accrued: number; released: number; clawed_back: number; leads_expired: number; clicks_deleted: number; leads_matched: number };

/** Runs with the billing job (every ten minutes): lead matching, then the commission job in the database. */
export async function runReferralsOnce(): Promise<ReferralRun | null> {
  try {
    const leads = await matchLeadsOnce();
    // Sign-up attributes in the sign-in code (packages/auth); the partner hears about it here, once.
    const fresh = await sqlp()`
      SELECT tenant_id FROM referral_attributions WHERE status = 'pending' AND created_at > now() - interval '2 days'`;
    for (const f of fresh) await announceAttribution(String(f.tenant_id)).catch(() => undefined);
    const [r] = await sqlp()`SELECT public.referral_run_once() AS result`;
    const result = (typeof r?.result === 'string' ? JSON.parse(r.result) : r?.result) as Omit<ReferralRun, 'leads_matched'>;
    return { ...result, leads_matched: leads };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

/** Choices for a manual attribution: companies with no live attribution (not the billing company), and live referrers. */
export async function manualAttributionChoices(): Promise<{ companies: Array<{ id: string; name: string }>; partners: Array<{ id: string; name: string }> }> {
  try {
    const companies = await sqlp()`
      SELECT t.id, t.name FROM tenants t
       WHERE t.voided_at IS NULL
         AND t.id IS DISTINCT FROM (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1)
         AND NOT EXISTS (SELECT 1 FROM referral_attributions a WHERE a.tenant_id = t.id AND a.status IN ('proposed', 'pending', 'active'))
       ORDER BY t.name LIMIT 2000`;
    const partners = await sqlp()`
      SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name FROM partner_orgs o
       WHERE public.partner_is_live_referrer(o.id) ORDER BY 2`;
    return {
      companies: companies.map((r) => ({ id: String(r.id), name: String(r.name) })),
      partners: partners.map((r) => ({ id: String(r.id), name: String(r.name) })),
    };
  } catch (error) {
    if (missing(error)) return { companies: [], partners: [] };
    throw error;
  }
}
