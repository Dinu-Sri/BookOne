import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REQUIRED_APPROVALS,
  companyReviewStatus,
  decisionProblem,
  eventReviewStatus,
  expertSetupProblem,
  goldenEventFingerprint,
  inviteState,
  inviteValidUntil,
  loadGoldenReview,
  registerFailedAttempt,
  temporaryPasswordProblem,
} from '../src/golden/review';

// Expert certification of the golden companies (docs/EXPERT_CERTIFICATION_DESIGN.md §4, §7).

const scenario = { id: 'E05', date: '2026-04-06', type: 'goods_received_note', summary: 'GRN', rules: ['SL-07'], inputs: { qty: '50' }, expect: { outcome: 'posted' } };
const expected = { id: 'E05', outcome: 'posted', journal: [{ account: '1300', debit: 100, credit: 0 }], stock: [] };
const fp = goldenEventFingerprint(scenario, expected);
const t = (min: number) => new Date(Date.UTC(2026, 11, 8, 10, min));

describe('event fingerprint', () => {
  it('is the same for the same event, whatever the key order', () => {
    const reordered = { stock: [], journal: [{ credit: 0, debit: 100, account: '1300' }], outcome: 'posted', id: 'E05' };
    expect(goldenEventFingerprint(scenario, reordered)).toBe(fp);
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
  });
  it('changes when the expected entry changes', () => {
    const changed = { ...expected, journal: [{ account: '1300', debit: 101, credit: 0 }] };
    expect(goldenEventFingerprint(scenario, changed)).not.toBe(fp);
  });
  it('changes when the inputs change', () => {
    expect(goldenEventFingerprint({ ...scenario, inputs: { qty: '51' } }, expected)).not.toBe(fp);
  });
  it('stays the same when BookOne builds the module the event waited for (requiresModule is not what an expert approves)', () => {
    const module = 'cheque management (post-dated cheques register, dishonour)';
    expect(goldenEventFingerprint({ ...scenario, requiresModule: module }, { ...expected, requiresModule: module })).toBe(fp);
  });
});

describe('event status', () => {
  const approve = (expertId: string, at: Date, fingerprint = fp) => ({ expertId, decision: 'approved' as const, fingerprint, createdAt: at });
  const reject = (expertId: string, at: Date, fingerprint = fp) => ({ expertId, decision: 'not_approved' as const, fingerprint, createdAt: at });

  it('needs one approval by default', () => {
    expect(REQUIRED_APPROVALS).toBe(1);
  });
  it('is not reviewed without decisions', () => {
    expect(eventReviewStatus({ reviews: [], fingerprint: fp }).status).toBe('not_reviewed');
  });
  it('is certified with one approval and nothing against', () => {
    const s = eventReviewStatus({ reviews: [approve('a', t(1))], fingerprint: fp });
    expect(s).toMatchObject({ status: 'certified', approvals: 1, notApproved: 0 });
  });
  it('is in review while approvals are fewer than required', () => {
    expect(eventReviewStatus({ reviews: [approve('a', t(1))], fingerprint: fp, required: 2 }).status).toBe('in_review');
  });
  it('a disputed event is not certified, however many approve', () => {
    const s = eventReviewStatus({ reviews: [approve('a', t(1)), approve('b', t(2)), reject('c', t(3))], fingerprint: fp });
    expect(s).toMatchObject({ status: 'disputed', approvals: 2, notApproved: 1 });
  });
  it('counts only the latest decision of each expert', () => {
    expect(eventReviewStatus({ reviews: [reject('a', t(1)), approve('a', t(2))], fingerprint: fp }).status).toBe('certified');
    expect(eventReviewStatus({ reviews: [approve('a', t(1)), reject('a', t(2))], fingerprint: fp }).status).toBe('disputed');
  });
  it('a decision on an old fingerprint does not count', () => {
    const s = eventReviewStatus({ reviews: [approve('a', t(1), 'old')], fingerprint: fp });
    expect(s).toMatchObject({ status: 'changed', approvals: 0, stale: 1 });
  });
  it("the owner's acceptance settles a dispute made before it, not one made after", () => {
    const reviews = [approve('a', t(1)), reject('b', t(2))];
    const accepted = { decision: 'accept_approvals' as const, fingerprint: fp, createdAt: t(3) };
    expect(eventReviewStatus({ reviews, fingerprint: fp, resolution: accepted }).status).toBe('certified');
    expect(eventReviewStatus({ reviews: [...reviews, reject('c', t(4))], fingerprint: fp, resolution: accepted }).status).toBe('disputed');
    expect(eventReviewStatus({ reviews, fingerprint: fp, resolution: { ...accepted, fingerprint: 'old' } }).status).toBe('disputed');
  });
});

describe('company status', () => {
  it('is certified only when every event is certified and every CA question answered', () => {
    expect(companyReviewStatus({ eventStatuses: ['certified', 'certified'], caAnswered: 2, caTotal: 2 })).toBe('certified');
    expect(companyReviewStatus({ eventStatuses: ['certified', 'disputed'], caAnswered: 2, caTotal: 2 })).toBe('disputed');
    expect(companyReviewStatus({ eventStatuses: ['certified', 'certified'], caAnswered: 1, caTotal: 2 })).toBe('in_review');
    expect(companyReviewStatus({ eventStatuses: ['not_reviewed', 'not_reviewed'], caAnswered: 0, caTotal: 2 })).toBe('not_reviewed');
  });
});

describe('temporary password of an invite', () => {
  const now = t(0);
  it('has the validity periods of the invite screen', () => {
    expect(inviteValidUntil('24h', now)?.toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(inviteValidUntil('7d', now)?.toISOString()).toBe('2026-12-15T10:00:00.000Z');
    expect(inviteValidUntil('none', now)).toBeNull();
    expect(() => inviteValidUntil('1y' as never, now)).toThrow();
  });
  it('an expired, used, revoked or locked password is refused', () => {
    const base = { validUntil: t(30), usedAt: null, revokedAt: null, lockedUntil: null };
    expect(inviteState(base, now)).toBe('usable');
    expect(inviteState({ ...base, validUntil: t(-1) }, now)).toBe('expired');
    expect(inviteState({ ...base, usedAt: t(-5) }, now)).toBe('used');
    expect(inviteState({ ...base, revokedAt: t(-5) }, now)).toBe('revoked');
    expect(inviteState({ ...base, lockedUntil: t(5) }, now)).toBe('locked');
    expect(inviteState({ ...base, lockedUntil: t(-5) }, now)).toBe('usable');
  });
  it('"no time limit" works until first use', () => {
    const open = { validUntil: null, usedAt: null, revokedAt: null, lockedUntil: null };
    expect(inviteState(open, new Date(Date.UTC(2030, 0, 1)))).toBe('usable');
    expect(inviteState({ ...open, usedAt: t(1) }, t(2))).toBe('used');
  });
  it('five wrong attempts lock it for 15 minutes', () => {
    let s = { failed: 0, lockedUntil: null as Date | null };
    for (let i = 0; i < 4; i++) s = registerFailedAttempt(s.failed, now);
    expect(s).toEqual({ failed: 4, lockedUntil: null });
    s = registerFailedAttempt(s.failed, now);
    expect(s).toEqual({ failed: 0, lockedUntil: t(15) });
  });
  it('is at least 12 characters', () => {
    expect(temporaryPasswordProblem('short')).toMatch(/12/);
    expect(temporaryPasswordProblem('long-enough-123')).toBeNull();
  });
});

describe('a decision', () => {
  const ok = { decision: 'approved', reasoning: 'VAT is due on receipt of the advance.', proposedEntry: '', citations: [{ sourceId: 's1', pages: '12-13', section: 'VAT Act s. 5(1)', note: '' }] };
  it('is accepted with reasoning and a citation', () => {
    expect(decisionProblem(ok)).toBeNull();
  });
  it('needs reasoning of at least one sentence', () => {
    expect(decisionProblem({ ...ok, reasoning: 'ok' })).toMatch(/reason/i);
  });
  it('needs at least one citation with source, pages and section', () => {
    expect(decisionProblem({ ...ok, citations: [] })).toMatch(/citation/i);
    expect(decisionProblem({ ...ok, citations: [{ ...ok.citations[0]!, pages: '' }] })).toMatch(/page/i);
    expect(decisionProblem({ ...ok, citations: [{ ...ok.citations[0]!, section: ' ' }] })).toMatch(/section/i);
    expect(decisionProblem({ ...ok, citations: [{ ...ok.citations[0]!, sourceId: '' }] })).toMatch(/source/i);
    expect(decisionProblem({ ...ok, citations: [{ ...ok.citations[0]!, note: 'x'.repeat(301) }] })).toMatch(/300/);
  });
  it('not approved needs the entry it should be', () => {
    expect(decisionProblem({ ...ok, decision: 'not_approved' })).toMatch(/should/i);
    expect(decisionProblem({ ...ok, decision: 'not_approved', proposedEntry: 'Dr 2410 50,000 / Cr 1300 50,000' })).toBeNull();
  });
  it('is approved or not approved, nothing else', () => {
    expect(decisionProblem({ ...ok, decision: 'maybe' })).toMatch(/approve/i);
  });
});

describe('expert account set-up', () => {
  const ok = {
    fullName: 'Nimal Perera',
    mobile: '+94 77 123 4567',
    password: 'a-good-password-1',
    password2: 'a-good-password-1',
    declaration: true,
    qualifications: [{ kind: 'ca_sri_lanka', title: 'ACA', institution: '', year: 2015, membershipNo: '1234' }],
  };
  it('is accepted when complete', () => {
    expect(expertSetupProblem(ok)).toBeNull();
  });
  it('needs a name, a mobile number, a matching password, a qualification and the declaration', () => {
    expect(expertSetupProblem({ ...ok, fullName: ' ' })).toMatch(/name/i);
    expect(expertSetupProblem({ ...ok, mobile: 'abc' })).toMatch(/mobile/i);
    expect(expertSetupProblem({ ...ok, password2: 'other-password-1' })).toMatch(/match/i);
    expect(expertSetupProblem({ ...ok, password: 'short', password2: 'short' })).toMatch(/12/);
    expect(expertSetupProblem({ ...ok, qualifications: [] })).toMatch(/qualification/i);
    expect(expertSetupProblem({ ...ok, declaration: false })).toMatch(/declaration/i);
    expect(expertSetupProblem({ ...ok, qualifications: [{ ...ok.qualifications[0]!, kind: 'wizard' }] })).toMatch(/type/i);
  });
});

describe('the golden companies to review', () => {
  const review = loadGoldenReview(path.resolve(__dirname, '../golden'));
  it('has all 12 companies and all 336 events, each with its fingerprint', () => {
    expect(review).toHaveLength(12);
    const events = review.flatMap((c) => c.events);
    expect(events).toHaveLength(336);
    for (const c of review) expect(new Set(c.events.map((e) => e.fingerprint)).size).toBe(c.events.length);
  });
  it('gives the financial year as readable dates', () => {
    expect(review.find((c) => c.code === 'GC-001')!.financialYear).toBe('2026-04-01 to 2027-03-31');
  });
  it('carries what an expert reads: summary, inputs, entry with account names, CA questions', () => {
    const gc1 = review.find((c) => c.code === 'GC-001')!;
    const e1 = gc1.events.find((e) => e.id === 'E01')!;
    expect(e1.summary).toMatch(/Opening balances/);
    expect(e1.journal[0]).toMatchObject({ account: '1000', accountName: 'Cash on Hand', debit: 1000000 });
    expect(gc1.caQuestions.length).toBeGreaterThan(0);
    expect(gc1.keyVersion).toBe(1);
  });
});
