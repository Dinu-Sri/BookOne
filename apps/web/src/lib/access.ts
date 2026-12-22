import { cache } from 'react';
import { headers } from 'next/headers';
import { tenantAccessState } from '@bookone/db';
import { redirect } from 'next/navigation';
import {
  SCREEN_DEFS,
  getRequestAccess,
  getSession,
  isReadOnlyJob,
  requireTenantContext,
  screenKeyFromHref,
  type AccessLevel,
  type LoadedAccess,
} from '@bookone/auth';

export const getMyAccess = cache(async function getMyAccess(): Promise<LoadedAccess | null> {
  const user = await requireTenantContext();
  return getRequestAccess(user.id, user.tenantId, user.platformRole);
});

export async function assertPermission(
  key: string,
  need: 'read' | 'write' = 'write',
  opts?: { surface?: 'action' | 'rsc' },
): Promise<void> {
  const access = await getMyAccess();
  if (need === 'write' && access?.accessState === 'read_only') {
    throw new Error(COMPANY_READ_ONLY_MESSAGE);
  }
  if (need === 'write' && access && isReadOnlyJob(access)) {
    throw new Error('You do not have permission to do that.');
  }
  if (access?.allows(key, need)) return;
  if (opts?.surface === 'rsc' && need === 'read') {
    redirect('/?denied=1');
  }
  throw new Error('You do not have permission to do that.');
}

export async function assertScreenAccess(href: string, need: 'read' | 'write' = 'read'): Promise<void> {
  const prefix = screenKeyFromHref(href);
  if (!prefix) return;
  await assertPermission(need === 'write' ? `${prefix}.write` : `${prefix}.read`, need, { surface: 'rsc' });
}

export function levelForPrefix(access: LoadedAccess | null, prefix: string): AccessLevel {
  if (!access) return 'none';
  if (access.allows(`${prefix}.write`, 'write')) return 'write';
  if (access.allows(`${prefix}.read`, 'read')) return 'read';
  return 'none';
}

/** Write only when the job matrix says write. Missing/read/none is not write. */
export function jobCanWrite(
  tenant: { accessByLabel?: Record<string, 'none' | 'read' | 'write'>; jobSlug?: string | null } | null | undefined,
  label: string,
): boolean {
  if (isReadOnlyJob({ jobSlug: tenant?.jobSlug })) return false;
  return tenant?.accessByLabel?.[label] === 'write';
}

function isPublicPath(pathname: string): boolean {
  if (pathname === '/login' || pathname === '/reset-password') return true;
  if (pathname === '/i' || pathname.startsWith('/i/')) return true;
  if (pathname === '/invite' || pathname.startsWith('/invite/')) return true;
  if (pathname === '/docs' || pathname.startsWith('/docs/')) return true;
  if (pathname === '/onboarding' || pathname.startsWith('/onboarding')) return true;
  if (pathname.startsWith('/api/')) return true;
  if (pathname === '/ops/logs' || pathname.startsWith('/ops/logs')) return true;
  return false;
}

/** First screen this job can actually open (POS cashiers skip Simple Entry). */
export function landingHrefForAccess(access: LoadedAccess | null): string {
  if (!access) return '/';
  if (access.allows('pos.terminal.read', 'read') && !access.allows('accounting.simple_entry.read', 'read')) {
    return '/pos';
  }
  if (access.allows('accounting.simple_entry.read', 'read')) return '/';
  if (access.allows('accounting.cashbook.read', 'read')) return '/cashbook';
  const hit = SCREEN_DEFS.find((s) => access.allows(`${s.keyPrefix}.read`, 'read'));
  return hit?.href ?? '/';
}

/**
 * Block typed URLs the job cannot read. Safe in `app/template.tsx` (not inside
 * page try/catch that would swallow NEXT_REDIRECT into /login).
 */
export async function assertScreenAccessFromHeaders(): Promise<void> {
  const h = await headers();
  const raw = h.get('x-bookone-pathname') || '';
  const pathname = raw.split('?')[0] || '';
  if (!pathname || isPublicPath(pathname)) return;

  const session = await getSession().catch(() => null);
  if (!session?.user) return;
  // The access gate: everyone in a suspended company sees only the page that says so (operators keep Control Room).
  if (pathname !== '/company-suspended' && !pathname.startsWith('/control-room') && session.user.tenantId) {
    const state = await tenantAccessState(session.user.tenantId).catch(() => 'full' as const);
    if (state === 'suspended') redirect('/company-suspended');
  }
  if (pathname === '/company-suspended') return;
  // An operator in a customer's books through a grant sees only what its job allows there (design 8.6).
  if (session.user.platformRole === 'super_admin' && (!session.user.externalGrantId || pathname.startsWith('/control-room'))) return;

  const access = await getRequestAccess(session.user.id, session.user.tenantId, session.user.platformRole);
  if (!access) return;

  if (pathname.startsWith('/control-room')) {
    redirect(`${landingHrefForAccess(access)}?denied=1`);
  }

  const prefix = screenKeyFromHref(pathname);
  if (!prefix) return;
  if (access.allows(`${prefix}.read`, 'read')) return;

  const dest = landingHrefForAccess(access);
  if (dest === pathname || (pathname === '/' && dest === '/')) return;
  const denied = pathname !== '/' && pathname !== dest;
  redirect(denied ? `${dest}?denied=1` : dest);
}

/** A write refused because the company is read-only (the access gate, PARTNER_PROGRAMME_DESIGN.md 6.10). */
export const COMPANY_READ_ONLY_MESSAGE =
  'This company is read-only for now, so nothing can be changed. You can still see, print and export everything.';

/** Thrown message for every permission refusal; callers match on it. */
export const PERMISSION_DENIED_MESSAGE = 'You do not have permission to do that.';

export function isPermissionError(err: unknown): boolean {
  return err instanceof Error && /permission|view-only|read-only for now|write access/i.test(err.message);
}

/**
 * Write gate for `<form action>` server actions: a refused job is sent back to
 * `dest?flash=denied_write` instead of surfacing as an HTTP 500 (QA-1126-09).
 */
export async function requireWriteOrRedirect(key: string, dest: string): Promise<void> {
  let denied = false;
  try {
    await assertPermission(key, 'write');
  } catch (err) {
    if (!isPermissionError(err)) throw err;
    denied = true;
  }
  if (denied) redirect(withFlash(dest, 'denied_write'));
}

export function withFlash(dest: string, flash: string): string {
  const hashAt = dest.indexOf('#');
  const path = hashAt >= 0 ? dest.slice(0, hashAt) : dest;
  const hash = hashAt >= 0 ? dest.slice(hashAt) : '';
  return `${path}${path.includes('?') ? '&' : '?'}flash=${flash}${hash}`;
}

/**
 * Non-throwing write check for server actions that return `{ ok:false, error }`.
 * `postingAnyOf` additionally requires one posting grant (actions that create a journal).
 */
export async function writeDeniedMessage(key: string, postingAnyOf?: string[]): Promise<string | null> {
  try {
    await assertPermission(key, 'write');
    if (postingAnyOf?.length) {
      const access = await getMyAccess();
      if (!postingAnyOf.some((k) => access?.allows(k, 'write'))) return PERMISSION_DENIED_MESSAGE;
    }
    return null;
  } catch (err) {
    if (isPermissionError(err)) return PERMISSION_DENIED_MESSAGE;
    throw err;
  }
}
