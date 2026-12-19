'use server';

import { revalidatePath } from 'next/cache';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import {
  decidePartner,
  decideRole,
  partnerErrorText,
  publishTerms,
  reviewDocument,
  reviewPayoutAccount,
  savePartnerSettings,
  writePartnerAudit,
  type PartnerDecision,
  type RoleDecision,
} from '@/lib/partners';

/**
 * Control Room → Partners (docs/PARTNER_PROGRAMME_DESIGN.md 7.1 step 6, 16.3). BookOne operators only; every decision is
 * in Control Room's audit and the partner's own history, and the database checks the rules.
 */
type Result = { ok: true } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

async function requireOperator() {
  const user = await requireTenantContext();
  if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') throw new Error('Partners are managed by BookOne operators.');
  const authId = await authUserIdForEmail(user.email);
  return { user, operatorId: authId ?? `user:${user.id}` };
}

async function run(fn: (op: Awaited<ReturnType<typeof requireOperator>>) => Promise<void>, partnerId?: string): Promise<Result> {
  try {
    const op = await requireOperator();
    await fn(op);
    revalidatePath('/control-room/partners');
    if (partnerId) revalidatePath(`/control-room/partners/${partnerId}`);
    revalidatePath('/hub', 'layout');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: partnerErrorText(error) };
  }
}

const PARTNER_DECISIONS: PartnerDecision[] = ['approve', 'needs_info', 'refuse', 'suspend', 'reactivate', 'terminate'];
const ROLE_DECISIONS: RoleDecision[] = ['approve', 'refuse', 'suspend', 'reactivate', 'terminate'];

export async function decidePartnerAction(fd: FormData): Promise<Result> {
  const partnerId = field(fd, 'partnerId');
  return run(async ({ user, operatorId }) => {
    const decision = field(fd, 'decision') as PartnerDecision;
    if (!PARTNER_DECISIONS.includes(decision)) throw new Error('Choose a decision.');
    const out = await decidePartner(partnerId, operatorId, decision, field(fd, 'reason'));
    await writePartnerAudit({ actorUserId: user.id, action: `partners.partner.${decision}`, summary: `${out.name}: ${out.status}`, meta: { partnerId, reason: field(fd, 'reason') } });
  }, partnerId);
}

export async function decideRoleAction(fd: FormData): Promise<Result> {
  const partnerId = field(fd, 'partnerId');
  return run(async ({ user, operatorId }) => {
    const decision = field(fd, 'decision') as RoleDecision;
    if (!ROLE_DECISIONS.includes(decision)) throw new Error('Choose a decision.');
    const out = await decideRole(field(fd, 'roleId'), operatorId, decision, field(fd, 'reason'));
    await writePartnerAudit({ actorUserId: user.id, action: `partners.role.${decision}`, summary: `${out.role}: ${out.status}`, meta: { partnerId: out.partnerId, roleId: field(fd, 'roleId'), reason: field(fd, 'reason') } });
  }, partnerId);
}

export async function reviewDocumentAction(fd: FormData): Promise<Result> {
  const partnerId = field(fd, 'partnerId');
  return run(async ({ user, operatorId }) => {
    const verdict = field(fd, 'verdict') === 'verified' ? 'verified' : 'rejected';
    await reviewDocument(field(fd, 'documentId'), operatorId, verdict, field(fd, 'note'));
    await writePartnerAudit({ actorUserId: user.id, action: `partners.document.${verdict}`, summary: `Document ${verdict}`, meta: { partnerId, documentId: field(fd, 'documentId'), note: field(fd, 'note') } });
  }, partnerId);
}

export async function reviewPayoutAccountAction(fd: FormData): Promise<Result> {
  const partnerId = field(fd, 'partnerId');
  return run(async ({ user, operatorId }) => {
    const verdict = field(fd, 'verdict') === 'verified' ? 'verified' : 'rejected';
    await reviewPayoutAccount(field(fd, 'accountId'), operatorId, verdict, field(fd, 'note'));
    await writePartnerAudit({ actorUserId: user.id, action: `partners.payout_account.${verdict}`, summary: `Payout account ${verdict}`, meta: { partnerId, accountId: field(fd, 'accountId'), note: field(fd, 'note') } });
  }, partnerId);
}

export async function publishTermsAction(fd: FormData): Promise<Result> {
  return run(async ({ user, operatorId }) => {
    const role = field(fd, 'role');
    if (!['partner', 'referrer'].includes(role)) throw new Error('Choose which terms.');
    const title = field(fd, 'title');
    const body = String(fd.get('body') ?? '').trim();
    const effectiveFrom = field(fd, 'effectiveFrom');
    if (title.length < 3) throw new Error('Enter a title.');
    if (body.length < 40) throw new Error('Enter the full text of the terms.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) throw new Error('Choose when the terms start.');
    let rates: Record<string, number> = {};
    let settings: Record<string, number> = {};
    if (role === 'referrer') {
      const commission = Number(field(fd, 'commissionPercent'));
      const hold = Number(field(fd, 'holdDays'));
      const minimum = Number(field(fd, 'minimumPayout'));
      if (!(commission > 0 && commission <= 50)) throw new Error('Commission is a percent from 0.01 to 50.');
      if (!Number.isInteger(hold) || hold < 0 || hold > 180) throw new Error('The hold is 0 to 180 days.');
      if (!(minimum >= 0)) throw new Error('Enter the minimum payout.');
      rates = { commission_bp: Math.round(commission * 100), welcome_discount_bp: 2000, welcome_discount_months: 3, partner_share_cap_bp: 3500 };
      settings = { attribution_window_days: 90, lead_valid_days: 90, hold_days: hold, minimum_payout: minimum, payout_day: 10, win_back_months: 12, dispute_days: 30 };
    }
    const t = await publishTerms({ role, title, body, rates, settings, effectiveFrom, operatorId });
    await writePartnerAudit({ actorUserId: user.id, action: 'partners.terms.publish', summary: `${t.title} version ${t.version} from ${t.effectiveFrom}`, meta: { role, version: t.version, rates, settings } });
  });
}

export async function savePartnerSettingsAction(fd: FormData): Promise<Result> {
  return run(async ({ user, operatorId }) => {
    const wait = Number(field(fd, 'payoutAccountWaitDays'));
    if (!Number.isInteger(wait) || wait < 0 || wait > 60) throw new Error('The wait is 0 to 60 days.');
    const settings = { applicationsOpen: field(fd, 'applicationsOpen') !== 'no', payoutAccountWaitDays: wait };
    await savePartnerSettings(settings, operatorId);
    await writePartnerAudit({ actorUserId: user.id, action: 'partners.settings', summary: `Applications ${settings.applicationsOpen ? 'open' : 'closed'}; payout account wait ${wait} days`, meta: settings });
  });
}
