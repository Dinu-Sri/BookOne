'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { acceptNewTerms, currentTerms, hubPartner } from '@/lib/partners';
import { longDate } from '@/lib/billing-words';
import { answerReseller, applyForReseller, inviteClient, keepReseller, leaveReseller, resellerErrorText, withdrawInvitation } from '@/lib/resellers';
import { companyViewer, partnerViewer } from '@/lib/support-viewer';

/**
 * Resellers (docs/PARTNER_PROGRAMME_DESIGN.md section 11.9; migration 109, guard G26 part 6). A company's owner or admin, or an
 * owner or admin of the partnership, decides; the database keeps the rules. The money is in actions/platform-billing.ts.
 */
type Result = { ok: true; message?: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

async function run(fn: () => Promise<string>): Promise<Result> {
  try {
    const message = await fn();
    for (const p of ['/company', '/control-room', '/hub']) revalidatePath(p, 'layout');
    return { ok: true, message };
  } catch (error) {
    return { ok: false, error: resellerErrorText(error) };
  }
}

function linkOf(fd: FormData): string {
  const id = field(fd, 'linkId');
  if (!UUID.test(id)) throw new Error('That reseller link was not found.');
  return id;
}

async function company(): Promise<{ tenantId: string; userId: string }> {
  const v = await companyViewer();
  if (!v.manager) throw new Error('Only an owner or admin of the company decides who bills it.');
  return v;
}

async function reseller(): Promise<{ partnerId: string; userId: string }> {
  const v = await partnerViewer();
  if (!['owner', 'admin'].includes(v.hubRole)) throw new Error('Only the partnership’s owners and admins decide which companies it bills.');
  return v;
}

export async function applyForResellerAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const { partnerId, userId } = await reseller();
    const terms = await currentTerms('reseller');
    if (!terms || field(fd, 'termsId') !== terms.id) throw new Error('Read and accept the reseller terms first.');
    const p = await hubPartner(partnerId, userId);
    if (p?.status !== 'active') throw new Error('Your partnership is not active.');
    if (!p.acceptances.some((a) => a.termsId === terms.id)) {
      const h = await headers();
      await acceptNewTerms(partnerId, userId, terms.id, { ip: (h.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || null, userAgent: h.get('user-agent') });
    }
    await applyForReseller(partnerId);
    return 'Sent. BookOne reviews it.';
  });
}

export async function inviteClientAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await inviteClient({ ...(await reseller()), email: field(fd, 'email'), note: field(fd, 'note') });
    return 'If that person owns or runs a BookOne company, it has your invitation now.';
  });
}

export async function withdrawInvitationAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const { partnerId, userId } = await reseller();
    await withdrawInvitation({ linkId: linkOf(fd), partnerId, by: userId });
    return 'Withdrawn.';
  });
}

export async function stopClientAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const { partnerId, userId } = await reseller();
    const day = await leaveReseller({ linkId: linkOf(fd), by: userId, reason: field(fd, 'reason'), partnerId });
    return `You bill it until ${longDate(day)}. The company is told.`;
  });
}

export async function answerResellerAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const status = await answerReseller({ ...(await company()), linkId: linkOf(fd), accept: field(fd, 'accept') === 'yes' });
    return status === 'active' ? 'Accepted. Your reseller bills you from now on.' : status === 'scheduled' ? 'Accepted. It starts when the period you paid for ends.' : 'Declined.';
  });
}

export async function moveToDirectAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const { tenantId, userId } = await company();
    const day = await leaveReseller({ linkId: linkOf(fd), by: userId, reason: field(fd, 'reason'), tenantId });
    const today = sriLankaToday();
    return day > today ? `BookOne bills you directly from ${longDate(day)}.` : 'BookOne bills you directly now.';
  });
}

export async function keepResellerAction(): Promise<Result> {
  return run(async () => {
    const { tenantId, userId } = await company();
    await keepReseller(tenantId, userId);
    return 'Your reseller stays.';
  });
}
