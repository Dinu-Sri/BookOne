'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import {
  decisionProblem,
  EXPERTISE_AREAS,
  expertSetupProblem,
  inviteState,
  registerFailedAttempt,
  type CitationInput,
  type QualificationInput,
} from '@bookone/coreguard';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  goldenCaAnswers,
  goldenEventReviews,
  goldenReviewCitations,
  platformDb,
  reviewExperts,
  reviewInvites,
  reviewQualifications,
  reviewSources,
} from '@bookone/db';
import { goldenCompany } from '@/lib/golden-review';
import { currentReviewExpert, endReviewSession, requireReviewExpert, startReviewSession } from '@/lib/review-session';

/**
 * The expert's side of the review (docs/EXPERT_CERTIFICATION_DESIGN.md §3, §6). Reviewer session only.
 * Decisions and answers are only ever added: a changed mind is a new decision, and the newest one counts.
 */

type Result = { ok: true; message: string } | { ok: false; error: string };
const WRONG = { ok: false as const, error: 'The email or password is wrong.' };

/** Own password, or the one-time temporary password from the invitation (which leads to account set-up). */
export async function reviewerLogin(input: { email: string; password: string }): Promise<Result> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password) return { ok: false, error: 'Enter your email and password.' };
  const db = platformDb();
  const [expert] = await db.select().from(reviewExperts).where(eq(reviewExperts.email, email)).limit(1);
  if (!expert) return WRONG;
  const now = new Date();
  if (expert.status === 'suspended') return { ok: false, error: 'Your access has been suspended. Contact the BookOne owner.' };
  if (expert.lockedUntil && expert.lockedUntil > now) {
    return { ok: false, error: 'Too many wrong passwords. Try again in 15 minutes.' };
  }
  if (expert.passwordHash && (await verifyPassword({ hash: expert.passwordHash, password: input.password }))) {
    await db.update(reviewExperts).set({ failedLogins: 0, lockedUntil: null }).where(eq(reviewExperts.id, expert.id));
    await startReviewSession(expert.id, expert.status !== 'active');
    return { ok: true, message: 'Signed in' };
  }
  const [invite] = await db
    .select()
    .from(reviewInvites)
    .where(and(eq(reviewInvites.expertId, expert.id), isNull(reviewInvites.usedAt), isNull(reviewInvites.revokedAt)))
    .orderBy(desc(reviewInvites.createdAt))
    .limit(1);
  if (invite && inviteState(invite, now) === 'usable' && (await verifyPassword({ hash: invite.tempPasswordHash, password: input.password }))) {
    await db.update(reviewInvites).set({ usedAt: now }).where(eq(reviewInvites.id, invite.id));
    await db.update(reviewExperts).set({ failedLogins: 0, lockedUntil: null }).where(eq(reviewExperts.id, expert.id));
    await startReviewSession(expert.id, true);
    return { ok: true, message: 'Signed in. Set up your account.' };
  }
  const next = registerFailedAttempt(expert.failedLogins, now);
  await db.update(reviewExperts).set({ failedLogins: next.failed, lockedUntil: next.lockedUntil }).where(eq(reviewExperts.id, expert.id));
  if (invite && inviteState(invite, now) === 'usable') {
    await db.update(reviewInvites).set({ failedAttempts: invite.failedAttempts + 1, lockedUntil: next.lockedUntil }).where(eq(reviewInvites.id, invite.id));
  }
  if (next.lockedUntil) return { ok: false, error: 'Too many wrong passwords. Try again in 15 minutes.' };
  if (invite && inviteState(invite, now) === 'expired' && !expert.passwordHash) {
    return { ok: false, error: 'Your temporary password has expired. Ask the BookOne owner for a new invitation.' };
  }
  return WRONG;
}

export type SetupInput = {
  fullName: string;
  mobile: string;
  password: string;
  password2: string;
  expertise: string[];
  declaration: boolean;
  qualifications: QualificationInput[];
};

/** First sign-in: name, mobile, own password, qualifications and the declaration. Also used to edit the profile. */
export async function completeReviewerSetup(input: SetupInput): Promise<Result> {
  const expert = await currentReviewExpert();
  if (!expert) return { ok: false, error: 'Your session has ended. Sign in again.' };
  const editing = !expert.setupOnly && expert.status === 'active';
  const problem = expertSetupProblem({
    ...input,
    // When editing the profile the password may stay blank.
    password: editing && !input.password ? 'unchanged-password' : input.password,
    password2: editing && !input.password ? 'unchanged-password' : input.password2,
  });
  if (problem) return { ok: false, error: problem };
  const expertise = input.expertise.filter((e) => e in EXPERTISE_AREAS);
  const db = platformDb();
  await db
    .update(reviewExperts)
    .set({
      fullName: input.fullName.trim().slice(0, 160),
      mobile: input.mobile.trim().slice(0, 30),
      expertise,
      ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}),
      ...(editing ? {} : { status: 'active', declarationAt: new Date(), activatedAt: new Date() }),
    })
    .where(eq(reviewExperts.id, expert.id));
  await db.delete(reviewQualifications).where(eq(reviewQualifications.expertId, expert.id));
  await db.insert(reviewQualifications).values(
    input.qualifications.map((q) => ({
      expertId: expert.id,
      kind: q.kind,
      title: q.title.trim().slice(0, 160),
      institution: q.institution?.trim().slice(0, 160) || null,
      year: q.year ?? null,
      membershipNo: q.membershipNo?.trim().slice(0, 60) || null,
    })),
  );
  if (!editing) {
    await endReviewSession();
    await startReviewSession(expert.id, false);
  }
  revalidatePath('/review', 'layout');
  return { ok: true, message: editing ? 'Profile saved' : 'Account ready' };
}

export async function reviewerLogout(): Promise<void> {
  await endReviewSession();
  redirect('/review/login');
}

async function citationsUsable(citations: CitationInput[]): Promise<string | null> {
  const ids = [...new Set(citations.map((c) => c.sourceId))];
  if (!ids.every((id) => /^[0-9a-f-]{36}$/i.test(id))) return 'Choose each source from the library.';
  const found = await platformDb()
    .select({ id: reviewSources.id })
    .from(reviewSources)
    .where(and(inArray(reviewSources.id, ids), isNull(reviewSources.archivedAt)));
  return found.length === ids.length ? null : 'A cited source is no longer in the library. Choose another.';
}

/** Approve or not approve one event, with reasoning and citations. */
export async function saveEventDecision(input: {
  code: string;
  eventId: string;
  fingerprint: string;
  decision: string;
  reasoning: string;
  proposedEntry?: string;
  citations: CitationInput[];
}): Promise<Result> {
  const expert = await requireReviewExpert();
  const company = goldenCompany(input.code);
  const event = company?.events.find((e) => e.id === input.eventId);
  if (!company || !event) return { ok: false, error: 'This event no longer exists.' };
  if (input.fingerprint !== event.fingerprint) {
    return { ok: false, error: 'The answer key for this event changed while you were reading it. Reload the page and review it again.' };
  }
  const problem = decisionProblem(input) ?? (await citationsUsable(input.citations));
  if (problem) return { ok: false, error: problem };
  await platformDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(goldenEventReviews)
      .values({
        expertId: expert.id,
        companyCode: company.code,
        eventId: event.id,
        fingerprint: event.fingerprint,
        decision: input.decision,
        reasoning: input.reasoning.trim(),
        proposedEntry: input.decision === 'not_approved' ? (input.proposedEntry ?? '').trim() : null,
      })
      .returning({ id: goldenEventReviews.id });
    await tx.insert(goldenReviewCitations).values(
      input.citations.map((c) => ({
        reviewId: row!.id,
        sourceId: c.sourceId,
        pages: c.pages.trim().slice(0, 60),
        section: c.section.trim().slice(0, 160),
        note: c.note?.trim().slice(0, 300) || null,
      })),
    );
  });
  revalidatePath(`/review/companies/${company.code}`, 'layout');
  return { ok: true, message: input.decision === 'approved' ? 'Approved' : 'Not approved, with your proposed entry' };
}

/** An answer to one of the questions for the chartered accountant. */
export async function saveCaAnswer(input: { code: string; questionId: string; answer: string; citations: CitationInput[] }): Promise<Result> {
  const expert = await requireReviewExpert();
  const company = goldenCompany(input.code);
  const question = company?.caQuestions.find((q) => q.id === input.questionId);
  if (!company || !question) return { ok: false, error: 'This question no longer exists.' };
  const answer = input.answer.trim();
  if (answer.length < 15) return { ok: false, error: 'Give your answer in at least one sentence.' };
  if (input.citations.length) {
    const bad = input.citations.findIndex((c) => !c.sourceId || !c.pages.trim() || !c.section.trim());
    if (bad >= 0) return { ok: false, error: `Citation ${bad + 1}: choose the source and give the pages and section.` };
    const problem = await citationsUsable(input.citations);
    if (problem) return { ok: false, error: problem };
  }
  await platformDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(goldenCaAnswers)
      .values({ expertId: expert.id, companyCode: company.code, questionId: question.id, answer })
      .returning({ id: goldenCaAnswers.id });
    if (input.citations.length) {
      await tx.insert(goldenReviewCitations).values(
        input.citations.map((c) => ({
          caAnswerId: row!.id,
          sourceId: c.sourceId,
          pages: c.pages.trim().slice(0, 60),
          section: c.section.trim().slice(0, 160),
          note: c.note?.trim().slice(0, 300) || null,
        })),
      );
    }
  });
  revalidatePath(`/review/companies/${company.code}/questions`);
  return { ok: true, message: 'Answer saved' };
}
