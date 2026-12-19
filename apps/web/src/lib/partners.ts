import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { platformSql } from '@bookone/db';
import {
  DOCUMENT_KIND_LABEL,
  PARTNER_STATUS,
  ROLE_LABEL,
  hubCan,
  looksLikeEmail,
  normaliseAccountNo,
  normaliseNic,
  normalisePhone,
  normaliseRegNo,
} from '@bookone/partners';
import { decryptField, encryptField, hashField, maskTail, partnerDataKeys } from '@bookone/partners/crypto';
import { makeS3Client, s3Configured } from '@/lib/product-image';
import { notifyInApp, queueEmail } from '@/lib/notify';

/**
 * The partner registry (docs/PARTNER_PROGRAMME_DESIGN.md 7, migration 102): partner organisations, their members, roles,
 * documents, payout accounts and accepted terms. Platform tables, read and written here with the platform login: every
 * Hub read and write names the partner and checks that the signed-in person is an active member with the needed Hub role
 * (the Hub's own row-level policy, app.current_partner_id, is in place for when the Hub gets its own login). The database
 * enforces the rules (statuses, terms, documents, bank details; guard G26 part 6).
 */
const sqlp = () => platformSql();

const missing = (error: unknown) => error instanceof Error && /partner_|programme_terms/.test(error.message) && /does not exist/.test(error.message);

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const txt = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

export const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;
export const DOCUMENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

/** Plain refusals from the database rules (raised by triggers with a "partners:" or "G26:" prefix). */
export function partnerErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/partner_orgs_nic_uq/.test(message)) return 'A partner with this NIC or passport number is already registered.';
  if (/partner_orgs_reg_uq/.test(message)) return 'A partner with this business registration number is already registered.';
  if (/partner_members_active_uq/.test(message)) return 'That person is already a member.';
  if (/partner_terms_acceptances_uq/.test(message)) return 'These terms were accepted already.';
  if (/referral_codes_code_uq/.test(message)) return 'That code is taken. Choose another.';
  if (/referral_leads_(reg|phone)_uq/.test(message)) return 'Another partner has already registered this business.';
  if (/referral_attributions_live_uq/.test(message)) return 'This company is already attributed to a partner.';
  if (/referral_disputes_open_uq/.test(message)) return 'A dispute about this is already open.';
  const m = /^(?:COREGUARD )?(?:partners|G26|notifications):\s*(.+)$/.exec(message);
  if (m) return m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1) + (m[1]!.endsWith('.') ? '' : '.');
  return message;
}

// ---------- Terms ----------

export type TermsRow = {
  id: string;
  role: string;
  version: number;
  title: string;
  body: string;
  textHash: string;
  rates: Record<string, number>;
  settings: Record<string, number>;
  effectiveFrom: string;
  createdAt: string;
  current: boolean;
};

function mapTerms(r: Record<string, unknown>, currentIds: Set<string>): TermsRow {
  return {
    id: String(r.id),
    role: String(r.role),
    version: Number(r.version),
    title: String(r.title),
    body: String(r.body),
    textHash: String(r.text_hash),
    rates: (r.rates ?? {}) as Record<string, number>,
    settings: (r.settings ?? {}) as Record<string, number>,
    effectiveFrom: day(r.effective_from) ?? '',
    createdAt: iso(r.created_at) ?? '',
    current: currentIds.has(String(r.id)),
  };
}

/** Every terms version; `current` marks the one in force today for its role. */
export async function listTerms(): Promise<TermsRow[]> {
  try {
    const rows = await sqlp()`SELECT * FROM programme_terms ORDER BY role, version DESC`;
    const current = new Set<string>();
    const seen = new Set<string>();
    const today = new Date().toISOString().slice(0, 10);
    for (const r of rows) {
      const role = String(r.role);
      if (!seen.has(role) && (day(r.effective_from) ?? '') <= today) {
        seen.add(role);
        current.add(String(r.id));
      }
    }
    return rows.map((r) => mapTerms(r, current));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function currentTerms(role: string): Promise<TermsRow | null> {
  return (await listTerms()).find((t) => t.role === role && t.current) ?? null;
}

export async function publishTerms(input: {
  role: string;
  title: string;
  body: string;
  rates: Record<string, number>;
  settings: Record<string, number>;
  effectiveFrom: string;
  operatorId: string;
}): Promise<TermsRow> {
  const [last] = await sqlp()`SELECT version FROM programme_terms WHERE role = ${input.role} ORDER BY version DESC LIMIT 1`;
  const version = Number(last?.version ?? 0) + 1;
  const rows = await sqlp()`
    INSERT INTO programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES (${input.role}, ${version}, ${input.title}, ${JSON.stringify(input.rates)}::jsonb, ${JSON.stringify(input.settings)}::jsonb,
            ${input.body}, encode(sha256(convert_to(${input.body}::text, 'UTF8')), 'hex'), ${input.effectiveFrom}::date, ${input.operatorId})
    RETURNING *`;
  return mapTerms(rows[0]!, new Set());
}

// ---------- Settings ----------

export type PartnerSettings = { applicationsOpen: boolean; payoutAccountWaitDays: number };

export async function partnerSettings(): Promise<PartnerSettings> {
  try {
    const [r] = await sqlp()`SELECT applications_open, payout_account_wait_days FROM partner_programme_settings WHERE id = 1`;
    return { applicationsOpen: r ? Boolean(r.applications_open) : true, payoutAccountWaitDays: Number(r?.payout_account_wait_days ?? 7) };
  } catch (error) {
    if (missing(error)) return { applicationsOpen: false, payoutAccountWaitDays: 7 };
    throw error;
  }
}

export async function savePartnerSettings(settings: PartnerSettings, operatorId: string): Promise<void> {
  await sqlp()`
    UPDATE partner_programme_settings
       SET applications_open = ${settings.applicationsOpen}, payout_account_wait_days = ${settings.payoutAccountWaitDays},
           updated_at = now(), updated_by = ${operatorId}
     WHERE id = 1`;
}

// ---------- Memberships ----------

export type Partnership = { partnerId: string; name: string; status: string; hubRole: string };

export async function partnershipsFor(userId: string): Promise<Partnership[]> {
  try {
    const rows = await sqlp()`
      SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name, o.status, m.hub_role
        FROM partner_members m JOIN partner_orgs o ON o.id = m.partner_id
       WHERE m.user_id = ${userId} AND m.status = 'active'
       ORDER BY o.created_at`;
    return rows.map((r) => ({ partnerId: String(r.id), name: String(r.name), status: String(r.status), hubRole: String(r.hub_role) }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

async function memberRole(partnerId: string, userId: string): Promise<string | null> {
  const [r] = await sqlp()`
    SELECT hub_role FROM partner_members WHERE partner_id = ${partnerId}::uuid AND user_id = ${userId} AND status = 'active'`;
  return r ? String(r.hub_role) : null;
}

async function requireMember(partnerId: string, userId: string, need?: 'bank' | 'team' | 'documents' | 'terms' | 'money'): Promise<string> {
  const role = await memberRole(partnerId, userId);
  if (!role) throw new Error('You are not a member of this partner.');
  if (need && !hubCan(role, need)) throw new Error('Your role in this partner cannot do that. Ask the owner.');
  return role;
}

async function ownerContacts(partnerId: string): Promise<{ userId: string; email: string }[]> {
  const rows = await sqlp()`
    SELECT m.user_id, coalesce(u.email, m.email) AS email
      FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
     WHERE m.partner_id = ${partnerId}::uuid AND m.status = 'active' AND m.hub_role IN ('owner', 'admin')`;
  return rows.map((r) => ({ userId: String(r.user_id), email: String(r.email) }));
}

/** Email and in-app note to the partner's owners and admins. */
async function tellPartner(partnerId: string, input: { template: string; subject: string; body: string; dedupeKey?: string; link?: string }) {
  for (const c of await ownerContacts(partnerId)) {
    await queueEmail({
      to: c.email,
      userId: c.userId,
      template: input.template,
      subject: input.subject,
      body: input.body,
      dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${c.userId}` : undefined,
    });
    await notifyInApp({ userId: c.userId, partnerId, title: input.subject, body: input.body, link: input.link ?? '/hub' });
  }
}

// ---------- Reading one partner ----------

export type PartnerRoleRow = { id: string; role: string; status: string; termsVersion: number | null; decidedAt: string | null; reason: string | null };
export type PartnerDocumentRow = {
  id: string;
  kind: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  expiresOn: string | null;
  status: string;
  reviewNote: string | null;
  createdAt: string;
};
export type PayoutAccountRow = {
  id: string;
  bankName: string;
  branch: string;
  accountName: string;
  accountTail: string;
  status: string;
  reviewNote: string | null;
  usableFrom: string | null;
  proofDocumentId: string;
  createdAt: string;
};
export type MemberRow = { id: string; userId: string; email: string; name: string | null; hubRole: string; twoFactor: boolean; createdAt: string };
export type AcceptanceRow = { termsId: string; role: string; version: number; title: string; acceptedAt: string; acceptedBy: string };
export type PartnerEventRow = { from: string | null; to: string; reason: string | null; at: string };

export type PartnerDetail = {
  id: string;
  kind: string;
  legalName: string;
  tradingName: string | null;
  email: string;
  phone: string;
  address: string;
  district: string | null;
  tin: string | null;
  vatNumber: string | null;
  status: string;
  statusReason: string | null;
  tier: string;
  createdAt: string;
  /** Masked in the Hub ("•••• 5678"); in full for operators. */
  idNumber: string;
  roles: PartnerRoleRow[];
  documents: PartnerDocumentRow[];
  payoutAccounts: PayoutAccountRow[];
  members: MemberRow[];
  acceptances: AcceptanceRow[];
  events: PartnerEventRow[];
};

async function loadPartner(partnerId: string, full: boolean): Promise<PartnerDetail | null> {
  const [o] = await sqlp()`SELECT * FROM partner_orgs WHERE id = ${partnerId}::uuid`;
  if (!o) return null;
  const keys = partnerDataKeys();
  let idNumber = '';
  try {
    if (o.kind === 'individual' && o.nic_enc) idNumber = decryptField(String(o.nic_enc), 'nic', partnerId, keys.encryption);
    if (o.kind === 'business' && o.reg_no_enc) idNumber = decryptField(String(o.reg_no_enc), 'reg_no', partnerId, keys.encryption);
  } catch {
    idNumber = '(cannot be read with this server key)';
  }
  const [roles, docs, accounts, members, acceptances, events] = await Promise.all([
    sqlp()`SELECT r.*, t.version AS terms_version FROM partner_roles r LEFT JOIN programme_terms t ON t.id = r.terms_id
            WHERE r.partner_id = ${partnerId}::uuid ORDER BY r.created_at`,
    sqlp()`SELECT * FROM partner_documents WHERE partner_id = ${partnerId}::uuid ORDER BY created_at DESC`,
    sqlp()`SELECT * FROM partner_payout_accounts WHERE partner_id = ${partnerId}::uuid ORDER BY created_at DESC`,
    sqlp()`SELECT m.*, u.name AS user_name, coalesce(u.email, m.email) AS user_email,
                  EXISTS (SELECT 1 FROM auth_user_mfa f WHERE f.user_id = m.user_id AND f.status = 'active') AS two_factor
             FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
            WHERE m.partner_id = ${partnerId}::uuid AND m.status = 'active' ORDER BY m.created_at`,
    sqlp()`SELECT a.*, t.role, t.version, t.title, coalesce(u.email, a.accepted_by) AS by_email
             FROM partner_terms_acceptances a JOIN programme_terms t ON t.id = a.terms_id
             LEFT JOIN auth_users u ON u.id = a.accepted_by
            WHERE a.partner_id = ${partnerId}::uuid ORDER BY a.accepted_at`,
    sqlp()`SELECT * FROM partner_org_events WHERE partner_id = ${partnerId}::uuid ORDER BY seq DESC`,
  ]);
  return {
    id: partnerId,
    kind: String(o.kind),
    legalName: String(o.legal_name),
    tradingName: txt(o.trading_name),
    email: String(o.email),
    phone: String(o.phone),
    address: String(o.address),
    district: txt(o.district),
    tin: txt(o.tin),
    vatNumber: txt(o.vat_number),
    status: String(o.status),
    statusReason: txt(o.status_reason),
    tier: String(o.tier),
    createdAt: iso(o.created_at) ?? '',
    idNumber: full || !idNumber ? idNumber : maskTail(idNumber),
    roles: roles.map((r) => ({
      id: String(r.id),
      role: String(r.role),
      status: String(r.status),
      termsVersion: r.terms_version == null ? null : Number(r.terms_version),
      decidedAt: iso(r.decided_at),
      reason: txt(r.decision_reason),
    })),
    documents: docs.map((d) => ({
      id: String(d.id),
      kind: String(d.kind),
      fileName: String(d.file_name),
      contentType: String(d.content_type),
      sizeBytes: Number(d.size_bytes),
      expiresOn: day(d.expires_on),
      status: String(d.status),
      reviewNote: txt(d.review_note),
      createdAt: iso(d.created_at) ?? '',
    })),
    payoutAccounts: accounts.map((a) => {
      let tail = `•••• ${String(a.account_last4)}`;
      if (full) {
        try {
          tail = decryptField(String(a.account_no_enc), 'account_no', partnerId, keys.encryption);
        } catch {
          /* keep the tail */
        }
      }
      return {
        id: String(a.id),
        bankName: String(a.bank_name),
        branch: String(a.branch),
        accountName: String(a.account_name),
        accountTail: tail,
        status: String(a.status),
        reviewNote: txt(a.review_note),
        usableFrom: day(a.usable_from),
        proofDocumentId: String(a.proof_document_id),
        createdAt: iso(a.created_at) ?? '',
      };
    }),
    members: members.map((m) => ({
      id: String(m.id),
      userId: String(m.user_id),
      email: String(m.user_email),
      name: txt(m.user_name),
      hubRole: String(m.hub_role),
      twoFactor: Boolean(m.two_factor),
      createdAt: iso(m.created_at) ?? '',
    })),
    acceptances: acceptances.map((a) => ({
      termsId: String(a.terms_id),
      role: String(a.role),
      version: Number(a.version),
      title: String(a.title),
      acceptedAt: iso(a.accepted_at) ?? '',
      acceptedBy: String(a.by_email),
    })),
    events: events.map((e) => ({ from: txt(e.from_status), to: String(e.to_status), reason: txt(e.reason), at: iso(e.created_at) ?? '' })),
  };
}

/** The Hub's view of a partner: only for its active members; identity and bank numbers masked. */
export async function hubPartner(partnerId: string, userId: string): Promise<(PartnerDetail & { myRole: string }) | null> {
  const role = await memberRole(partnerId, userId).catch((error) => {
    if (missing(error)) return null;
    throw error;
  });
  if (!role) return null;
  const detail = await loadPartner(partnerId, false);
  return detail ? { ...detail, myRole: role } : null;
}

// ---------- Applying ----------

export type ApplyInput = {
  kind: 'individual' | 'business';
  legalName: string;
  tradingName: string;
  idNumber: string;
  tin: string;
  vatNumber: string;
  email: string;
  phone: string;
  address: string;
  district: string;
  acceptAgreement: string;
  acceptReferral: string;
};

/** Apply (section 7.1): the organisation, its owner, the accepted agreement and referral terms, and the referrer role. */
export async function applyAsPartner(input: ApplyInput, user: { userId: string; email: string }, meta: { ip: string | null; userAgent: string | null }): Promise<string> {
  const settings = await partnerSettings();
  if (!settings.applicationsOpen) throw new Error('Partner applications are closed for now.');
  const existing = await partnershipsFor(user.userId);
  if (existing.some((p) => p.hubRole === 'owner' && !['refused', 'terminated'].includes(p.status))) {
    throw new Error('You already own a partner. Open it from the Partner Hub.');
  }
  const legalName = input.legalName.trim();
  if (legalName.length < 2) throw new Error(input.kind === 'business' ? 'Enter the registered business name.' : 'Enter your full name as on your NIC.');
  const idNumber = input.kind === 'individual' ? normaliseNic(input.idNumber) : normaliseRegNo(input.idNumber);
  if (!idNumber) throw new Error(input.kind === 'individual' ? 'Enter a valid NIC (9 digits and V or X, or 12 digits) or passport number.' : 'Enter the business registration number.');
  const phone = normalisePhone(input.phone);
  if (!phone) throw new Error('Enter a phone number we can call.');
  const email = input.email.trim().toLowerCase();
  if (!looksLikeEmail(email)) throw new Error('Enter a contact email.');
  if (input.address.trim().length < 5) throw new Error('Enter the address.');
  const agreement = await currentTerms('partner');
  const referral = await currentTerms('referrer');
  if (!agreement || !referral) throw new Error('The programme terms are not published yet.');
  if (input.acceptAgreement !== agreement.id || input.acceptReferral !== referral.id) {
    throw new Error('Read and accept the partner agreement and the referral terms.');
  }

  const id = randomUUID();
  const keys = partnerDataKeys();
  const field = input.kind === 'individual' ? 'nic' : 'reg_no';
  const enc = encryptField(idNumber, field, id, keys.encryption);
  const hash = hashField(idNumber, field, keys.hashing);
  await sqlp().begin(async (tx) => {
    await tx`
      INSERT INTO partner_orgs (id, kind, legal_name, trading_name, reg_no_enc, reg_no_hash, nic_enc, nic_hash, tin, vat_number,
                                email, phone, address, district, created_by)
      VALUES (${id}::uuid, ${input.kind}, ${legalName}, ${input.tradingName.trim() || null},
              ${field === 'reg_no' ? enc : null}, ${field === 'reg_no' ? hash : null},
              ${field === 'nic' ? enc : null}, ${field === 'nic' ? hash : null},
              ${input.tin.trim() || null}, ${input.vatNumber.trim() || null}, ${email}, ${phone}, ${input.address.trim()},
              ${input.district.trim() || null}, ${user.userId})`;
    await tx`
      INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by)
      VALUES (${id}::uuid, ${user.userId}, ${user.email}, 'owner', ${user.userId})`;
    for (const t of [agreement, referral]) {
      await tx`
        INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by, ip, user_agent)
        VALUES (${id}::uuid, ${t.id}::uuid, ${t.textHash}, ${user.userId}, ${meta.ip?.slice(0, 64) ?? null}, ${meta.userAgent?.slice(0, 400) ?? null})`;
    }
    await tx`INSERT INTO partner_roles (partner_id, role) VALUES (${id}::uuid, 'referrer')`;
  });
  await queueEmail({
    to: user.email,
    userId: user.userId,
    template: 'partner_application_received',
    subject: 'We received your BookOne partner application',
    body: `Thank you for applying to the BookOne partner programme as ${legalName}.\n\nNext: in the Partner Hub, add your ${input.kind === 'individual' ? 'NIC or passport' : 'business registration certificate'}, a bank letter or statement and your payout account, and turn on two-factor sign-in. BookOne reviews your application after that.`,
    dedupeKey: `partner_applied:${id}`,
  });
  return id;
}

/** After "Needs information": the owner or an admin sends the application back for review. */
export async function resubmitApplication(partnerId: string, userId: string): Promise<void> {
  await requireMember(partnerId, userId, 'terms');
  const rows = await sqlp()`
    UPDATE partner_orgs SET status = 'applied', status_reason = NULL WHERE id = ${partnerId}::uuid AND status = 'needs_info' RETURNING id`;
  if (!rows[0]) throw new Error('Only an application that needs information can be sent again.');
}

export async function updatePartnerContact(
  partnerId: string,
  userId: string,
  input: { tradingName: string; email: string; phone: string; address: string; district: string; tin: string; vatNumber: string },
): Promise<void> {
  await requireMember(partnerId, userId, 'team');
  const phone = normalisePhone(input.phone);
  if (!phone) throw new Error('Enter a phone number we can call.');
  const email = input.email.trim().toLowerCase();
  if (!looksLikeEmail(email)) throw new Error('Enter a contact email.');
  if (input.address.trim().length < 5) throw new Error('Enter the address.');
  await sqlp()`
    UPDATE partner_orgs
       SET trading_name = ${input.tradingName.trim() || null}, email = ${email}, phone = ${phone}, address = ${input.address.trim()},
           district = ${input.district.trim() || null}, tin = ${input.tin.trim() || null}, vat_number = ${input.vatNumber.trim() || null}
     WHERE id = ${partnerId}::uuid AND status NOT IN ('refused', 'terminated')`;
}

// ---------- Documents ----------

const LOCAL_ROOT = () => path.join(process.cwd(), '.data', 'partner-files');

async function storeBytes(key: string, bytes: Buffer, contentType: string) {
  if (s3Configured()) {
    await makeS3Client().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: bytes, ContentType: contentType, ContentLength: bytes.length }));
    return;
  }
  const abs = path.join(LOCAL_ROOT(), ...key.split('/'));
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

async function readBytes(key: string): Promise<Buffer | null> {
  if (!/^partners\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}\.[a-z]{3,4}$/.test(key)) return null;
  if (s3Configured()) {
    try {
      const res = await makeS3Client().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch {
      return null;
    }
  }
  return readFile(path.join(LOCAL_ROOT(), ...key.split('/'))).catch(() => null);
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function addPartnerDocument(
  partnerId: string,
  userId: string,
  input: { kind: string; fileName: string; contentType: string; bytes: Buffer; expiresOn: string | null },
): Promise<string> {
  await requireMember(partnerId, userId, 'documents');
  if (!DOCUMENT_KIND_LABEL[input.kind]) throw new Error('Choose what the document is.');
  if (!DOCUMENT_TYPES.has(input.contentType)) throw new Error('Upload a PDF, JPG, PNG or WebP file.');
  if (input.bytes.length === 0 || input.bytes.length > MAX_DOCUMENT_BYTES) throw new Error('The file must be smaller than 12 MB.');
  if (input.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.expiresOn)) throw new Error('Choose a valid expiry date.');
  const id = randomUUID();
  const key = `partners/${partnerId}/documents/${id}.${EXT[input.contentType]}`;
  await storeBytes(key, input.bytes, input.contentType);
  await sqlp()`
    INSERT INTO partner_documents (id, partner_id, kind, storage_key, file_name, content_type, size_bytes, expires_on, uploaded_by)
    VALUES (${id}::uuid, ${partnerId}::uuid, ${input.kind}, ${key}, ${input.fileName.slice(0, 200) || 'document'}, ${input.contentType},
            ${input.bytes.length}, ${input.expiresOn}::date, ${userId})`;
  return id;
}

/** A document's bytes for a member of its partner, or for an operator (`userId` null). */
export async function readPartnerDocument(documentId: string, userId: string | null): Promise<{ bytes: Buffer; contentType: string; fileName: string } | null> {
  const [d] = await sqlp()`SELECT partner_id, storage_key, content_type, file_name FROM partner_documents WHERE id = ${documentId}::uuid`;
  if (!d) return null;
  if (userId !== null && !(await memberRole(String(d.partner_id), userId))) return null;
  const bytes = await readBytes(String(d.storage_key));
  return bytes ? { bytes, contentType: String(d.content_type), fileName: String(d.file_name) } : null;
}

// ---------- Payout account ----------

export async function addPayoutAccount(
  partnerId: string,
  userId: string,
  input: { bankName: string; branch: string; accountName: string; accountNo: string; proofDocumentId: string },
): Promise<void> {
  await requireMember(partnerId, userId, 'bank');
  const accountNo = normaliseAccountNo(input.accountNo);
  if (!accountNo) throw new Error('Enter the account number (digits only).');
  if (input.bankName.trim().length < 2 || input.branch.trim().length < 2) throw new Error('Enter the bank and the branch.');
  if (input.accountName.trim().length < 2) throw new Error('Enter the name on the account.');
  const [org] = await sqlp()`SELECT legal_name, status FROM partner_orgs WHERE id = ${partnerId}::uuid`;
  if (!org || ['refused', 'terminated'].includes(String(org.status))) throw new Error('This partner is closed.');
  const keys = partnerDataKeys();
  const hadVerified = await sqlp()`SELECT 1 FROM partner_payout_accounts WHERE partner_id = ${partnerId}::uuid AND status = 'verified'`;
  await sqlp()`
    INSERT INTO partner_payout_accounts (partner_id, bank_name, branch, account_name, account_no_enc, account_no_hash, account_last4,
                                         proof_document_id, created_by)
    VALUES (${partnerId}::uuid, ${input.bankName.trim()}, ${input.branch.trim()}, ${input.accountName.trim()},
            ${encryptField(accountNo, 'account_no', partnerId, keys.encryption)}, ${hashField(accountNo, 'account_no', keys.hashing)},
            ${accountNo.slice(-4)}, ${input.proofDocumentId}::uuid, ${userId})`;
  // Bank details changed: always instant, to the owners and admins (section 9.6).
  await tellPartner(partnerId, {
    template: 'partner_bank_changed',
    subject: hadVerified.length ? 'Your BookOne payout account is being changed' : 'Payout account added',
    body: `A payout account ending ${accountNo.slice(-4)} at ${input.bankName.trim()} was added to ${String(org.legal_name)}. BookOne checks it against your bank letter before any payout${hadVerified.length ? ', and payouts wait a few days after a change' : ''}.\n\nIf you did not do this, sign in and contact BookOne at once.`,
    link: '/hub/profile?tab=bank',
  });
}

// ---------- Team ----------

export async function addPartnerMember(partnerId: string, userId: string, input: { email: string; hubRole: string }): Promise<void> {
  const myRole = await requireMember(partnerId, userId, 'team');
  const email = input.email.trim().toLowerCase();
  if (!looksLikeEmail(email)) throw new Error('Enter their email.');
  if (!['admin', 'agent', 'finance', 'owner'].includes(input.hubRole)) throw new Error('Choose a role.');
  if (input.hubRole === 'owner' && myRole !== 'owner') throw new Error('Only an owner can add another owner.');
  const [u] = await sqlp()`SELECT id, email FROM auth_users WHERE lower(email) = ${email} LIMIT 1`;
  if (!u) throw new Error('That person needs a BookOne sign-in first. Ask them to create one, then add them.');
  await sqlp()`
    INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by)
    VALUES (${partnerId}::uuid, ${String(u.id)}, ${email}, ${input.hubRole}, ${userId})`;
  const [org] = await sqlp()`SELECT coalesce(trading_name, legal_name) AS name FROM partner_orgs WHERE id = ${partnerId}::uuid`;
  await queueEmail({
    to: email,
    userId: String(u.id),
    template: 'partner_member_added',
    subject: `You were added to ${String(org?.name ?? 'a BookOne partner')}`,
    body: `You can now open ${String(org?.name ?? 'the partner')} in the BookOne Partner Hub. Turn on two-factor sign-in first: the Hub needs it.`,
  });
  await notifyInApp({ userId: String(u.id), partnerId, title: `You were added to ${String(org?.name ?? 'a partner')}`, link: '/hub' });
}

export async function removePartnerMember(partnerId: string, userId: string, memberId: string): Promise<void> {
  const myRole = await requireMember(partnerId, userId, 'team');
  const [m] = await sqlp()`SELECT user_id, hub_role FROM partner_members WHERE id = ${memberId}::uuid AND partner_id = ${partnerId}::uuid AND status = 'active'`;
  if (!m) throw new Error('That member was not found.');
  if (String(m.hub_role) === 'owner' && myRole !== 'owner') throw new Error('Only an owner can remove an owner.');
  await sqlp()`
    UPDATE partner_members SET status = 'removed', removed_at = now(), removed_by = ${userId}
     WHERE id = ${memberId}::uuid AND status = 'active'`;
}

export async function acceptNewTerms(partnerId: string, userId: string, termsId: string, meta: { ip: string | null; userAgent: string | null }): Promise<void> {
  await requireMember(partnerId, userId, 'terms');
  const rows = await sqlp()`
    INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by, ip, user_agent)
    SELECT ${partnerId}::uuid, id, text_hash, ${userId}, ${meta.ip?.slice(0, 64) ?? null}, ${meta.userAgent?.slice(0, 400) ?? null}
      FROM programme_terms WHERE id = ${termsId}::uuid
    RETURNING id`;
  if (!rows[0]) throw new Error('Those terms were not found.');
}

// ---------- Control Room ----------

export type PartnerListRow = {
  id: string;
  name: string;
  kind: string;
  status: string;
  roles: { role: string; status: string }[];
  ownerEmail: string | null;
  appliedAt: string;
  waitingDocuments: number;
  waitingAccounts: number;
  ownerTwoFactor: boolean;
};

export async function listPartnersForOperator(): Promise<PartnerListRow[]> {
  try {
    const rows = await sqlp()`
      SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name, o.kind, o.status, o.created_at,
             (SELECT coalesce(json_agg(json_build_object('role', r.role, 'status', r.status) ORDER BY r.created_at), '[]'::json)
                FROM partner_roles r WHERE r.partner_id = o.id) AS roles,
             (SELECT coalesce(u.email, m.email) FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
               WHERE m.partner_id = o.id AND m.status = 'active' AND m.hub_role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner_email,
             EXISTS (SELECT 1 FROM partner_members m JOIN auth_user_mfa f ON f.user_id = m.user_id AND f.status = 'active'
                      WHERE m.partner_id = o.id AND m.status = 'active' AND m.hub_role = 'owner') AS owner_two_factor,
             (SELECT count(*)::int FROM partner_documents d WHERE d.partner_id = o.id AND d.status = 'pending') AS waiting_documents,
             (SELECT count(*)::int FROM partner_payout_accounts a WHERE a.partner_id = o.id AND a.status = 'pending') AS waiting_accounts
        FROM partner_orgs o ORDER BY o.created_at DESC`;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kind: String(r.kind),
      status: String(r.status),
      roles: (r.roles as { role: string; status: string }[]) ?? [],
      ownerEmail: txt(r.owner_email),
      appliedAt: iso(r.created_at) ?? '',
      waitingDocuments: Number(r.waiting_documents),
      waitingAccounts: Number(r.waiting_accounts),
      ownerTwoFactor: Boolean(r.owner_two_factor),
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function partnerForOperator(partnerId: string): Promise<PartnerDetail | null> {
  try {
    return await loadPartner(partnerId, true);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export type PartnerDecision = 'approve' | 'needs_info' | 'refuse' | 'suspend' | 'reactivate' | 'terminate';

const DECISION_STATUS: Record<PartnerDecision, string> = {
  approve: 'active',
  needs_info: 'needs_info',
  refuse: 'refused',
  suspend: 'suspended',
  reactivate: 'active',
  terminate: 'terminated',
};

export async function decidePartner(partnerId: string, operatorId: string, decision: PartnerDecision, reason: string): Promise<{ name: string; status: string }> {
  const status = DECISION_STATUS[decision];
  const [org] = await sqlp().begin(async (tx) => {
    await tx`SELECT set_config('app.partner_actor', ${operatorId}, true)`;
    return tx`
      UPDATE partner_orgs SET status = ${status}, status_reason = ${reason.trim() || null}
       WHERE id = ${partnerId}::uuid RETURNING coalesce(trading_name, legal_name) AS name`;
  });
  if (!org) throw new Error('That partner was not found.');
  const name = String(org.name);
  const label = PARTNER_STATUS[status]?.label ?? status;
  const why = reason.trim() ? `\n\nReason: ${reason.trim()}` : '';
  const next =
    status === 'needs_info'
      ? '\n\nOpen the Partner Hub, add what is asked, then choose "Send for review".'
      : status === 'active'
        ? '\n\nBookOne now reviews each role you applied for; you will hear when it goes live.'
        : '';
  await tellPartner(partnerId, {
    template: `partner_${status}`,
    subject: `Your BookOne partner application: ${label}`,
    body: `${name} is now: ${label}.${why}${next}`,
    dedupeKey: `partner_status:${partnerId}:${status}:${Date.now()}`,
  });
  return { name, status };
}

export type RoleDecision = 'approve' | 'refuse' | 'suspend' | 'reactivate' | 'terminate';

export async function decideRole(roleId: string, operatorId: string, decision: RoleDecision, reason: string): Promise<{ partnerId: string; role: string; status: string }> {
  const [r] = await sqlp()`SELECT partner_id, role, status FROM partner_roles WHERE id = ${roleId}::uuid`;
  if (!r) throw new Error('That role was not found.');
  const partnerId = String(r.partner_id);
  const role = String(r.role);
  const status = { approve: 'active', refuse: 'refused', suspend: 'suspended', reactivate: 'active', terminate: 'terminated' }[decision];
  let termsId: string | null = null;
  if (decision === 'approve') {
    // The newest terms of this role the partner accepted.
    const [t] = await sqlp()`
      SELECT t.id FROM programme_terms t JOIN partner_terms_acceptances a ON a.terms_id = t.id AND a.partner_id = ${partnerId}::uuid
       WHERE t.role = ${role} ORDER BY t.version DESC LIMIT 1`;
    if (!t) throw new Error(`The partner has not accepted the ${ROLE_LABEL[role]?.toLowerCase() ?? role} terms.`);
    termsId = String(t.id);
  }
  await sqlp()`
    UPDATE partner_roles
       SET status = ${status}, terms_id = coalesce(terms_id, ${termsId}::uuid), decided_by = ${operatorId},
           decision_reason = ${reason.trim() || null}
     WHERE id = ${roleId}::uuid`;
  const label = ROLE_LABEL[role] ?? role;
  await tellPartner(partnerId, {
    template: `partner_role_${status}`,
    subject: status === 'active' ? `You are now a live BookOne ${label.toLowerCase()}` : `BookOne ${label.toLowerCase()} role: ${status}`,
    body:
      status === 'active'
        ? `Your ${label.toLowerCase()} role is live.${role === 'referrer' ? ' Your referral codes and links are in the Partner Hub under Referrals.' : ''}`
        : `Your ${label.toLowerCase()} role is now ${status}.${reason.trim() ? `\n\nReason: ${reason.trim()}` : ''}`,
    dedupeKey: `partner_role:${roleId}:${status}:${Date.now()}`,
  });
  return { partnerId, role, status };
}

export async function reviewDocument(documentId: string, operatorId: string, verdict: 'verified' | 'rejected', note: string): Promise<{ partnerId: string }> {
  const rows = await sqlp()`
    UPDATE partner_documents SET status = ${verdict}, reviewed_by = ${operatorId}, review_note = ${note.trim() || null}
     WHERE id = ${documentId}::uuid RETURNING partner_id, kind`;
  if (!rows[0]) throw new Error('That document was not found.');
  const partnerId = String(rows[0].partner_id);
  if (verdict === 'rejected') {
    await tellPartner(partnerId, {
      template: 'partner_document_rejected',
      subject: 'A document needs to be uploaded again',
      body: `Your ${DOCUMENT_KIND_LABEL[String(rows[0].kind)] ?? 'document'} could not be accepted: ${note.trim()}\n\nUpload a new one in the Partner Hub → Profile → Documents.`,
      link: '/hub/profile?tab=documents',
    });
  }
  return { partnerId };
}

export async function reviewPayoutAccount(accountId: string, operatorId: string, verdict: 'verified' | 'rejected', note: string): Promise<{ partnerId: string }> {
  const rows = await sqlp()`
    UPDATE partner_payout_accounts SET status = ${verdict}, reviewed_by = ${operatorId}, review_note = ${note.trim() || null}
     WHERE id = ${accountId}::uuid RETURNING partner_id, account_last4, usable_from`;
  if (!rows[0]) throw new Error('That payout account was not found.');
  const partnerId = String(rows[0].partner_id);
  await tellPartner(partnerId, {
    template: `partner_bank_${verdict}`,
    subject: verdict === 'verified' ? 'Your payout account is verified' : 'Your payout account could not be verified',
    body:
      verdict === 'verified'
        ? `The account ending ${String(rows[0].account_last4)} is verified. Payouts can use it from ${day(rows[0].usable_from)}.`
        : `The account ending ${String(rows[0].account_last4)} could not be verified: ${note.trim()}`,
    link: '/hub/profile?tab=bank',
  });
  return { partnerId };
}

/** Control Room audit for partner decisions (platform_audit_events). */
export async function writePartnerAudit(input: { actorUserId: string; action: string; summary: string; meta?: Record<string, unknown> }): Promise<void> {
  await sqlp()`
    INSERT INTO platform_audit_events (actor_user_id, target_tenant_id, action, summary, meta)
    VALUES (${input.actorUserId}::uuid, NULL, ${input.action}, ${input.summary.slice(0, 500)}, ${input.meta ? JSON.stringify(input.meta) : null}::jsonb)`;
}
