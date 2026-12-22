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
import { saveShareStart } from '@/lib/support-share';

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
    if (!['partner', 'referrer', 'support', 'reseller'].includes(role)) throw new Error('Choose which terms.');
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
    if (role === 'support') {
      const pct = (name: string, label: string, max = 100) => {
        const v = Number(field(fd, name) || NaN);
        if (!(v > 0 && v <= max)) throw new Error(`${label} is a percent above 0, up to ${max}.`);
        return Math.round(v * 100);
      };
      const share = pct('sharePercent', 'The support share', 50);
      const reduced = pct('reducedPercent', 'The lower share', 50);
      const cap = pct('capPercent', 'The most a partner earns', 50);
      if (reduced > share || share > cap) throw new Error('The lower share is at most the support share, and that is at most the most a partner earns.');
      const hold = Number(field(fd, 'holdDays') || NaN);
      const tickets = Number(field(fd, 'minTickets') || NaN);
      if (!Number.isInteger(hold) || hold < 0 || hold > 180) throw new Error('The hold is 0 to 180 days.');
      if (!Number.isInteger(tickets) || tickets < 1 || tickets > 100) throw new Error('A level is judged from 1 to 100 tickets.');
      rates = { support_share_bp: share, reduced_share_bp: reduced, partner_share_cap_bp: cap };
      settings = { hold_days: hold, first_response_min_bp: pct('answersPercent', 'First answers on time'), csat_min_bp: pct('ratingPercent', 'Good ratings'), quality_min_tickets: tickets };
    }
    if (role === 'reseller') {
      const whole = (name: string, label: string, max: number) => {
        const v = Number(field(fd, name) || NaN);
        if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(`${label}: a whole number up to ${max}.`);
        return v;
      };
      settings = { minimum_clients: whole('minimumClients', 'Clients to reach', 1000), minimum_within_months: whole('minimumMonths', 'Months to reach them', 60) };
    }
    const t = await publishTerms({ role, title, body, rates, settings, effectiveFrom, operatorId });
    await writePartnerAudit({ actorUserId: user.id, action: 'partners.terms.publish', summary: `${t.title} version ${t.version} from ${t.effectiveFrom}`, meta: { role, version: t.version, rates, settings } });
  });
}

/** The day the support share starts; it can be moved or cleared only before it starts (guard G26). */
export async function saveShareStartAction(fd: FormData): Promise<Result> {
  return run(async ({ user, operatorId }) => {
    const from = field(fd, 'from') || null;
    await saveShareStart(from, operatorId);
    await writePartnerAudit({ actorUserId: user.id, action: 'partners.support_share_start', summary: from ? `Support share starts on ${from}` : 'Support share start cleared', meta: { from } });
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
