'use server';

import { randomInt } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { hashPassword } from 'better-auth/crypto';
import { requireTenantContext, sendAuthEmail } from '@bookone/auth';
import { INVITE_VALIDITY, inviteValidUntil, temporaryPasswordProblem, type InviteValidity } from '@bookone/coreguard';
import { and, eq, isNull } from 'drizzle-orm';
import {
  goldenEventResolutions,
  goldenEventReviews,
  goldenKeySignoffs,
  platformAuditEvents,
  platformDb,
  reviewExperts,
  reviewInvites,
  reviewSources,
} from '@bookone/db';
import { getTenantInfo } from '@/app/actions/workspace';
import { companyEventStatuses, expertCards, goldenCompany, reviewOverview } from '@/lib/golden-review';
import { isPlatformAdmin } from '@/lib/platform-admin';
import { publicOrigin } from '@/lib/public-origin';
import { endAllReviewSessions } from '@/lib/review-session';
import { MAX_SOURCE_BYTES, putSourcePdf } from '@/lib/review-storage';

/**
 * Control Room → Expert reviews (docs/EXPERT_CERTIFICATION_DESIGN.md §4). Super admin only.
 * The owner invites experts, keeps the standards library, settles disputes and signs off answer keys.
 * Nothing here writes or changes an expert's decision.
 */

type Result = { ok: true; message: string } | { ok: false; error: string };
export type InviteResult = { ok: true; message: string; link: string; emailSent: boolean } | { ok: false; error: string };

const REFUSED = { ok: false as const, error: 'Only a super admin can manage expert reviews.' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAGE = '/control-room/expert-reviews';

async function admin(): Promise<string | null> {
  try {
    if (!isPlatformAdmin(await getTenantInfo())) return null;
    return (await requireTenantContext()).id;
  } catch {
    return null;
  }
}

async function audit(actorUserId: string, action: string, summary: string) {
  await platformDb().insert(platformAuditEvents).values({ actorUserId, action, summary: summary.slice(0, 500), targetTenantId: null });
  revalidatePath(PAGE, 'layout');
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** A suggestion for the invite form: 16 characters without look-alikes (0/O, 1/l/I). */
export async function suggestTemporaryPassword(): Promise<string> {
  if (!(await admin())) return '';
  return Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

function inviteEmail(link: string, password: string, validLabel: string) {
  const text = [
    'You are invited to review the BookOne golden companies as an accounting expert.',
    '',
    `Open: ${link}`,
    `Temporary password: ${password}`,
    `It works once and is valid for: ${validLabel}.`,
    '',
    'After signing in you set your own password and add your qualifications. Then you can approve or not approve each event, citing the Sri Lankan standard that supports your decision.',
  ].join('\n');
  const html = `<p>You are invited to review the BookOne golden companies as an accounting expert.</p>
<p><a href="${link}">Open the review</a><br>Temporary password: <code>${password.replace(/[<>&]/g, '')}</code><br>It works once and is valid for: ${validLabel}.</p>
<p>After signing in you set your own password and add your qualifications. Then you can approve or not approve each event, citing the Sri Lankan standard that supports your decision.</p>`;
  return { text, html };
}

/** Invites a person (or re-invites one, which also works as a password reset). Earlier open invites stop working. */
export async function inviteExpert(input: { email: string; tempPassword: string; validity: string }): Promise<InviteResult> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return { ok: false, error: 'Enter a valid email address.' };
  const pwProblem = temporaryPasswordProblem(input.tempPassword);
  if (pwProblem) return { ok: false, error: pwProblem };
  if (!(input.validity in INVITE_VALIDITY)) return { ok: false, error: 'Choose how long the temporary password is valid.' };
  const validity = input.validity as InviteValidity;
  const db = platformDb();
  const [existing] = await db.select().from(reviewExperts).where(eq(reviewExperts.email, email)).limit(1);
  if (existing?.status === 'suspended') return { ok: false, error: 'This expert is suspended. Restore access first.' };
  const expertId =
    existing?.id ?? (await db.insert(reviewExperts).values({ email, invitedBy: userId }).returning({ id: reviewExperts.id }))[0]!.id;
  await db
    .update(reviewInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(reviewInvites.expertId, expertId), isNull(reviewInvites.usedAt), isNull(reviewInvites.revokedAt)));
  const link = `${await publicOrigin()}/review/login`;
  const validLabel = INVITE_VALIDITY[validity].label.toLowerCase();
  let emailSent = false;
  if (process.env.RESEND_API_KEY) {
    try {
      await sendAuthEmail({ to: email, subject: 'BookOne: expert review invitation', ...inviteEmail(link, input.tempPassword, validLabel) });
      emailSent = true;
    } catch (error) {
      console.error('Expert invite email failed:', error);
    }
  }
  await db.insert(reviewInvites).values({
    expertId,
    tempPasswordHash: await hashPassword(input.tempPassword),
    validUntil: inviteValidUntil(validity, new Date()),
    sentBy: userId,
    emailSent,
  });
  await audit(userId, 'review.expert_invited', `Invited ${email} to review the golden companies (${validLabel})`);
  return {
    ok: true,
    emailSent,
    link,
    message: emailSent ? `Invitation emailed to ${email}` : 'Email is not set up on this server. Copy the link and password and send them yourself.',
  };
}

export async function revokeInvite(expertId: string): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  if (!UUID.test(expertId)) return { ok: false, error: 'This expert no longer exists.' };
  await platformDb()
    .update(reviewInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(reviewInvites.expertId, expertId), isNull(reviewInvites.usedAt), isNull(reviewInvites.revokedAt)));
  await audit(userId, 'review.invite_revoked', 'Revoked an expert invitation');
  return { ok: true, message: 'Invitation revoked' };
}

/** Suspends or restores an expert. Their decisions stay; a suspended expert cannot sign in. */
export async function setExpertAccess(expertId: string, suspend: boolean): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  if (!UUID.test(expertId)) return { ok: false, error: 'This expert no longer exists.' };
  const [row] = await platformDb().select().from(reviewExperts).where(eq(reviewExperts.id, expertId)).limit(1);
  if (!row) return { ok: false, error: 'This expert no longer exists.' };
  const status = suspend ? 'suspended' : row.passwordHash && row.declarationAt ? 'active' : 'invited';
  await platformDb().update(reviewExperts).set({ status }).where(eq(reviewExperts.id, expertId));
  if (suspend) await endAllReviewSessions(expertId);
  await audit(userId, suspend ? 'review.expert_suspended' : 'review.expert_restored', `${suspend ? 'Suspended' : 'Restored'} ${row.email}`);
  return { ok: true, message: suspend ? 'Access suspended' : 'Access restored' };
}

/** Adds a standard to the library: an uploaded PDF, a link, or both. */
export async function addReviewSource(form: FormData): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const get = (k: string) => String(form.get(k) ?? '').trim();
  const title = get('title');
  const url = get('url');
  const effectiveDate = get('effectiveDate');
  const file = form.get('file');
  const hasFile = file instanceof File && file.size > 0;
  if (title.length < 3) return { ok: false, error: 'Give the standard a title, for example LKAS 2 Inventories.' };
  if (title.length > 200) return { ok: false, error: 'Keep the title under 200 characters.' };
  if (!hasFile && !url) return { ok: false, error: 'Upload the PDF or give a link to it.' };
  if (url && !/^https:\/\/\S+$/i.test(url)) return { ok: false, error: 'The link must start with https://' };
  if (effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return { ok: false, error: 'Give the effective date as a date.' };
  let fileKey: string | null = null;
  let fileName: string | null = null;
  if (hasFile) {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return { ok: false, error: 'Upload a PDF file.' };
    if (file.size > MAX_SOURCE_BYTES) return { ok: false, error: 'The PDF can be at most 25 MB.' };
    try {
      fileKey = await putSourcePdf(file.name, Buffer.from(await file.arrayBuffer()));
      fileName = file.name.slice(0, 200);
    } catch (error) {
      console.error('Review source upload failed:', error);
      return { ok: false, error: 'The PDF could not be stored. Give a link instead, or try again later.' };
    }
  }
  await platformDb()
    .insert(reviewSources)
    .values({
      title,
      issuer: get('issuer').slice(0, 160) || null,
      versionLabel: get('versionLabel').slice(0, 80) || null,
      effectiveDate: effectiveDate || null,
      fileKey,
      fileName,
      url: url || null,
      uploadedBy: userId,
    });
  await audit(userId, 'review.source_added', `Added "${title}" to the standards library`);
  return { ok: true, message: 'Standard added' };
}

/** Archived standards stay on old citations but cannot be cited again. */
export async function archiveReviewSource(sourceId: string, archive: boolean): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  if (!UUID.test(sourceId)) return { ok: false, error: 'This standard no longer exists.' };
  const [row] = await platformDb()
    .update(reviewSources)
    .set({ archivedAt: archive ? new Date() : null })
    .where(eq(reviewSources.id, sourceId))
    .returning({ title: reviewSources.title });
  if (!row) return { ok: false, error: 'This standard no longer exists.' };
  await audit(userId, archive ? 'review.source_archived' : 'review.source_restored', `${archive ? 'Archived' : 'Restored'} "${row.title}"`);
  return { ok: true, message: archive ? 'Standard archived' : 'Standard restored' };
}

/**
 * Settles a disputed event. "accept_approvals" keeps the answer key and certifies on the approvals already given;
 * "key_corrected" records that the key will be changed (a changed key needs a fresh review, by fingerprint).
 */
export async function resolveDispute(input: { code: string; eventId: string; decision: string; reason: string }): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const company = goldenCompany(input.code);
  const event = company?.events.find((e) => e.id === input.eventId);
  if (!company || !event) return { ok: false, error: 'This event no longer exists.' };
  if (input.decision !== 'accept_approvals' && input.decision !== 'key_corrected') return { ok: false, error: 'Choose how to settle it.' };
  const reason = input.reason.trim();
  if (reason.length < 15) return { ok: false, error: 'Explain the decision in at least one sentence.' };
  const status = (await companyEventStatuses(company.code))?.find((s) => s.id === event.id);
  if (status?.status !== 'disputed') return { ok: false, error: 'This event is not disputed any more.' };
  await platformDb()
    .insert(goldenEventResolutions)
    .values({ companyCode: company.code, eventId: event.id, fingerprint: event.fingerprint, decision: input.decision, reason, decidedBy: userId });
  await audit(userId, 'review.dispute_resolved', `${company.code} ${event.id}: ${input.decision === 'accept_approvals' ? 'kept the answer key' : 'the answer key will be corrected'}`);
  return { ok: true, message: 'Dispute settled' };
}

/** Records that this version of a company's answer key is certified. Only when every event is certified. */
export async function signOffAnswerKey(code: string): Promise<Result> {
  const userId = await admin();
  if (!userId) return REFUSED;
  const company = goldenCompany(code);
  if (!company) return { ok: false, error: 'This company no longer exists.' };
  const statuses = (await companyEventStatuses(company.code)) ?? [];
  if (statuses.some((s) => s.status !== 'certified')) return { ok: false, error: 'Every event must be certified first.' };
  const overview = (await reviewOverview()).find((c) => c.code === company.code);
  if (overview?.status !== 'certified') return { ok: false, error: 'Every question for the CA must be answered first.' };
  if (overview.signedOff) return { ok: false, error: 'This version of the answer key is already signed off.' };
  const { createHash } = await import('node:crypto');
  const keyHash = createHash('sha256')
    .update(company.events.map((e) => e.fingerprint).join('|'))
    .digest('hex');
  const prints = new Set(company.events.map((e) => e.fingerprint));
  const approvals = await platformDb()
    .select({ expertId: goldenEventReviews.expertId, fingerprint: goldenEventReviews.fingerprint, decision: goldenEventReviews.decision })
    .from(goldenEventReviews)
    .where(eq(goldenEventReviews.companyCode, company.code));
  const ids = [...new Set(approvals.filter((a) => a.decision === 'approved' && prints.has(a.fingerprint)).map((a) => a.expertId))];
  const cards = await expertCards(ids);
  const experts = [...cards.values()].map((c) => ({
    name: c.fullName,
    qualifications: c.qualifications.map((q) => q.title),
    membershipNos: c.qualifications.map((q) => q.membershipNo).filter((m): m is string => Boolean(m)),
  }));
  await platformDb()
    .insert(goldenKeySignoffs)
    .values({ companyCode: company.code, keyVersion: company.keyVersion, keyHash, experts, signedBy: userId });
  await audit(userId, 'review.key_signed_off', `Signed off the ${company.code} answer key, version ${company.keyVersion}`);
  return { ok: true, message: 'Answer key signed off' };
}
