import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { platformDb, reviewExperts, reviewSessions } from '@bookone/db';

/**
 * Reviewer sessions (docs/EXPERT_CERTIFICATION_DESIGN.md §6). Kept apart from company users: their own cookie, their own
 * table, and only the /review pages and their actions read them. A company session never opens /review data and a reviewer
 * session never opens company pages (it carries no Better Auth cookie, so the middleware sends it to /login).
 */
export const REVIEW_COOKIE = 'bookone_review';
const SESSION_HOURS = 12;
const SETUP_MINUTES = 30;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export type ReviewExpert = {
  id: string;
  email: string;
  fullName: string | null;
  status: string;
  setupOnly: boolean;
};

export async function startReviewSession(expertId: string, setupOnly: boolean): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + (setupOnly ? SETUP_MINUTES * 60_000 : SESSION_HOURS * 3600_000));
  await platformDb().insert(reviewSessions).values({ expertId, tokenHash: sha256(token), setupOnly, expiresAt });
  const jar = await cookies();
  jar.set(REVIEW_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

/** The signed-in reviewer, or null. */
export async function currentReviewExpert(): Promise<ReviewExpert | null> {
  const jar = await cookies();
  const token = jar.get(REVIEW_COOKIE)?.value;
  if (!token) return null;
  const [row] = await platformDb()
    .select({
      id: reviewExperts.id,
      email: reviewExperts.email,
      fullName: reviewExperts.fullName,
      status: reviewExperts.status,
      setupOnly: reviewSessions.setupOnly,
    })
    .from(reviewSessions)
    .innerJoin(reviewExperts, eq(reviewExperts.id, reviewSessions.expertId))
    .where(and(eq(reviewSessions.tokenHash, sha256(token)), isNull(reviewSessions.revokedAt), gt(reviewSessions.expiresAt, new Date())))
    .limit(1);
  if (!row || row.status === 'suspended') return null;
  return row;
}

/** For review pages and actions: an active reviewer with a finished account, else to login or set-up. */
export async function requireReviewExpert(): Promise<ReviewExpert> {
  const expert = await currentReviewExpert();
  if (!expert) redirect('/review/login');
  if (expert.setupOnly || expert.status !== 'active') redirect('/review/setup');
  return expert;
}

/** For the set-up page: a reviewer who has just used the temporary password. */
export async function requireSetupExpert(): Promise<ReviewExpert> {
  const expert = await currentReviewExpert();
  if (!expert) redirect('/review/login');
  if (!expert.setupOnly && expert.status === 'active') redirect('/review');
  return expert;
}

export async function endReviewSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(REVIEW_COOKIE)?.value;
  if (token) {
    await platformDb().update(reviewSessions).set({ revokedAt: new Date() }).where(eq(reviewSessions.tokenHash, sha256(token)));
  }
  jar.delete(REVIEW_COOKIE);
}

/** Ends every session of an expert (suspended, or the owner revoked access). */
export async function endAllReviewSessions(expertId: string): Promise<void> {
  await platformDb()
    .update(reviewSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(reviewSessions.expertId, expertId), isNull(reviewSessions.revokedAt)));
}
