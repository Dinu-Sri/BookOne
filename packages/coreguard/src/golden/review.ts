/**
 * Expert certification of the golden companies (docs/EXPERT_CERTIFICATION_DESIGN.md).
 * Pure rules: event fingerprints, status of an event and a company, invite passwords, and what a decision needs.
 * The web app stores decisions (append only, guard G12); these functions decide what they mean.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { EXPERTISE_AREAS, INVITE_VALIDITY, MIN_PASSWORD_LENGTH, QUALIFICATION_TYPES } from './review-constants';

export { EXPERTISE_AREAS, INVITE_VALIDITY, MIN_PASSWORD_LENGTH, QUALIFICATION_TYPES };

/** Approvals an event needs to be certified (owner decision 2026-12-08: one). */
export const REQUIRED_APPROVALS = 1;

// ---------- fingerprints ----------

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/**
 * Hash of what an expert approves: the scenario event (date, inputs, rules, summary) and its answer (outcome, journal,
 * stock, computed figures). A key regenerated with a different result for the event changes it, so old decisions stop counting.
 */
export function goldenEventFingerprint(scenarioEvent: unknown, expectedEvent: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical({ scenario: withoutModule(scenarioEvent), expected: withoutModule(expectedEvent) })))
    .digest('hex');
}

/** `requiresModule` says whether BookOne has built a feature yet, not what the accountant approves: building it keeps the reviews. */
function withoutModule(event: unknown): unknown {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return event;
  const { requiresModule: _module, ...rest } = event as Record<string, unknown>;
  return rest;
}

// ---------- status ----------

export type ReviewDecision = 'approved' | 'not_approved';
export type EventReviewStatus = 'not_reviewed' | 'in_review' | 'certified' | 'disputed' | 'changed';

export type ReviewRow = { expertId: string; decision: ReviewDecision; fingerprint: string; createdAt: Date };
export type ResolutionRow = { decision: 'accept_approvals' | 'key_corrected'; fingerprint: string; createdAt: Date };

/** Status of one event from all decisions on it (append only: the latest decision of each expert counts). */
export function eventReviewStatus(args: {
  reviews: readonly ReviewRow[];
  fingerprint: string;
  required?: number;
  resolution?: ResolutionRow | null;
}): { status: EventReviewStatus; approvals: number; notApproved: number; stale: number } {
  const required = args.required ?? REQUIRED_APPROVALS;
  const latest = new Map<string, ReviewRow>();
  for (const r of [...args.reviews].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) latest.set(r.expertId, r);
  const current = [...latest.values()].filter((r) => r.fingerprint === args.fingerprint);
  const stale = latest.size - current.length;
  const approvals = current.filter((r) => r.decision === 'approved').length;
  const against = current.filter((r) => r.decision === 'not_approved');
  const accepted =
    args.resolution?.decision === 'accept_approvals' && args.resolution.fingerprint === args.fingerprint
      ? args.resolution.createdAt.getTime()
      : null;
  const openAgainst = against.filter((r) => accepted === null || r.createdAt.getTime() > accepted).length;
  const counts = { approvals, notApproved: against.length, stale };
  if (current.length === 0) return { status: stale > 0 ? 'changed' : 'not_reviewed', ...counts };
  if (openAgainst > 0) return { status: 'disputed', ...counts };
  return { status: approvals >= required ? 'certified' : 'in_review', ...counts };
}

/** A company is certified when every event is certified and every question for the CA is answered. */
export function companyReviewStatus(args: {
  eventStatuses: readonly EventReviewStatus[];
  caAnswered: number;
  caTotal: number;
}): 'not_reviewed' | 'in_review' | 'disputed' | 'certified' {
  if (args.eventStatuses.some((s) => s === 'disputed')) return 'disputed';
  if (args.eventStatuses.every((s) => s === 'certified') && args.caAnswered >= args.caTotal) return 'certified';
  if (args.eventStatuses.every((s) => s === 'not_reviewed') && args.caAnswered === 0) return 'not_reviewed';
  return 'in_review';
}

// ---------- invites ----------

export type InviteValidity = keyof typeof INVITE_VALIDITY;

export function inviteValidUntil(option: InviteValidity, now: Date): Date | null {
  const v = INVITE_VALIDITY[option];
  if (!v) throw new Error(`Unknown validity "${String(option)}".`);
  return v.ms === null ? null : new Date(now.getTime() + v.ms);
}

export type InviteState = 'usable' | 'expired' | 'used' | 'revoked' | 'locked';

/** Whether a temporary password may be tried now. It works once; "no time limit" lasts until first use or revoke. */
export function inviteState(
  invite: { validUntil: Date | null; usedAt: Date | null; revokedAt: Date | null; lockedUntil: Date | null },
  now: Date,
): InviteState {
  if (invite.revokedAt) return 'revoked';
  if (invite.usedAt) return 'used';
  if (invite.validUntil && invite.validUntil.getTime() <= now.getTime()) return 'expired';
  if (invite.lockedUntil && invite.lockedUntil.getTime() > now.getTime()) return 'locked';
  return 'usable';
}

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

/** One more wrong password: the fifth locks for 15 minutes and starts the count again. */
export function registerFailedAttempt(failedSoFar: number, now: Date): { failed: number; lockedUntil: Date | null } {
  const failed = failedSoFar + 1;
  if (failed >= MAX_FAILED_ATTEMPTS) return { failed: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) };
  return { failed, lockedUntil: null };
}


export function temporaryPasswordProblem(password: string): string | null {
  return password.length < MIN_PASSWORD_LENGTH ? `The password needs at least ${MIN_PASSWORD_LENGTH} characters.` : null;
}

// ---------- what an expert enters ----------

export type CitationInput = { sourceId: string; pages: string; section: string; note?: string };

export function decisionProblem(d: {
  decision: string;
  reasoning: string;
  proposedEntry?: string;
  citations: readonly CitationInput[];
}): string | null {
  if (d.decision !== 'approved' && d.decision !== 'not_approved') return 'Choose Approve or Do not approve.';
  if (d.reasoning.trim().length < 15) return 'Give your reasoning in at least one sentence.';
  if (d.decision === 'not_approved' && !(d.proposedEntry ?? '').trim()) return 'Say what the entry should be.';
  if (d.citations.length === 0) return 'Add at least one citation: source, pages and section.';
  for (const [i, c] of d.citations.entries()) {
    const n = `Citation ${i + 1}`;
    if (!c.sourceId.trim()) return `${n}: choose the source.`;
    if (!c.pages.trim()) return `${n}: give the page or pages.`;
    if (!c.section.trim()) return `${n}: give the section, paragraph or clause.`;
    if ((c.note ?? '').length > 300) return `${n}: the note can have at most 300 characters.`;
  }
  return null;
}

export type QualificationType = keyof typeof QUALIFICATION_TYPES;


export type QualificationInput = { kind: string; title: string; institution?: string; year?: number | null; membershipNo?: string };

export function expertSetupProblem(s: {
  fullName: string;
  mobile: string;
  password: string;
  password2: string;
  declaration: boolean;
  qualifications: readonly QualificationInput[];
}): string | null {
  if (s.fullName.trim().length < 3) return 'Enter your full name.';
  if (!/^\+?[0-9 ()-]{9,20}$/.test(s.mobile.trim())) return 'Enter a mobile number, for example +94 77 123 4567.';
  const pw = temporaryPasswordProblem(s.password);
  if (pw) return pw;
  if (s.password !== s.password2) return 'The two passwords do not match.';
  if (s.qualifications.length === 0) return 'Add at least one qualification.';
  for (const [i, q] of s.qualifications.entries()) {
    if (!(q.kind in QUALIFICATION_TYPES)) return `Qualification ${i + 1}: choose its type.`;
    if (!q.title.trim()) return `Qualification ${i + 1}: give its title, for example ACA or BSc Accounting.`;
    if (q.year != null && (q.year < 1950 || q.year > 2100)) return `Qualification ${i + 1}: the year looks wrong.`;
  }
  if (!s.declaration) return 'Tick the declaration to continue.';
  return null;
}

// ---------- the golden companies as an expert reads them ----------

export type GoldenReviewEvent = {
  id: string;
  date: string;
  type: string;
  summary: string;
  rules: string[];
  inputs: Record<string, unknown>;
  outcome: string;
  rejectReason: string | null;
  requiresModule: string | null;
  journal: { entry: string | null; date: string | null; account: string; accountName: string; party: string | null; debit: number; credit: number; memo: string | null }[];
  stock: Record<string, unknown>[];
  computed: Record<string, unknown> | null;
  fingerprint: string;
};

export type GoldenReviewCompany = {
  code: string;
  folder: string;
  name: string;
  profile: Record<string, string>;
  vatRegistered: boolean;
  financialYear: string;
  keyVersion: number;
  keyStatus: string;
  accounts: { code: string; name: string; type: string }[];
  parties: Record<string, unknown>[];
  products: Record<string, unknown>[];
  caQuestions: { id: string; rule: string | null; question: string; events: string | null }[];
  workings: { label: string; expected: unknown }[];
  events: GoldenReviewEvent[];
};

const s = (v: unknown): string => (v == null ? '' : String(v));

/** Reads the answer keys of this build (packages/coreguard/golden/gc-*). */
export function loadGoldenReview(goldenDir: string): GoldenReviewCompany[] {
  return readdirSync(goldenDir)
    .filter((d) => /^gc-\d{3}-/.test(d))
    .sort()
    .map((folder) => {
      const read = (f: string) => JSON.parse(readFileSync(path.join(goldenDir, folder, f), 'utf8'));
      const scenario = read('scenario.v1.json');
      const expected = read('expected.v1.json');
      const company = scenario.company ?? {};
      const accounts = (Array.isArray(company.accounts) ? company.accounts : []).map((a: Record<string, unknown>) => ({
        code: s(a.code),
        name: s(a.name),
        type: s(a.type),
      }));
      const names = new Map(accounts.map((a: { code: string; name: string }) => [a.code, a.name]));
      const answers = new Map<string, Record<string, unknown>>(
        (expected.events ?? []).map((e: Record<string, unknown>) => [s(e.id), e]),
      );
      const events: GoldenReviewEvent[] = (scenario.events ?? []).map((ev: Record<string, unknown>) => {
        const ans = answers.get(s(ev.id)) ?? {};
        return {
          id: s(ev.id),
          date: s(ev.date),
          type: s(ev.type),
          summary: s(ev.summary),
          rules: Array.isArray(ev.rules) ? ev.rules.map(s) : [],
          inputs: (ev.inputs as Record<string, unknown>) ?? {},
          outcome: s(ans.outcome),
          rejectReason: ans.rejectReason == null ? null : s(ans.rejectReason),
          requiresModule: ev.requiresModule == null && ans.requiresModule == null ? null : s(ev.requiresModule ?? ans.requiresModule),
          journal: (Array.isArray(ans.journal) ? ans.journal : []).map((l: Record<string, unknown>) => ({
            entry: l.entry == null ? null : s(l.entry),
            date: l.date == null ? null : s(l.date),
            account: s(l.account),
            accountName: names.get(s(l.account)) ?? '',
            party: l.party == null ? null : s(l.party),
            debit: Number(l.debit ?? 0),
            credit: Number(l.credit ?? 0),
            memo: l.memo == null ? null : s(l.memo),
          })),
          stock: Array.isArray(ans.stock) ? (ans.stock as Record<string, unknown>[]) : [],
          computed: (ans.computed as Record<string, unknown>) ?? null,
          fingerprint: goldenEventFingerprint(ev, ans),
        };
      });
      const profile = Object.fromEntries(Object.entries(company.profile ?? {}).map(([k, v]) => [k, s(v)]));
      return {
        code: s(company.code),
        folder,
        name: s(company.name),
        profile,
        vatRegistered: Boolean(company.vatRegistered),
        financialYear:
          company.financialYear && typeof company.financialYear === 'object'
            ? `${s(company.financialYear.start)} to ${s(company.financialYear.end)}`
            : s(company.financialYear),
        keyVersion: Number(expected.version ?? 1),
        keyStatus: s(expected.answerKey?.status ?? 'draft'),
        accounts,
        parties: Array.isArray(company.parties) ? company.parties : [],
        products: Array.isArray(company.products) ? company.products : [],
        caQuestions: (expected.caQuestions ?? []).map((q: Record<string, unknown>) => ({
          id: s(q.id),
          rule: q.rule == null ? null : s(q.rule),
          question: s(q.question),
          events: q.events == null ? null : s(q.events),
        })),
        workings: Array.isArray(expected.workings) ? expected.workings : [],
        events,
      };
    });
}
