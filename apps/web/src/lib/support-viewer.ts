import 'server-only';
import { authUserIdForEmail, requireTenantContext } from '@bookone/auth';
import { hubContext } from '@/lib/partner-hub-session';
import { isCompanyManager } from '@/lib/support-links';
import { writeDeniedMessage } from '@/lib/access';
import type { OrderViewer } from '@/lib/service-orders';
import type { Viewer } from '@/lib/support-tickets';

/** Who is looking at a support ticket: each throws a plain sentence when the signed-in person is not that side. */

/** One of the company's own people. A partner's or BookOne's person in the books works from the Hub or Control Room. */
export async function companyViewer(): Promise<Extract<Viewer, { kind: 'company' }>> {
  const user = await requireTenantContext();
  if (user.externalGrantId) throw new Error('Tickets of this company are for its own people. Use Tickets in the Partner Hub.');
  return { kind: 'company', tenantId: user.tenantId, userId: user.id, name: user.name || user.email, manager: await isCompanyManager(user.tenantId, user.id) };
}

/** An owner, admin or agent of the partnership the Hub has open, with two-factor sign-in on. */
export async function partnerViewer(): Promise<Extract<Viewer, { kind: 'partner' }> & { hubRole: string }> {
  const ctx = await hubContext();
  if (!ctx) throw new Error('Sign in again.');
  if (!ctx.current) throw new Error('You are not in a partnership.');
  if (!ctx.user.twoFactor) throw new Error('Turn on two-factor sign-in first (Partner Hub → Security).');
  if (!['owner', 'admin', 'agent'].includes(ctx.current.hubRole)) throw new Error('Only the partnership’s owners, admins and agents work on tickets.');
  return { kind: 'partner', partnerId: ctx.current.partnerId, userId: ctx.user.userId, name: ctx.user.name || ctx.user.email, hubRole: ctx.current.hubRole };
}

/** A BookOne operator, by their sign-in; `bookOneUserId` is their user in the app (it opens the books). */
export async function operatorViewer(): Promise<Extract<Viewer, { kind: 'bookone' }> & { bookOneUserId: string }> {
  const user = await requireTenantContext();
  if (user.platformRole !== 'super_admin' && user.role !== 'super_admin') throw new Error('This is for BookOne operators.');
  const authId = await authUserIdForEmail(user.email);
  if (!authId) throw new Error('Your operator sign-in was not found.');
  return { kind: 'bookone', userId: authId, name: `${user.name || user.email} (BookOne)`, bookOneUserId: user.id };
}

export async function viewerFor(side: string): Promise<Viewer> {
  if (side === 'bookone') return operatorViewer();
  if (side === 'partner') return partnerViewer();
  return companyViewer();
}

/** Marketplace orders (design 12.3): the company that orders. Its owners, admins and people who enter purchases may buy. */
export async function customerViewer(): Promise<Extract<OrderViewer, { kind: 'customer' }>> {
  const user = await requireTenantContext();
  if (user.externalGrantId) throw new Error('Services are ordered by the company’s own people.');
  const manager = await isCompanyManager(user.tenantId, user.id);
  const buyer = manager || (await writeDeniedMessage('purchase.bills.write')) === null;
  return { kind: 'customer', tenantId: user.tenantId, userId: user.id, name: user.name || user.email, email: user.email, manager, buyer };
}

/** A provider's person: owners, admins and agents work on orders; owners, admins and finance handle money. Two-factor sign-in is on. */
export async function providerViewer(): Promise<Extract<OrderViewer, { kind: 'provider' }>> {
  const ctx = await hubContext();
  if (!ctx) throw new Error('Sign in again.');
  if (!ctx.current) throw new Error('You are not in a partnership.');
  if (!ctx.user.twoFactor) throw new Error('Turn on two-factor sign-in first (Partner Hub → Security).');
  if (!['owner', 'admin', 'agent', 'finance'].includes(ctx.current.hubRole)) throw new Error('Your role in this partnership does not see its orders.');
  return { kind: 'provider', partnerId: ctx.current.partnerId, userId: ctx.user.userId, name: ctx.user.name || ctx.user.email, hubRole: ctx.current.hubRole };
}

export async function orderViewerFor(side: string): Promise<OrderViewer> {
  if (side === 'bookone') {
    const { kind, userId, name } = await operatorViewer();
    return { kind, userId, name };
  }
  return side === 'provider' ? providerViewer() : customerViewer();
}
