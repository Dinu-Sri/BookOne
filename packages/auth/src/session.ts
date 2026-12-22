import 'server-only';

import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { chartOfAccountsForEntity, classifiedSeedValues } from '@bookone/accounting';
import {
  accounts,
  and,
  db,
  eq,
  inventorySettings,
  isNull,
  NEW_COMPANY_INVENTORY_SETTINGS,
  platformDb,
  sql,
  startTrialSubscription,
  tenantAccessState,
  tenantMemberships,
  tenantRoles,
  tenants,
  users,
  withTenantContext,
} from '@bookone/db';
import { auth } from './auth';
import { isPlatformAdminEmail } from './platform-admin-email';
import { secondFactorState, twoFactorPolicy, type SecondFactorState } from './two-factor';
import { ensureOwnerMembership, seedJobsForTenant } from './permissions/seed-jobs';

export const INVITE_COOKIE = 'bookone_invite_token';
/** A referral code or link kept for sign-up ('code:KASUN' or 'link:KASUN'; migration 103, design 9.3). */
export const REFERRAL_COOKIE = 'bookone_ref';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  tenantId: string;
  homeTenantId: string;
  role: string;
  platformRole: 'super_admin' | 'user';
  jobSlug: string | null;
  jobId: string | null;
  /** Set when this person is in the company through a partner's access grant (migration 106, design 8.2). */
  externalGrantId?: string | null;
  /** The company this person was last in, when that access has ended: the session went back to its own company. */
  accessEndedTenantId?: string | null;
}

export interface Session {
  user: SessionUser;
}

export type AuthIdentity = { email: string; name: string };

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

async function uniqueTenantSlug(base: string): Promise<string> {
  const safeBase = slugify(base) || 'company';
  for (let i = 0; i < 20; i += 1) {
    const candidate = i === 0 ? safeBase : `${safeBase}-${i + 1}`;
    const [existing] = await platformDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, candidate)).limit(1);
    if (!existing) return candidate;
  }
  return `${safeBase}-${Date.now()}`;
}

/** The Better Auth session as it is, before the second factor: only the sign-in flow uses this directly. */
export type SignInIdentity = AuthIdentity & { authUserId: string; sessionId: string };

const readSignInIdentity = cache(async function readSignInIdentity(): Promise<SignInIdentity | null> {
  const authSession = await auth.api.getSession({ headers: await headers() });
  if (!authSession?.user?.email || !authSession.session?.id) return null;
  return {
    email: authSession.user.email.toLowerCase().trim(),
    name: authSession.user.name ?? '',
    authUserId: String(authSession.user.id),
    sessionId: String(authSession.session.id),
  };
});

export async function getSignInIdentity(): Promise<SignInIdentity | null> {
  return readSignInIdentity();
}

/** The signed-in person, once the session gave its second factor when they have one (docs/PARTNER_PROGRAMME_DESIGN.md 19.1). */
export async function getAuthIdentity(): Promise<AuthIdentity | null> {
  const identity = await readSignInIdentity();
  if (!identity) return null;
  if ((await secondFactorState(identity.authUserId, identity.sessionId, false)) === 'needs_code') return null;
  return { email: identity.email, name: identity.name };
}

async function readReferralCookie(): Promise<string | null> {
  try {
    const value = (await cookies()).get(REFERRAL_COOKIE)?.value ?? '';
    return /^(code|link):[A-Za-z0-9-]{4,24}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

async function hasInviteCookie(): Promise<boolean> {
  try {
    const jar = await cookies();
    return Boolean(jar.get(INVITE_COOKIE)?.value);
  } catch {
    return false;
  }
}

async function toSessionUser(row: {
  id: string;
  email: string;
  name: string;
  tenantId: string;
  activeTenantId?: string | null;
  role: string;
}): Promise<SessionUser> {
  const homeTenantId = row.tenantId;
  const tenantId = row.activeTenantId || row.tenantId;
  const platformRole: 'super_admin' | 'user' =
    row.role === 'super_admin' || isPlatformAdminEmail(row.email) ? 'super_admin' : 'user';

  let jobSlug: string | null = null;
  let jobId: string | null = null;
  let externalGrantId: string | null = null;
  try {
    const [membership] = await db()
      .select({
        id: tenantMemberships.id,
        role: tenantMemberships.role,
        status: tenantMemberships.status,
        primaryRoleId: tenantMemberships.primaryRoleId,
        kind: tenantMemberships.kind,
        grantId: tenantMemberships.grantId,
      })
      .from(tenantMemberships)
      .where(andMem(tenantId, row.id))
      .limit(1);

    // Access to the company it was last in has ended (a partner's grant, or it was removed): back to its own company.
    // An operator too, when it was there through a grant (BookOne support, emergency access; design 8.6).
    if (!membership && tenantId !== homeTenantId && (platformRole !== 'super_admin' || (await wasExternal(tenantId, row.id)))) {
      await platformDb()
        .update(users)
        .set({ activeTenantId: homeTenantId })
        .where(eq(users.id, row.id))
        .catch(() => undefined);
      const home = await withTenantContext(homeTenantId, () => toSessionUser({ ...row, activeTenantId: homeTenantId }));
      return { ...home, accessEndedTenantId: tenantId };
    }
    jobSlug = membership?.role ?? null;
    jobId = membership?.primaryRoleId ?? null;
    externalGrantId = membership?.kind === 'external' ? (membership.grantId ?? null) : null;
    if (membership?.primaryRoleId) {
      try {
        const [role] = await db()
          .select({ slug: tenantRoles.slug, id: tenantRoles.id })
          .from(tenantRoles)
          .where(eq(tenantRoles.id, membership.primaryRoleId))
          .limit(1);
        if (role) {
          jobSlug = role.slug;
          jobId = role.id;
        }
      } catch {
        /* tenant_roles may not exist until migration 031 applies */
      }
    }
  } catch {
    try {
      const [membership] = await db()
        .select({
          id: tenantMemberships.id,
          role: tenantMemberships.role,
          status: tenantMemberships.status,
        })
        .from(tenantMemberships)
        .where(andMem(tenantId, row.id))
        .limit(1);
      jobSlug = membership?.role ?? null;
    } catch {
      jobSlug = row.role || null;
    }
  }

  const sessionRole = jobSlug || (platformRole === 'super_admin' ? 'owner' : row.role);

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    tenantId,
    homeTenantId,
    role: sessionRole,
    platformRole,
    jobSlug,
    jobId,
    externalGrantId,
  };
}

/** Was this person in the company through an access grant (never as its member)? */
async function wasExternal(tenantId: string, userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: tenantMemberships.id })
    .from(tenantMemberships)
    .where(sql`${tenantMemberships.tenantId} = ${tenantId}::uuid and ${tenantMemberships.userId} = ${userId}::uuid and ${tenantMemberships.kind} = 'external'`)
    .limit(1);
  return Boolean(row);
}

/** The person's live membership: its own, or a partner's access grant that is live now (database time; design 8.2). */
function andMem(tenantId: string, userId: string) {
  return sql`${tenantMemberships.tenantId} = ${tenantId}::uuid
    and ${tenantMemberships.userId} = ${userId}::uuid
    and ${tenantMemberships.voidedAt} is null
    and ${tenantMemberships.status} = 'active'
    and (${tenantMemberships.kind} = 'member' or public.access_grant_live(${tenantMemberships.grantId}, ${tenantMemberships.userId}))`;
}

async function ensureBookOneUser(email: string, name: string): Promise<SessionUser | null> {
  const normalizedEmail = email.toLowerCase().trim();
  const displayName = name.trim() || normalizedEmail.split('@')[0] || 'BookOne user';

  const existing = await findBookOneUser(normalizedEmail);

  if (existing) {
    if (existing.voidedAt) return null;
    const homeTenantId = existing.tenantId;
    const activeTenantId = existing.activeTenantId || existing.tenantId;
    await withTenantContext(homeTenantId, async () => {
      existing.role = await persistPlatformAdminRole(existing);
      try {
        await ensureOwnerMembership(homeTenantId, existing.id);
      } catch {
        /* jobs table may not exist until migration 031 applies */
      }
    });
    return withTenantContext(activeTenantId, () => toSessionUser(existing));
  }

  if (await hasInviteCookie()) {
    return null;
  }

  const referral = await readReferralCookie();
  const tenantName = `${displayName}'s workspace`;
  const slug = await uniqueTenantSlug(tenantName);
  const coa = chartOfAccountsForEntity('personal');

  const created = await platformDb().transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({
        name: tenantName,
        slug,
        plan: 'starter',
        entityKind: 'pending',
        rbacEnforced: true,
        modules: {
          sales: false,
          purchase: false,
          inventory: false,
          pos: false,
          hr: false,
        },
      })
      .returning({ id: tenants.id });

    if (!tenant) throw new Error('Could not create tenant.');

    const [createdUser] = await tx
      .insert(users)
      .values({
        tenantId: tenant.id,
        activeTenantId: tenant.id,
        email: normalizedEmail,
        name: displayName,
        passwordHash: 'better-auth-managed',
        role: isPlatformAdminEmail(normalizedEmail) ? 'super_admin' : 'admin',
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        tenantId: users.tenantId,
        activeTenantId: users.activeTenantId,
        role: users.role,
      });

    if (!createdUser) throw new Error('Could not create user.');

    await tx.insert(tenantMemberships).values({
      tenantId: tenant.id,
      userId: createdUser.id,
      role: 'owner',
      status: 'active',
    });

    await tx.insert(accounts).values(
      coa.map((account) => ({
        tenantId: tenant.id,
        ...classifiedSeedValues(account),
      })),
    );

    // D1 (2026-12-21): a new company values stock by FIFO, an LKAS 2 method.
    await tx.insert(inventorySettings).values({ tenantId: tenant.id, ...NEW_COMPANY_INVENTORY_SETTINGS });

    // P0b: a new customer starts a free trial of the licence (design 6.3).
    await startTrialSubscription(tx, tenant.id, createdUser.id);

    // P1: the referral code typed at sign-up, or the last referral link (design 9.3). Never stops the sign-up: the
    // database answers why not, and a missing migration only skips it (a savepoint).
    if (referral) {
      await tx
        .transaction((sp) => sp.execute(sql`SELECT public.referral_attribute_code(${tenant.id}::uuid, ${referral}, ${createdUser.id}, NULL)`))
        .catch(() => undefined);
    }

    return createdUser;
  });

  return withTenantContext(created.tenantId, async () => {
    try {
      await seedJobsForTenant(created.tenantId);
      const [owner] = await db()
        .select({ id: tenantRoles.id })
        .from(tenantRoles)
        .where(and(eq(tenantRoles.tenantId, created.tenantId), eq(tenantRoles.slug, 'owner'), isNull(tenantRoles.voidedAt)))
        .limit(1);
      if (owner) {
        await db()
          .update(tenantMemberships)
          .set({ primaryRoleId: owner.id, role: 'owner' })
          .where(and(eq(tenantMemberships.userId, created.id), eq(tenantMemberships.tenantId, created.tenantId)));
      }
    } catch {
      /* jobs table may not exist until migration 031 applies */
    }
    return toSessionUser(created);
  });
}

async function persistPlatformAdminRole(row: { id: string; email: string; role: string }): Promise<string> {
  if (row.role === 'super_admin') return 'super_admin';
  if (!isPlatformAdminEmail(row.email)) return row.role;
  try {
    await db()
      .update(users)
      .set({ role: 'super_admin', updatedAt: sql`NOW()` })
      .where(eq(users.id, row.id));
  } catch {
    /* session still grants Control Room via isPlatformAdminEmail */
  }
  return 'super_admin';
}

function lookupRow(result: unknown): Record<string, unknown> | null {
  if (Array.isArray(result) && result.length > 0) return result[0] as Record<string, unknown>;
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = (result as { rows: unknown[] }).rows;
    if (Array.isArray(rows) && rows.length > 0) return rows[0] as Record<string, unknown>;
  }
  return null;
}

function textField(row: Record<string, unknown>, snake: string, camel: string): string {
  const value = row[snake] ?? row[camel];
  return value == null ? '' : String(value);
}

function optionalField(row: Record<string, unknown>, snake: string, camel: string): string | null {
  const value = row[snake] ?? row[camel];
  if (value == null || value === '') return null;
  return String(value);
}

/** A lookup that fails must fail the sign-in: "not found" would make a second workspace for an existing person. */
async function findBookOneUser(normalizedEmail: string): Promise<{
  id: string;
  email: string;
  name: string;
  tenantId: string;
  activeTenantId?: string | null;
  role: string;
  voidedAt: Date | null;
} | null> {
  const result = await db().execute(sql`
    SELECT id, email, name, tenant_id, active_tenant_id, role, voided_at
    FROM bookone_lookup_user_by_email(${normalizedEmail})
  `);
  const row = lookupRow(result);
  if (!row) return null;
  const tenantId = textField(row, 'tenant_id', 'tenantId');
  if (!tenantId) return null;
  const voidedRaw = row.voided_at ?? row.voidedAt ?? null;
  return {
    id: textField(row, 'id', 'id'),
    email: textField(row, 'email', 'email'),
    name: textField(row, 'name', 'name'),
    tenantId,
    activeTenantId: optionalField(row, 'active_tenant_id', 'activeTenantId') || tenantId,
    role: textField(row, 'role', 'role'),
    voidedAt: voidedRaw ? new Date(String(voidedRaw)) : null,
  };
}

export const getSession = cache(async function getSession(): Promise<Session | null> {
  try {
    const identity = await readSignInIdentity();
    if (!identity) return null;
    // A person with two-factor on gives a code once per session first; Control Room operators must have it on.
    if ((await secondFactorState(identity.authUserId, identity.sessionId, false)) === 'needs_code') return null;
    const user = await ensureBookOneUser(identity.email, identity.name);
    if (!user) return null;
    if ((await secondFactorState(identity.authUserId, identity.sessionId, user.platformRole === 'super_admin')) !== 'ok') return null;
    return { user };
  } catch {
    return null;
  }
});

export type SignInStep =
  | { step: 'signed_out' }
  | { step: SecondFactorState; email: string; required: boolean; authUserId: string; sessionId: string };

/** Where the sign-in stands: the login page asks this after a password or Google sign-in. */
export async function getSignInStep(): Promise<SignInStep> {
  const identity = await readSignInIdentity();
  if (!identity) return { step: 'signed_out' };
  const operator = await isOperatorEmail(identity.email);
  const required = operator && (await twoFactorPolicy()).operatorsRequired;
  const step = await secondFactorState(identity.authUserId, identity.sessionId, operator);
  return { step, email: identity.email, required, authUserId: identity.authUserId, sessionId: identity.sessionId };
}

/** Is this a Control Room operator (platform admin by role or PLATFORM_ADMIN_EMAIL)? */
async function isOperatorEmail(email: string): Promise<boolean> {
  if (isPlatformAdminEmail(email)) return true;
  const found = await findBookOneUser(email.toLowerCase().trim());
  return found?.role === 'super_admin';
}

/** Control Room operators must use two-factor sign-in while the Control Room setting says so (docs/PARTNER_PROGRAMME_DESIGN.md 19.1). */
export async function requiresTwoFactor(email: string): Promise<boolean> {
  return (await isOperatorEmail(email)) && (await twoFactorPolicy()).operatorsRequired;
}

export async function requireTenantContext(): Promise<SessionUser> {
  const session = await getSession();
  if (!session?.user?.tenantId) {
    throw new Error('No authenticated session with tenant context.');
  }
  const user = session.user;
  return withTenantContext(user.tenantId, async () => {
    const [membership] = await db()
      .select({ id: tenantMemberships.id, status: tenantMemberships.status })
      .from(tenantMemberships)
      .where(andMem(user.tenantId, user.id))
      .limit(1);
    if (!membership || membership.status !== 'active') {
      if (user.platformRole === 'super_admin') return user;
      throw new Error('No active membership in this workspace.');
    }
    const [tenant] = await db()
      .select({ status: tenants.status, voidedAt: tenants.voidedAt })
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);
    if (!tenant || tenant.voidedAt) throw new Error('Workspace is not available.');
    // BookOne operators keep Control Room when their own current company is suspended (the access gate); its books stay
    // closed to them too, because every connection to a suspended company is read-only and its screens redirect.
    // The access state is the database's one decision: the company's own status and its subscription (P0b).
    if (user.platformRole !== 'super_admin' && (await tenantAccessState(user.tenantId)) === 'suspended') {
      throw new Error('Workspace is suspended.');
    }
    return user;
  });
}

export async function withTenantAuth<T>(fn: () => Promise<T>): Promise<T> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, fn);
}

export { ensureOwnerMembership, seedJobsForTenant };
