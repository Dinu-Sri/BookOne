'use server';

import { revalidatePath } from 'next/cache';
import { getSession } from '@bookone/auth';
import {
  and,
  eq,
  isNull,
  platformDb,
  sql,
  tenantMemberships,
  tenants,
  users,
} from '@bookone/db';
import {
  canAccessFullErp,
  homePathForEntity,
  parseEntityKind,
  type EntityKind,
} from '@/lib/entity-kind';

export type WorkspaceOption = {
  tenantId: string;
  name: string;
  slug: string;
  entityKind: EntityKind;
  capabilityTier: string | null;
  status: string;
  role: string;
  isCurrent: boolean;
  /** Where to land after switching */
  homePath: string;
};

/**
 * The signed-in user, even when their current company is suspended: the suspended page lets them switch to another
 * company they belong to (the access gate, PARTNER_PROGRAMME_DESIGN.md 6.10). Membership is still checked below.
 */
async function signedInUser(): Promise<{ id: string; tenantId: string }> {
  const session = await getSession();
  if (!session?.user?.id) throw new Error('Not signed in.');
  return { id: session.user.id, tenantId: session.user.tenantId };
}

/**
 * Workspaces the signed-in user can open (membership), including archived sole after incorporate.
 */
export async function listMyWorkspaces(): Promise<WorkspaceOption[]> {
  const user = await signedInUser();

  const rows = await platformDb()
    .select({
      tenantId: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      entityKind: tenants.entityKind,
      capabilityTier: tenants.capabilityTier,
      status: tenants.status,
      role: tenantMemberships.role,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
    .where(
      and(
        eq(tenantMemberships.userId, user.id),
        isNull(tenantMemberships.voidedAt),
        eq(tenantMemberships.status, 'active'),
        // A partner's person sees a client company only while its access grant is live (migration 106).
        sql`(${tenantMemberships.kind} = 'member' OR public.access_grant_live(${tenantMemberships.grantId}, ${tenantMemberships.userId}))`,
      ),
    )
    .orderBy(tenants.name);

  return rows.map((r) => {
    const entityKind = parseEntityKind(r.entityKind);
    return {
      tenantId: r.tenantId,
      name: r.name,
      slug: r.slug,
      entityKind,
      capabilityTier: r.capabilityTier,
      status: r.status ?? 'active',
      role: r.role,
      isCurrent: r.tenantId === user.tenantId,
      homePath: homePathForEntity(entityKind, r.capabilityTier),
    };
  });
}

/**
 * Switch active workspace (users.tenantId). Membership required.
 */
export async function switchWorkspace(tenantId: string): Promise<
  { ok: true; homePath: string } | { ok: false; error: string }
> {
  try {
    const user = await signedInUser();
    if (!tenantId) return { ok: false, error: 'Missing workspace.' };

    const [membership] = await platformDb()
      .select({
        id: tenantMemberships.id,
        kind: tenantMemberships.kind,
        entityKind: tenants.entityKind,
        capabilityTier: tenants.capabilityTier,
        status: tenants.status,
      })
      .from(tenantMemberships)
      .innerJoin(tenants, eq(tenants.id, tenantMemberships.tenantId))
      .where(
        and(
          eq(tenantMemberships.userId, user.id),
          eq(tenantMemberships.tenantId, tenantId),
          isNull(tenantMemberships.voidedAt),
          eq(tenantMemberships.status, 'active'),
          // A partner's person sees a client company only while its access grant is live (migration 106).
          sql`(${tenantMemberships.kind} = 'member' OR public.access_grant_live(${tenantMemberships.grantId}, ${tenantMemberships.userId}))`,
        ),
      )
      .limit(1);

    if (!membership) {
      return { ok: false, error: 'You do not have access to that workspace.' };
    }

    // A partner's person visits a client company: their own company stays their home, to go back to when the access ends.
    await platformDb()
      .update(users)
      .set({ ...(membership.kind === 'external' ? {} : { tenantId }), activeTenantId: tenantId, updatedAt: new Date() })
      .where(eq(users.id, user.id));

    const entityKind = parseEntityKind(membership.entityKind);
    const homePath = homePathForEntity(entityKind, membership.capabilityTier);

    revalidatePath('/');
    revalidatePath('/cashbook');
    revalidatePath('/control-room');

    return { ok: true, homePath };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Switch failed' };
  }
}

export async function workspaceKindLabel(
  entityKind: string,
  capabilityTier?: string | null,
): Promise<string> {
  const k = parseEntityKind(entityKind);
  if (k === 'personal') return 'Personal';
  if (k === 'sole_prop') {
    return canAccessFullErp(k, capabilityTier) ? 'Sole prop · Full' : 'Sole prop · Lite';
  }
  if (k === 'pending') return 'Pending setup';
  return 'Company';
}
