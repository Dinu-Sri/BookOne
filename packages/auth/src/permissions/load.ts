import { cache } from 'react';
import {
  and,
  db,
  eq,
  isNull,
  sql,
  tenantAccessState,
  tenantMembershipRoles,
  tenantMemberships,
  tenantPermissionOverrides,
  tenantMembershipScopes,
  tenantRolePermissions,
  tenantRoles,
  tenants,
  withTenantContext,
} from '@bookone/db';
import { canonicalPermissionKey, type AccessLevel, type PermissionKey } from './catalog';
import { effectiveModules } from './ceiling';
import { grantsFromTemplateKey } from './grants';
import { allows, isReadOnlyJob, type ResolveInput } from './resolve';
import { scopeIgnoresJob } from './scope';

export type LoadedAccess = ResolveInput & {
  tenantId: string;
  membershipId: string | null;
  jobId: string | null;
  jobSlug: string | null;
  jobName: string | null;
  /** null = every location */
  locationIds: string[] | null;
  /** null = every brand */
  brandIds: string[] | null;
  allows: (key: string, need: 'read' | 'write') => boolean;
};

function grantsFromTemplate(templateKey: string | null): { key: string; level: AccessLevel }[] {
  return grantsFromTemplateKey(templateKey);
}

export async function loadAccessForUser(userId: string, tenantId: string, platformRole: 'super_admin' | 'user'): Promise<LoadedAccess | null> {
  try {
    return await withTenantContext(tenantId, () => loadAccessForUserInner(userId, tenantId, platformRole));
  } catch (error) {
    console.error('loadAccessForUser failed', error);
    return null;
  }
}

async function loadAccessForUserInner(userId: string, tenantId: string, platformRole: 'super_admin' | 'user'): Promise<LoadedAccess | null> {
  const [tenant] = await db()
    .select({
      id: tenants.id,
      entityKind: tenants.entityKind,
      capabilityTier: tenants.capabilityTier,
      plan: tenants.plan,
      modules: tenants.modules,
      rbacEnforced: tenants.rbacEnforced,
      status: tenants.status,
      voidedAt: tenants.voidedAt,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant || tenant.voidedAt) return null;
  // The database's one decision (company status and subscription, P0b); this runs inside the company's context.
  const gate = await tenantAccessState(tenantId);
  if (gate === 'suspended') return null;
  const accessState: 'full' | 'read_only' = gate === 'read_only' ? 'read_only' : 'full';

  const [membership] = await db()
    .select({
      id: tenantMemberships.id,
      role: tenantMemberships.role,
      status: tenantMemberships.status,
      primaryRoleId: tenantMemberships.primaryRoleId,
      voidedAt: tenantMemberships.voidedAt,
      kind: tenantMemberships.kind,
    })
    .from(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, userId),
        isNull(tenantMemberships.voidedAt),
        // A partner's person counts only while its access grant is live (migration 106, design 8.2).
        sql`(${tenantMemberships.kind} = 'member' OR public.access_grant_live(${tenantMemberships.grantId}, ${tenantMemberships.userId}))`,
      ),
    )
    .limit(1);

  if (!membership || membership.status !== 'active') return null;

  const roleIds = [membership.primaryRoleId].filter(Boolean) as string[];
  const [extra] = await db()
    .select({ roleId: tenantMembershipRoles.roleId })
    .from(tenantMembershipRoles)
    .where(
      and(
        eq(tenantMembershipRoles.tenantId, tenantId),
        eq(tenantMembershipRoles.membershipId, membership.id),
        isNull(tenantMembershipRoles.voidedAt),
      ),
    )
    .limit(1);
  if (extra?.roleId) roleIds.push(extra.roleId);

  const roles =
    roleIds.length === 0
      ? []
      : await db()
          .select({
            id: tenantRoles.id,
            slug: tenantRoles.slug,
            name: tenantRoles.name,
            templateKey: tenantRoles.templateKey,
            customizedAt: tenantRoles.customizedAt,
          })
          .from(tenantRoles)
          .where(and(eq(tenantRoles.tenantId, tenantId), isNull(tenantRoles.voidedAt)));

  const primary = roles.find((r) => r.id === membership.primaryRoleId) ?? null;
  const extraRole = extra ? roles.find((r) => r.id === extra.roleId) ?? null : null;
  const primaryKey = primary?.templateKey ?? primary?.slug ?? membership.role ?? null;
  const extraRoleForGrants = isReadOnlyJob({
    primaryTemplateKey: primaryKey,
    legacyRole: membership.role,
    jobSlug: primary?.slug,
  })
    ? null
    : extraRole;

  const grants: { key: string; level: AccessLevel }[] = [];
  for (const role of [primary, extraRoleForGrants]) {
    if (!role) continue;
    if (role.templateKey && !role.customizedAt) {
      grants.push(...grantsFromTemplate(role.templateKey));
      continue;
    }
    const rows = await db()
      .select({
        permissionKey: tenantRolePermissions.permissionKey,
        level: tenantRolePermissions.level,
      })
      .from(tenantRolePermissions)
      .where(
        and(
          eq(tenantRolePermissions.roleId, role.id),
          isNull(tenantRolePermissions.voidedAt),
        ),
      );
    for (const row of rows) {
      grants.push({
        key: canonicalPermissionKey(row.permissionKey),
        level: row.level === 'write' ? 'write' : 'read',
      });
    }
  }

  const overrideRows = await db()
    .select({
      permissionKey: tenantPermissionOverrides.permissionKey,
      effect: tenantPermissionOverrides.effect,
    })
    .from(tenantPermissionOverrides)
    .where(
      and(
        eq(tenantPermissionOverrides.tenantId, tenantId),
        eq(tenantPermissionOverrides.userId, userId),
        isNull(tenantPermissionOverrides.voidedAt),
      ),
    );

  const modules = effectiveModules(tenant.modules, tenant.plan);
  const input: ResolveInput = {
    platformRole,
    rbacEnforced: Boolean(tenant.rbacEnforced),
    primaryTemplateKey: primary?.templateKey ?? primary?.slug ?? membership.role ?? null,
    extraTemplateKey: extraRole?.templateKey ?? extraRole?.slug ?? null,
    grants,
    overrides: overrideRows.map((o) => ({
      key: canonicalPermissionKey(o.permissionKey),
      effect: o.effect === 'deny' ? 'deny' : 'allow',
    })),
    entityKind: tenant.entityKind,
    capabilityTier: tenant.capabilityTier,
    modules,
    legacyRole: membership.role,
    jobSlug: primary?.slug ?? membership.role ?? null,
    accessState,
    external: membership.kind === 'external',
  };

  let locationIds: string[] | null = null;
  let brandIds: string[] | null = null;
  if (!scopeIgnoresJob(primary?.templateKey ?? primary?.slug) && platformRole !== 'super_admin') {
    try {
      const scopeRows = await db()
        .select({
          scopeType: tenantMembershipScopes.scopeType,
          targetId: tenantMembershipScopes.targetId,
        })
        .from(tenantMembershipScopes)
        .where(
          and(eq(tenantMembershipScopes.membershipId, membership.id), isNull(tenantMembershipScopes.voidedAt)),
        );
      const loc = scopeRows.filter((r) => r.scopeType === 'location').map((r) => r.targetId);
      const br = scopeRows.filter((r) => r.scopeType === 'brand').map((r) => r.targetId);
      locationIds = loc.length ? loc : null;
      brandIds = br.length ? br : null;
    } catch {
      throw new Error('Could not load your shop assignments. Try again.');
    }
  }

  return {
    ...input,
    tenantId,
    membershipId: membership.id,
    jobId: primary?.id ?? null,
    jobSlug: primary?.slug ?? membership.role ?? null,
    jobName: primary?.name ?? null,
    locationIds,
    brandIds,
    allows: (key, need) => allows(input, key as PermissionKey, need),
  };
}

export const getRequestAccess = cache(async function getRequestAccess(
  userId: string,
  tenantId: string,
  platformRole: 'super_admin' | 'user',
): Promise<LoadedAccess | null> {
  return loadAccessForUser(userId, tenantId, platformRole);
});
