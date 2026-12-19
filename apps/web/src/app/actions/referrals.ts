'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import { getTenantInfo } from '@/app/actions/workspace';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { hubUser } from '@/lib/partner-hub-session';
import { partnerErrorText, writePartnerAudit } from '@/lib/partners';
import {
  approveAttribution,
  closeAttribution,
  createReferralCode,
  decideDispute,
  disputeReferral,
  enterReferralCode,
  normaliseCode,
  proposeManualAttribution,
  registerLead,
  renewLead,
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_DAYS,
  setReferralCodeActive,
  setReferralNameHidden,
  withdrawLead,
} from '@/lib/referrals';

/**
 * Referral writes (docs/PARTNER_PROGRAMME_DESIGN.md 9.3, 9.10, 9.11; migration 103): the code typed at sign-up, the
 * company's own referral on Settings → Subscription, the Partner Hub's codes and leads, and Control Room's attributions
 * and disputes. Each checks who is signed in; the database keeps the rules (guard G26 part 3).
 */
type Result = { ok: true; message?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();
const fail = (error: unknown): Result => ({ ok: false, error: partnerErrorText(error) });

// ---------- Sign-up ----------

/** Keeps the code typed at sign-up until the first workspace is made (a typed code beats a referral link). */
export async function rememberReferralCodeAction(code: string): Promise<Result> {
  const normal = normaliseCode(code);
  if (!normal) return { ok: false, error: 'Enter the referral code as the partner gave it, for example KASUN-2027, or leave it empty.' };
  const jar = await cookies();
  jar.set(REFERRAL_COOKIE, `code:${normal}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: REFERRAL_COOKIE_DAYS * 86_400,
  });
  return { ok: true };
}

// ---------- The company (owners and admins) ----------

async function companyRun(fn: (tenantId: string, userId: string) => Promise<string | void>): Promise<Result> {
  try {
    const tenant = await getTenantInfo();
    if (tenant.userRole !== 'owner' && tenant.userRole !== 'admin' && !isPlatformAdmin(tenant)) throw new Error('Only the owner or an admin can change this.');
    const user = await requireTenantContext();
    const actor = (await authUserIdForEmail(user.email)) ?? `user:${user.id}`;
    const message = await fn(tenant.id, actor);
    revalidatePath('/company/subscription');
    return { ok: true, message: message ?? undefined };
  } catch (error) {
    return fail(error);
  }
}

export async function enterReferralCodeAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, actor) => {
    const code = await enterReferralCode(tenantId, actor, field(fd, 'code'));
    return `Code ${code} added`;
  });
}

export async function setReferralNameHiddenAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId) => {
    const hide = field(fd, 'hide') === '1';
    await setReferralNameHidden(tenantId, hide);
    return hide ? 'Your name is hidden from the partner' : 'The partner can see your company name';
  });
}

export async function disputeReferralAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, actor) => {
    await disputeReferral(tenantId, actor, field(fd, 'statement'));
    return 'BookOne will look into it and tell you';
  });
}

// ---------- Partner Hub ----------

async function hubRun(fn: (userId: string) => Promise<void>): Promise<Result> {
  try {
    const user = await hubUser();
    if (!user) return { ok: false, error: 'Sign in again.' };
    if (!user.twoFactor) return { ok: false, error: 'Turn on two-factor sign-in first (Partner Hub → Security).' };
    await fn(user.userId);
    revalidatePath('/hub/referrals');
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function createReferralCodeAction(fd: FormData): Promise<Result> {
  return hubRun((userId) => createReferralCode(field(fd, 'partnerId'), userId, { code: field(fd, 'code'), campaign: field(fd, 'campaign') }));
}

export async function setReferralCodeActiveAction(fd: FormData): Promise<Result> {
  return hubRun((userId) => setReferralCodeActive(field(fd, 'partnerId'), userId, field(fd, 'codeId'), field(fd, 'active') === '1'));
}

export async function registerLeadAction(fd: FormData): Promise<Result> {
  return hubRun((userId) =>
    registerLead(field(fd, 'partnerId'), userId, {
      businessName: field(fd, 'businessName'),
      regNo: field(fd, 'regNo'),
      phone: field(fd, 'phone'),
      contactName: field(fd, 'contactName'),
      notes: field(fd, 'notes'),
    }),
  );
}

export async function renewLeadAction(fd: FormData): Promise<Result> {
  return hubRun((userId) => renewLead(field(fd, 'partnerId'), userId, field(fd, 'leadId'), field(fd, 'note')));
}

export async function withdrawLeadAction(fd: FormData): Promise<Result> {
  return hubRun((userId) => withdrawLead(field(fd, 'partnerId'), userId, field(fd, 'leadId')));
}

// ---------- Control Room (BookOne operators) ----------

async function operatorRun(fn: (op: { userId: string; operatorId: string }) => Promise<void>): Promise<Result> {
  try {
    const user = await requireTenantContext();
    if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') throw new Error('Referrals are managed by BookOne operators.');
    const operatorId = (await authUserIdForEmail(user.email)) ?? `user:${user.id}`;
    await fn({ userId: user.id, operatorId });
    revalidatePath('/control-room/partners', 'layout');
    revalidatePath('/hub', 'layout');
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function proposeAttributionAction(fd: FormData): Promise<Result> {
  return operatorRun(async ({ userId, operatorId }) => {
    const input = { tenantId: field(fd, 'tenantId'), partnerId: field(fd, 'partnerId'), reason: field(fd, 'reason'), evidence: field(fd, 'evidence') };
    await proposeManualAttribution(input, operatorId);
    await writePartnerAudit({ actorUserId: userId, action: 'partners.attribution.propose', summary: 'Manual attribution proposed', meta: input });
  });
}

export async function approveAttributionAction(fd: FormData): Promise<Result> {
  return operatorRun(async ({ userId, operatorId }) => {
    const id = field(fd, 'attributionId');
    await approveAttribution(id, operatorId);
    await writePartnerAudit({ actorUserId: userId, action: 'partners.attribution.approve', summary: 'Manual attribution approved', meta: { attributionId: id } });
  });
}

export async function closeAttributionAction(fd: FormData): Promise<Result> {
  return operatorRun(async ({ userId, operatorId }) => {
    const id = field(fd, 'attributionId');
    const out = await closeAttribution(id, operatorId, field(fd, 'reason'));
    await writePartnerAudit({ actorUserId: userId, action: `partners.attribution.${out.status}`, summary: `Attribution ${out.status}`, meta: { attributionId: id, reason: field(fd, 'reason') } });
  });
}

export async function decideDisputeAction(fd: FormData): Promise<Result> {
  return operatorRun(async ({ userId, operatorId }) => {
    const id = field(fd, 'disputeId');
    const verdict = field(fd, 'verdict') === 'upheld' ? 'upheld' : 'rejected';
    await decideDispute(id, operatorId, verdict, field(fd, 'decision'));
    await writePartnerAudit({ actorUserId: userId, action: `partners.dispute.${verdict}`, summary: `Referral dispute ${verdict}`, meta: { disputeId: id, decision: field(fd, 'decision') } });
  });
}
