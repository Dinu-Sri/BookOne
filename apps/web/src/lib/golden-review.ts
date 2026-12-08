import 'server-only';

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  companyReviewStatus,
  eventReviewStatus,
  loadGoldenReview,
  QUALIFICATION_TYPES,
  type EventReviewStatus,
  type GoldenReviewCompany,
  type GoldenReviewEvent,
  type ReviewDecision,
} from '@bookone/coreguard';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  goldenCaAnswers,
  goldenEventResolutions,
  goldenEventReviews,
  goldenKeySignoffs,
  goldenReviewCitations,
  platformDb,
  reviewExperts,
  reviewQualifications,
  reviewSources,
} from '@bookone/db';

/**
 * Reads for the expert review of the golden companies (docs/EXPERT_CERTIFICATION_DESIGN.md).
 * The answer keys come from packages/coreguard/golden (read once per process); decisions come from the platform tables.
 * Callers check the reviewer session or the platform admin first.
 */

const GOLDEN_DIR = path.resolve(process.cwd(), '../..', 'packages/coreguard/golden');

let companiesCache: GoldenReviewCompany[] | null = null;
export function goldenCompanies(): GoldenReviewCompany[] {
  companiesCache ??= loadGoldenReview(GOLDEN_DIR);
  return companiesCache;
}

export function goldenCompany(code: string): GoldenReviewCompany | null {
  return goldenCompanies().find((c) => c.code.toLowerCase() === code.toLowerCase()) ?? null;
}

export type GoldenRule = { id: string; title: string; text: string; source: string };
let rulesCache: Map<string, GoldenRule> | null = null;
/** Rule texts (SL-07 "Inventory cost (FIFO)" ...) from rules.v1.json, written by golden/_model/rules_json.py. */
export function goldenRules(): Map<string, GoldenRule> {
  if (!rulesCache) {
    try {
      const raw = JSON.parse(readFileSync(path.join(GOLDEN_DIR, 'rules.v1.json'), 'utf8')) as { rules: GoldenRule[] };
      rulesCache = new Map(raw.rules.map((r) => [r.id, r]));
    } catch {
      rulesCache = new Map();
    }
  }
  return rulesCache;
}

export const STATUS_WORDS: Record<EventReviewStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'danger' | 'warning' }> = {
  not_reviewed: { label: 'Not reviewed', tone: 'neutral' },
  in_review: { label: 'In review', tone: 'info' },
  certified: { label: 'Certified', tone: 'success' },
  disputed: { label: 'Disputed', tone: 'danger' },
  changed: { label: 'Changed since review', tone: 'warning' },
};

export const qualificationLabel = (kind: string) => QUALIFICATION_TYPES[kind as keyof typeof QUALIFICATION_TYPES] ?? kind;

type DecisionRow = {
  id: string;
  expertId: string;
  companyCode: string;
  eventId: string;
  fingerprint: string;
  decision: ReviewDecision;
  reasoning: string;
  proposedEntry: string | null;
  createdAt: Date;
};

async function decisions(companyCode?: string): Promise<DecisionRow[]> {
  const q = platformDb()
    .select({
      id: goldenEventReviews.id,
      expertId: goldenEventReviews.expertId,
      companyCode: goldenEventReviews.companyCode,
      eventId: goldenEventReviews.eventId,
      fingerprint: goldenEventReviews.fingerprint,
      decision: goldenEventReviews.decision,
      reasoning: goldenEventReviews.reasoning,
      proposedEntry: goldenEventReviews.proposedEntry,
      createdAt: goldenEventReviews.createdAt,
    })
    .from(goldenEventReviews);
  const rows = companyCode ? await q.where(eq(goldenEventReviews.companyCode, companyCode)) : await q;
  return rows as DecisionRow[];
}

async function resolutions(companyCode?: string) {
  const q = platformDb().select().from(goldenEventResolutions).orderBy(asc(goldenEventResolutions.createdAt));
  return companyCode ? q.where(eq(goldenEventResolutions.companyCode, companyCode)) : q;
}

function statusOf(event: GoldenReviewEvent, companyCode: string, all: DecisionRow[], res: Awaited<ReturnType<typeof resolutions>>) {
  const reviews = all.filter((r) => r.companyCode === companyCode && r.eventId === event.id);
  const resolution =
    [...res].reverse().find((r) => r.companyCode === companyCode && r.eventId === event.id && r.decision === 'accept_approvals') ?? null;
  return eventReviewStatus({
    reviews,
    fingerprint: event.fingerprint,
    resolution: resolution ? { decision: 'accept_approvals', fingerprint: resolution.fingerprint, createdAt: resolution.createdAt } : null,
  });
}

export type CompanyOverview = {
  code: string;
  name: string;
  business: string;
  events: number;
  counts: Record<EventReviewStatus, number>;
  caAnswered: number;
  caTotal: number;
  status: 'not_reviewed' | 'in_review' | 'disputed' | 'certified';
  signedOff: boolean;
};

export async function reviewOverview(): Promise<CompanyOverview[]> {
  const [all, res, answers, signoffs] = await Promise.all([
    decisions(),
    resolutions(),
    platformDb().select({ companyCode: goldenCaAnswers.companyCode, questionId: goldenCaAnswers.questionId }).from(goldenCaAnswers),
    platformDb().select({ companyCode: goldenKeySignoffs.companyCode, keyVersion: goldenKeySignoffs.keyVersion }).from(goldenKeySignoffs),
  ]);
  return goldenCompanies().map((c) => {
    const counts: Record<EventReviewStatus, number> = { not_reviewed: 0, in_review: 0, certified: 0, disputed: 0, changed: 0 };
    const statuses = c.events.map((e) => statusOf(e, c.code, all, res).status);
    for (const s of statuses) counts[s] += 1;
    const caAnswered = new Set(answers.filter((a) => a.companyCode === c.code).map((a) => a.questionId)).size;
    return {
      code: c.code,
      name: c.name,
      business: c.profile.Business ?? '',
      events: c.events.length,
      counts,
      caAnswered,
      caTotal: c.caQuestions.length,
      status: companyReviewStatus({ eventStatuses: statuses, caAnswered, caTotal: c.caQuestions.length }),
      signedOff: signoffs.some((s) => s.companyCode === c.code && s.keyVersion === c.keyVersion),
    };
  });
}

export async function companyEventStatuses(code: string, expertId?: string) {
  const company = goldenCompany(code);
  if (!company) return null;
  const [all, res] = await Promise.all([decisions(company.code), resolutions(company.code)]);
  return company.events.map((e) => {
    const s = statusOf(e, company.code, all, res);
    const mine = expertId
      ? all
          .filter((r) => r.eventId === e.id && r.expertId === expertId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
      : undefined;
    return { id: e.id, ...s, mine: mine ? { decision: mine.decision, current: mine.fingerprint === e.fingerprint } : null };
  });
}

export type ExpertCard = {
  id: string;
  fullName: string;
  email: string;
  qualifications: { kind: string; title: string; institution: string | null; year: number | null; membershipNo: string | null }[];
};

export async function expertCards(ids: string[]): Promise<Map<string, ExpertCard>> {
  if (!ids.length) return new Map();
  const [people, quals] = await Promise.all([
    platformDb()
      .select({ id: reviewExperts.id, fullName: reviewExperts.fullName, email: reviewExperts.email })
      .from(reviewExperts)
      .where(inArray(reviewExperts.id, ids)),
    platformDb().select().from(reviewQualifications).where(inArray(reviewQualifications.expertId, ids)),
  ]);
  return new Map(
    people.map((p) => [
      p.id,
      {
        id: p.id,
        fullName: p.fullName ?? p.email,
        email: p.email,
        qualifications: quals
          .filter((q) => q.expertId === p.id)
          .map((q) => ({ kind: q.kind, title: q.title, institution: q.institution, year: q.year, membershipNo: q.membershipNo })),
      },
    ]),
  );
}

export type EventDecision = {
  id: string;
  expert: ExpertCard;
  decision: ReviewDecision;
  reasoning: string;
  proposedEntry: string | null;
  createdAt: string;
  current: boolean;
  superseded: boolean;
  citations: { sourceId: string; sourceTitle: string; pages: string; section: string; note: string | null }[];
};

/** Every decision on one event, newest first, with the expert's qualifications and the citations. */
export async function eventDecisions(code: string, eventId: string) {
  const company = goldenCompany(code);
  const event = company?.events.find((e) => e.id === eventId);
  if (!company || !event) return null;
  const rows = (await decisions(company.code)).filter((r) => r.eventId === event.id);
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const res = await resolutions(company.code);
  const status = statusOf(event, company.code, rows, res);
  const cites = rows.length
    ? await platformDb()
        .select({
          reviewId: goldenReviewCitations.reviewId,
          sourceId: goldenReviewCitations.sourceId,
          sourceTitle: reviewSources.title,
          pages: goldenReviewCitations.pages,
          section: goldenReviewCitations.section,
          note: goldenReviewCitations.note,
        })
        .from(goldenReviewCitations)
        .innerJoin(reviewSources, eq(reviewSources.id, goldenReviewCitations.sourceId))
        .where(
          inArray(
            goldenReviewCitations.reviewId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  const people = await expertCards([...new Set(rows.map((r) => r.expertId))]);
  const seen = new Set<string>();
  const list: EventDecision[] = rows.map((r) => {
    const superseded = seen.has(r.expertId);
    seen.add(r.expertId);
    return {
      id: r.id,
      expert: people.get(r.expertId)!,
      decision: r.decision,
      reasoning: r.reasoning,
      proposedEntry: r.proposedEntry,
      createdAt: r.createdAt.toISOString(),
      current: r.fingerprint === event.fingerprint,
      superseded,
      citations: cites
        .filter((c) => c.reviewId === r.id)
        .map((c) => ({ sourceId: c.sourceId, sourceTitle: c.sourceTitle, pages: c.pages, section: c.section, note: c.note })),
    };
  });
  const resolution = [...res].reverse().find((r) => r.eventId === event.id) ?? null;
  return { company, event, status, decisions: list, resolution };
}

export type LibrarySource = {
  id: string;
  title: string;
  issuer: string | null;
  versionLabel: string | null;
  effectiveDate: string | null;
  fileName: string | null;
  hasFile: boolean;
  url: string | null;
  archived: boolean;
};

export async function librarySources(includeArchived = false): Promise<LibrarySource[]> {
  const q = platformDb().select().from(reviewSources).orderBy(asc(reviewSources.title));
  const rows = includeArchived ? await q : await q.where(isNull(reviewSources.archivedAt));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    issuer: r.issuer,
    versionLabel: r.versionLabel,
    effectiveDate: r.effectiveDate,
    fileName: r.fileName,
    hasFile: Boolean(r.fileKey),
    url: r.url,
    archived: Boolean(r.archivedAt),
  }));
}

export async function caAnswersFor(code: string) {
  const company = goldenCompany(code);
  if (!company) return null;
  const rows = await platformDb()
    .select()
    .from(goldenCaAnswers)
    .where(eq(goldenCaAnswers.companyCode, company.code))
    .orderBy(desc(goldenCaAnswers.createdAt));
  const people = await expertCards([...new Set(rows.map((r) => r.expertId))]);
  return {
    company,
    questions: company.caQuestions.map((q) => ({
      ...q,
      answers: rows
        .filter((r) => r.questionId === q.id)
        .map((r) => ({ id: r.id, expert: people.get(r.expertId)!, answer: r.answer, createdAt: r.createdAt.toISOString() })),
    })),
  };
}

/** For the owner: people invited, with their latest invite and how many decisions they made. */
export async function expertList() {
  const db = platformDb();
  const [people, counts] = await Promise.all([
    db.select().from(reviewExperts).orderBy(desc(reviewExperts.createdAt)),
    db.select({ expertId: goldenEventReviews.expertId }).from(goldenEventReviews),
  ]);
  const { reviewInvites } = await import('@bookone/db');
  const invites = await db.select().from(reviewInvites).orderBy(desc(reviewInvites.createdAt));
  return people.map((p) => ({
    id: p.id,
    email: p.email,
    fullName: p.fullName,
    mobile: p.mobile,
    status: p.status,
    createdAt: p.createdAt.toISOString(),
    activatedAt: p.activatedAt?.toISOString() ?? null,
    decisions: counts.filter((c) => c.expertId === p.id).length,
    invite: (() => {
      const i = invites.find((x) => x.expertId === p.id);
      return i
        ? {
            id: i.id,
            validUntil: i.validUntil?.toISOString() ?? null,
            usedAt: i.usedAt?.toISOString() ?? null,
            revokedAt: i.revokedAt?.toISOString() ?? null,
            lockedUntil: i.lockedUntil?.toISOString() ?? null,
            emailSent: i.emailSent,
            createdAt: i.createdAt.toISOString(),
          }
        : null;
    })(),
  }));
}

/** Disputed events across all companies, for the owner to resolve. */
export async function disputedEvents() {
  const [all, res] = await Promise.all([decisions(), resolutions()]);
  const out: { code: string; companyName: string; eventId: string; summary: string; notApproved: number; approvals: number }[] = [];
  for (const c of goldenCompanies()) {
    for (const e of c.events) {
      const s = statusOf(e, c.code, all, res);
      if (s.status === 'disputed') out.push({ code: c.code, companyName: c.name, eventId: e.id, summary: e.summary, notApproved: s.notApproved, approvals: s.approvals });
    }
  }
  return out;
}

export async function expertProfile(expertId: string) {
  const cards = await expertCards([expertId]);
  const card = cards.get(expertId);
  if (!card) return null;
  const [row] = await platformDb().select().from(reviewExperts).where(and(eq(reviewExperts.id, expertId))).limit(1);
  return { ...card, mobile: row?.mobile ?? null, expertise: row?.expertise ?? [], status: row?.status ?? 'invited', declarationAt: row?.declarationAt?.toISOString() ?? null };
}
