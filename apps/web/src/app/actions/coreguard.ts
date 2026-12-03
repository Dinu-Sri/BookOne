'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { platformAuditEvents, platformDb, sql } from '@bookone/db';
import { getTenantInfo } from '@/app/actions/workspace';
import { getCompanyHealth, getFinding, usableWaivers } from '@/lib/coreguard-health';
import { isPlatformAdmin } from '@/lib/platform-admin';

/**
 * Health check screen actions (guide §6.7). They ask the CoreGuard worker to check, and they triage findings.
 * Nothing here runs a check, resolves a finding or deletes one.
 */

type Result = { ok: true; message: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUSED: Result = { ok: false, error: 'Only a super admin can use the Health check.' };
const GONE: Result = { ok: false, error: 'This finding no longer exists. Go back to the Health check.' };

async function admin(): Promise<string | null> {
  try {
    if (!isPlatformAdmin(await getTenantInfo())) return null;
    return (await requireTenantContext()).id;
  } catch {
    return null;
  }
}

async function audit(actorUserId: string, action: string, summary: string, targetTenantId: string | null) {
  await platformDb().insert(platformAuditEvents).values({ actorUserId, action, summary, targetTenantId });
  revalidatePath('/control-room/health-check', 'layout');
}

/** Asks for a check of every company, or of one. A request that is still waiting is not repeated. */
export async function requestCheck(tenantId: string | null): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  if (tenantId !== null && !(await getCompanyHealth(tenantId))) return { ok: false, error: 'This company no longer exists.' };
  const scope = tenantId ? 'tenant' : 'all';
  const added = (await platformDb().execute(sql`
    INSERT INTO coreguard.run_requests (scope, tenant_id, requested_by)
    SELECT ${scope}, ${tenantId}::uuid, ${userId}::uuid
     WHERE NOT EXISTS (SELECT 1 FROM coreguard.run_requests WHERE scope = ${scope} AND tenant_id IS NOT DISTINCT FROM ${tenantId}::uuid AND picked_at IS NULL)
    RETURNING id`)) as unknown as unknown[];
  if (!added.length) return { ok: true, message: 'This check is already waiting to start' };
  await audit(userId, 'coreguard.check_requested', tenantId ? 'Asked for a books check of this company' : 'Asked for a books check of every company', tenantId);
  return { ok: true, message: 'Check requested' };
}

/** A triage note. It stops repeat emails and never changes the status. */
export async function acknowledgeFinding(findingId: string, note: string): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const text = note.trim();
  if (!text) return { ok: false, error: 'Write who is looking at it, or what you found.' };
  if (text.length > 1000) return { ok: false, error: 'Keep the note under 1,000 characters.' };
  if (!UUID.test(findingId)) return GONE;
  const found = (await platformDb().execute(sql`
    UPDATE coreguard.findings SET acknowledged_by = ${userId}::uuid, acknowledged_at = now(), acknowledge_note = ${text}
     WHERE id = ${findingId}::uuid AND status <> 'resolved' RETURNING check_id, tenant_id`)) as unknown as Array<{ check_id: string; tenant_id: string | null }>;
  if (!found[0]) return GONE;
  await audit(userId, 'coreguard.acknowledged', `Acknowledged ${found[0].check_id}`, found[0].tenant_id);
  return { ok: true, message: 'Note saved' };
}

/** Links an owner-approved waiver file of this build. The finding turns red again when it expires. */
export async function linkWaiver(findingId: string, waiverId: string): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const found = await getFinding(findingId);
  if (!found) return GONE;
  const waiver = usableWaivers(found.finding.checkId).find((w) => w.id === waiverId);
  if (!waiver) return { ok: false, error: 'That waiver does not cover this finding, or it has expired.' };
  const updated = (await platformDb().execute(sql`
    UPDATE coreguard.findings SET status = 'waived', waiver_id = ${waiver.id}, waiver_expires = ${waiver.expires}::date
     WHERE id = ${findingId}::uuid AND status = 'open' RETURNING id`)) as unknown as unknown[];
  if (!updated.length) return { ok: false, error: 'Only an open finding can be waived.' };
  await audit(userId, 'coreguard.waived', `Linked ${waiver.id} to ${found.finding.checkId} until ${waiver.expires}`, found.finding.tenantId);
  return { ok: true, message: `Waived until ${waiver.expires}` };
}
