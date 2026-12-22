'use server';

import { revalidatePath } from 'next/cache';
import { getSession, requireTenantContext } from '@bookone/auth';
import { assertPermission } from '@/lib/access';
import { hubUser } from '@/lib/partner-hub-session';
import { saveChangeNotice } from '@/lib/access-notices';
import { partnershipsFor } from '@/lib/partners';
import { decideRequest, findPartner, giveAccess, grantErrorText, openBooks, requestAccess, revokeGrant } from '@/lib/access-grants';

/**
 * Access grant writes (docs/PARTNER_PROGRAMME_DESIGN.md section 8; migration 106, guard G27). The company's owners and
 * admins give, approve, decline and revoke on Company → Access; a partner's owners, admins and agents ask and open the
 * books from Hub → Clients. Each checks who is signed in; the database keeps the rules.
 */
type Result = { ok: true; message?: string; redirect?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();
const fail = (error: unknown): Result => ({ ok: false, error: grantErrorText(error) });

/** A person of the company who manages its team (never a partner's person in it). */
async function companyRun(fn: (tenantId: string, userId: string) => Promise<string>): Promise<Result> {
  try {
    const user = await requireTenantContext();
    if (user.externalGrantId) return { ok: false, error: 'Only the company’s own people decide who can see its books.' };
    await assertPermission('team.people.write', 'write');
    const message = await fn(user.tenantId, user.id);
    revalidatePath('/company/access');
    return { ok: true, message };
  } catch (error) {
    return fail(error);
  }
}

export async function findPartnerAction(fd: FormData): Promise<{ ok: true; partner: { id: string; name: string } } | { ok: false; error: string }> {
  try {
    const user = await requireTenantContext();
    if (user.externalGrantId) return { ok: false, error: 'Only the company’s own people decide who can see its books.' };
    await assertPermission('team.people.write', 'write');
    const partner = await findPartner(field(fd, 'query'));
    if (!partner) return { ok: false, error: 'No active BookOne partner has that email or code. Ask the partner for the email it registered with, or its referral code.' };
    return { ok: true, partner };
  } catch (error) {
    return { ok: false, error: grantErrorText(error) };
  }
}

export async function giveAccessAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, userId) => {
    await giveAccess({
      tenantId,
      userId,
      partnerId: field(fd, 'partnerId'),
      roleId: field(fd, 'roleId'),
      days: Number(field(fd, 'days')),
      note: field(fd, 'note'),
      confirmName: field(fd, 'confirmName'),
    });
    return 'Access given. The partner can open your books now.';
  });
}

/** How the owners and admins hear of changes a partner makes: a daily summary, or as they happen (migration 108). */
export async function saveChangeNoticeAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, userId) => {
    const changes = field(fd, 'changes') === 'instant' ? 'instant' : 'daily';
    await saveChangeNotice(tenantId, userId, changes);
    return changes === 'instant' ? 'Saved. You are told within minutes of a change.' : 'Saved. You are told the next day.';
  });
}

export async function approveRequestAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, userId) => {
    await decideRequest({
      tenantId,
      userId,
      grantId: field(fd, 'grantId'),
      approve: true,
      roleId: field(fd, 'roleId') || undefined,
      days: Number(field(fd, 'days')) || undefined,
      confirmName: field(fd, 'confirmName'),
    });
    return 'Approved. The partner can open your books now.';
  });
}

export async function declineRequestAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, userId) => {
    await decideRequest({ tenantId, userId, grantId: field(fd, 'grantId'), approve: false, reason: field(fd, 'reason') });
    return 'Declined. The partner is told why.';
  });
}

export async function revokeGrantAction(fd: FormData): Promise<Result> {
  return companyRun(async (tenantId, userId) => {
    await revokeGrant({ tenantId, userId, grantId: field(fd, 'grantId'), reason: field(fd, 'reason') });
    return 'Revoked. The partner is out of your books now.';
  });
}

// ---------- Partner Hub ----------

/** The signed-in person is an owner, admin or agent of this partnership, with two-factor sign-in on. */
async function hubAgent(partnerId: string) {
  const user = await hubUser();
  if (!user) throw new Error('Sign in again.');
  if (!user.twoFactor) throw new Error('Turn on two-factor sign-in first (Partner Hub → Security).');
  const p = (await partnershipsFor(user.userId)).find((x) => x.partnerId === partnerId);
  if (!p || !['owner', 'admin', 'agent'].includes(p.hubRole)) throw new Error('Only the partnership’s owners, admins and agents work in clients’ books.');
  if (p.status !== 'active') throw new Error('Your partnership is not active.');
  return user;
}

export async function requestAccessAction(fd: FormData): Promise<Result> {
  try {
    const partnerId = field(fd, 'partnerId');
    const user = await hubAgent(partnerId);
    await requestAccess({
      partnerId,
      authUserId: user.userId,
      tenantId: field(fd, 'tenantId'),
      roleId: field(fd, 'roleId'),
      days: Number(field(fd, 'days')),
      note: field(fd, 'note'),
    });
    revalidatePath('/hub/clients');
    return { ok: true, message: 'Asked. The company’s owners and admins decide.' };
  } catch (error) {
    return fail(error);
  }
}

/** Opens a client's books in the person's external membership; the page then goes to the books. */
export async function openBooksAction(fd: FormData): Promise<Result> {
  try {
    const partnerId = field(fd, 'partnerId');
    await hubAgent(partnerId);
    // The person's BookOne user (made on first use, like any sign-in that opens the books).
    const session = await getSession();
    if (!session?.user?.id) return { ok: false, error: 'Sign in again.' };
    await openBooks({ partnerId, grantId: field(fd, 'grantId'), userId: session.user.id });
    return { ok: true, message: 'Opening the books…', redirect: '/' };
  } catch (error) {
    return fail(error);
  }
}
