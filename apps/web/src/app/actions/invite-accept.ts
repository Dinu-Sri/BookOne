'use server';

import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuthIdentity, INVITE_COOKIE, seedJobsForTenant } from '@bookone/auth';
import {
  and,
  auditLog,
  eq,
  isNull,
  platformDb,
  sql,
  tenantInvites,
  tenantMemberships,
  tenantRoles,
  tenants,
  users,
  withTenantContext,
} from '@bookone/db';
import { resellerErrorText, tellResellerChanges } from '@/lib/resellers';
import { homePathForEntity, parseEntityKind } from '@/lib/entity-kind';

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function peekInvite(token: string): Promise<{ ok: boolean; company?: string; email?: string; reseller?: string; error?: string }> {
  const hashed = hashToken(token);
  const [row] = await platformDb()
    .select({
      id: tenantInvites.id,
      tenantId: tenantInvites.tenantId,
      email: tenantInvites.email,
      status: tenantInvites.status,
      expiresAt: tenantInvites.expiresAt,
    })
    .from(tenantInvites)
    .where(and(eq(tenantInvites.tokenHash, hashed), isNull(tenantInvites.voidedAt)))
    .limit(1);
  if (!row) return { ok: false, error: 'This invite is not valid.' };
  if (row.status !== 'pending' || new Date(row.expiresAt) < new Date()) {
    return { ok: false, error: 'This invite is not valid.' };
  }
  const [tenant] = await platformDb().select({ name: tenants.name }).from(tenants).where(eq(tenants.id, row.tenantId)).limit(1);
  // The first owner of a company a reseller created: joining is accepting the reseller, so the page says who and what (114).
  const from = (await platformDb().execute(sql`
    SELECT coalesce(o.trading_name, o.legal_name) AS name FROM tenant_invites i JOIN reseller_links l ON l.id = i.partner_link_id AND l.created_company AND l.status = 'proposed'
      JOIN partner_orgs o ON o.id = l.partner_id WHERE i.id = ${row.id}`)) as unknown as { name: string }[];
  return { ok: true, company: tenant?.name, email: row.email, reseller: from[0]?.name };
}

export async function acceptInvite(): Promise<{ ok: boolean; error?: string; homePath?: string }> {
  const identity = await getAuthIdentity();
  if (!identity) return { ok: false, error: 'Sign in to accept this invite.' };
  const jar = await cookies();
  const token = jar.get(INVITE_COOKIE)?.value;
  if (!token) {
    // The sign-in page can open /invite/complete twice: the second finds the cookie gone and the invitation just used.
    const [joined] = await platformDb()
      .select({ id: tenantInvites.id })
      .from(tenantInvites)
      .where(and(sql`lower(${tenantInvites.email}) = ${identity.email}`, eq(tenantInvites.status, 'accepted'), sql`${tenantInvites.acceptedAt} > now() - interval '10 minutes'`))
      .limit(1);
    return joined ? { ok: true, homePath: '/' } : { ok: false, error: 'Open the link in your invitation email again.' };
  }
  const hashed = hashToken(token);
  const [invite] = await platformDb()
    .select()
    .from(tenantInvites)
    .where(and(eq(tenantInvites.tokenHash, hashed), isNull(tenantInvites.voidedAt)))
    .limit(1);
  if (invite?.status === 'accepted' && identity.email === String(invite.email).toLowerCase()) return { ok: true, homePath: '/' };
  if (!invite || invite.status !== 'pending' || new Date(invite.expiresAt) < new Date()) {
    return { ok: false, error: 'This invite is not valid.' };
  }
  if (identity.email !== String(invite.email).toLowerCase()) {
    return { ok: false, error: 'This invite is not valid.' };
  }

  const [job] = await platformDb()
    .select({ id: tenantRoles.id, slug: tenantRoles.slug })
    .from(tenantRoles)
    .where(eq(tenantRoles.id, invite.roleId))
    .limit(1);

  const [existing] = await platformDb()
    .select({ id: users.id, voidedAt: users.voidedAt })
    .from(users)
    .where(sql`lower(${users.email}) = ${identity.email} and ${users.voidedAt} is null`)
    .limit(1);

  let userId = existing?.id;
  try {
    await platformDb().transaction(async (tx) => {
      const [open] = await tx.select({ status: tenantInvites.status }).from(tenantInvites).where(eq(tenantInvites.id, invite.id)).for('update');
      if (open?.status !== 'pending') return;
      if (!userId) {
        const [created] = await tx
          .insert(users)
          .values({
            tenantId: invite.tenantId,
            activeTenantId: invite.tenantId,
            email: identity.email,
            name: identity.name || identity.email.split('@')[0] || 'User',
            passwordHash: 'better-auth-managed',
            role: 'member',
          })
          .returning({ id: users.id });
        userId = created?.id;
      } else {
        await tx
          .update(users)
          .set({ activeTenantId: invite.tenantId, updatedAt: new Date() })
          .where(eq(users.id, userId));
      }
      const [mem] = await tx
        .select({ id: tenantMemberships.id })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, invite.tenantId),
            eq(tenantMemberships.userId, userId!),
            isNull(tenantMemberships.voidedAt),
          ),
        )
        .limit(1);
      if (!mem) {
        await tx.insert(tenantMemberships).values({
          tenantId: invite.tenantId,
          userId: userId!,
          role: job?.slug ?? 'viewer',
          primaryRoleId: job?.id ?? null,
          status: 'active',
        });
      }
      await tx
        .update(tenantInvites)
        .set({
          status: 'accepted',
          acceptedAt: new Date(),
          acceptedUserId: userId!,
          updatedAt: new Date(),
        })
        .where(eq(tenantInvites.id, invite.id));
      await tx.insert(auditLog).values({
        tenantId: invite.tenantId,
        userId: userId!,
        action: 'UPDATE',
        tableName: 'tenant_invites',
        recordId: invite.id,
        notes: 'Accepted invite.',
      });
      // The first owner of a company a reseller created accepts the reseller by joining; the trial starts now (migration 114).
      if (invite.partnerLinkId) {
        await tx.execute(sql`SELECT public.reseller_link_accept(id, ${userId!}::uuid) FROM reseller_links WHERE id = ${invite.partnerLinkId}::uuid AND created_company AND status = 'proposed'`);
      }
    });
  } catch (error) {
    if (invite.partnerLinkId) return { ok: false, error: resellerErrorText(error) };
    throw error;
  }
  if (invite.partnerLinkId) await tellResellerChanges();

  jar.set(INVITE_COOKIE, '', { path: '/', maxAge: 0 });
  await withTenantContext(invite.tenantId, () => seedJobsForTenant(invite.tenantId));
  const [tenant] = await platformDb()
    .select({ entityKind: tenants.entityKind, capabilityTier: tenants.capabilityTier })
    .from(tenants)
    .where(eq(tenants.id, invite.tenantId))
    .limit(1);
  return {
    ok: true,
    homePath: homePathForEntity(parseEntityKind(tenant?.entityKind), tenant?.capabilityTier),
  };
}

/**
 * Continue on the invitation page: remembers the invitation through sign-in or sign-up. A page may not set a cookie while it
 * is drawn (Next.js refuses it), so this is an action, and /invite/complete is a route.
 */
export async function continueInvite(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  const peek = await peekInvite(token);
  if (!peek.ok) redirect(`/invite/${encodeURIComponent(token)}`);
  const jar = await cookies();
  jar.set(INVITE_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 7 * 24 * 60 * 60 });
  const identity = await getAuthIdentity();
  if (identity && identity.email === peek.email?.toLowerCase()) redirect('/invite/complete');
  redirect(`/login?invite=1&from=${encodeURIComponent('/invite/complete')}`);
}
