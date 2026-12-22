import 'server-only';
import { platformSql } from '@bookone/db';
import { openBooks } from '@/lib/access-grants';
import { tellCompanySide } from '@/lib/support-links';

/**
 * Emergency access (docs/PARTNER_PROGRAMME_DESIGN.md 8.6; migration 107, guard G27 part 2): BookOne opens a customer's
 * books without the customer's approval only when nobody there can sign in to approve and the request was checked by
 * phone. Two different operators; the Viewer job; at most 24 hours; the customer's owners and admins are told at once and
 * at every sign-in until each has said they saw it.
 */
const sqlp = () => platformSql();
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export type EmergencyRow = {
  id: string;
  tenantName: string;
  reason: string;
  caller: string;
  verifiedHow: string;
  hours: number;
  status: string;
  requestedBy: string;
  requestedByName: string;
  decidedByName: string | null;
  createdAt: string;
  grantId: string | null;
  live: boolean;
  endsAt: string | null;
};

export async function listEmergency(): Promise<EmergencyRow[]> {
  const rows = await sqlp()`
    SELECT e.*, t.name AS tenant_name, coalesce(a.name, a.email, e.requested_by) AS asked_name, coalesce(b.name, b.email) AS decided_name,
           g.ends_at, coalesce(g.status = 'active' AND now() < g.ends_at, false) AS live
      FROM emergency_access_requests e JOIN tenants t ON t.id = e.tenant_id
      LEFT JOIN auth_users a ON a.id::text = e.requested_by LEFT JOIN auth_users b ON b.id::text = e.decided_by
      LEFT JOIN access_grants g ON g.id = e.grant_id
     ORDER BY (e.status = 'requested') DESC, e.created_at DESC LIMIT 200`;
  return rows.map((r) => ({
    id: String(r.id),
    tenantName: String(r.tenant_name),
    reason: String(r.reason),
    caller: `${String(r.caller_name)}, ${String(r.caller_phone)}`,
    verifiedHow: String(r.verified_how),
    hours: Number(r.hours),
    status: String(r.status),
    requestedBy: String(r.requested_by),
    requestedByName: String(r.asked_name),
    decidedByName: r.decided_name ? String(r.decided_name) : null,
    createdAt: iso(r.created_at)!,
    grantId: r.grant_id ? String(r.grant_id) : null,
    live: Boolean(r.live),
    endsAt: iso(r.ends_at),
  }));
}

export async function emergencyCompanies(): Promise<{ value: string; label: string }[]> {
  const rows = await sqlp()`SELECT id, name, slug FROM tenants WHERE voided_at IS NULL ORDER BY name LIMIT 2000`;
  return rows.map((r) => ({ value: String(r.id), label: `${String(r.name)} (${String(r.slug)})` }));
}

export async function askEmergency(input: { tenantId: string; by: string; reason: string; callerName: string; callerPhone: string; verifiedHow: string; hours: number }): Promise<void> {
  if (!input.tenantId) throw new Error('Choose the company.');
  if (input.reason.trim().length < 10) throw new Error('Say why nobody at the company can approve it (at least 10 letters).');
  if (input.callerName.trim().length < 2 || input.callerPhone.trim().length < 7) throw new Error('Enter who called and the phone number.');
  if (input.verifiedHow.trim().length < 10) throw new Error('Say how you checked who called (at least 10 letters).');
  await sqlp()`
    INSERT INTO emergency_access_requests (tenant_id, reason, caller_name, caller_phone, verified_how, hours, requested_by)
    VALUES (${input.tenantId}, ${input.reason.trim()}, ${input.callerName.trim()}, ${input.callerPhone.trim()}, ${input.verifiedHow.trim()}, ${input.hours}, ${input.by})`;
}

export async function decideEmergency(id: string, by: string, decision: 'approve' | 'decline' | 'cancel', note: string): Promise<void> {
  if (decision !== 'approve') {
    const rows = await sqlp()`
      UPDATE emergency_access_requests SET status = ${decision === 'decline' ? 'declined' : 'cancelled'}, decided_by = ${by}, decision_note = ${note.trim() || null}
       WHERE id = ${id} AND status = 'requested' RETURNING id`;
    if (!rows[0]) throw new Error('That request has already been decided.');
    return;
  }
  await sqlp()`SELECT public.emergency_access_approve(${id}, ${by})`;
  const [r] = await sqlp()`SELECT tenant_id, hours, reason FROM emergency_access_requests WHERE id = ${id}`;
  await tellCompanySide(
    String(r!.tenant_id),
    'BookOne opened your books in an emergency',
    `Two BookOne operators approved read-only access to your books for at most ${String(r!.hours)} hours, after a phone call.\n\nWhy: ${String(r!.reason)}\n\nNothing can be changed with it. You can see everything that was opened, and end it, in Company → Access. If nobody at your company called BookOne, end it now and contact us.`,
    `emergency:${id}`,
  );
}

/** The operator who asked opens the books; or an operator with a live grant from a ticket (the company approved it). */
export async function openAsBookOne(grantId: string, userId: string): Promise<void> {
  const [b] = await sqlp()`SELECT public.bookone_partner_id()::text AS id`;
  await openBooks({ partnerId: String(b!.id), grantId, userId });
}

export async function endEmergency(id: string, by: string): Promise<void> {
  const rows = await sqlp()`
    UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = ${by}, end_reason = 'BookOne finished.'
     WHERE id = (SELECT grant_id FROM emergency_access_requests WHERE id = ${id}) AND status = 'active' RETURNING id`;
  if (!rows[0]) throw new Error('That access has already ended.');
}

export type EmergencyNotice = { id: string; at: string; endsAt: string; reason: string };

/** What this owner or admin has not yet said they saw. */
export async function emergencyNotices(tenantId: string, userId: string): Promise<EmergencyNotice[]> {
  const rows = await sqlp()`
    SELECT e.id, e.decided_at, e.reason, coalesce(g.ended_at, g.ends_at) AS ends_at
      FROM emergency_access_requests e JOIN access_grants g ON g.id = e.grant_id
     WHERE e.tenant_id = ${tenantId} AND e.status = 'approved' AND public.access_grant_can_decide(e.tenant_id, ${userId}, false)
       AND NOT EXISTS (SELECT 1 FROM emergency_access_acks k WHERE k.request_id = e.id AND k.user_id = ${userId})
     ORDER BY e.decided_at DESC LIMIT 5`;
  return rows.map((r) => ({ id: String(r.id), at: iso(r.decided_at)!, endsAt: iso(r.ends_at)!, reason: String(r.reason) }));
}

export async function acknowledgeEmergency(tenantId: string, userId: string, id: string): Promise<void> {
  await sqlp()`
    INSERT INTO emergency_access_acks (request_id, user_id) SELECT id, ${userId} FROM emergency_access_requests WHERE id = ${id} AND tenant_id = ${tenantId}
    ON CONFLICT DO NOTHING`;
}
