/** A certificate is only given for a commit whose suites and gate really passed. No database needed. */
import { describe, expect, it } from 'vitest';
import { certificateProblems, goldenSuites, readCertificate, suiteFromVitest } from '../src/lab/certificate';
import { goodCertificate } from './certificate-fixture';

const SHA = 'a'.repeat(40);
const good = goodCertificate(SHA);
const { suites, gate } = good.body;
const vitest = (patch: object) => ({ numTotalTests: 3, numPassedTests: 3, numFailedTests: 0, numPendingTests: 0, success: true, ...patch });

describe('lab suites', () => {
  it('passes only when tests ran, none failed and none was skipped', () => {
    expect(suiteFromVitest('x', vitest({})).outcome).toBe('passed');
    expect(suiteFromVitest('x', vitest({ numPassedTests: 2, numPendingTests: 1 })).outcome).toBe('blocked');
    expect(suiteFromVitest('x', vitest({ numTotalTests: 0, numPassedTests: 0 })).outcome).toBe('blocked');
    expect(suiteFromVitest('x', vitest({ numPassedTests: 2, numFailedTests: 1, success: false })).outcome).toBe('failed');
    expect(suiteFromVitest('x', vitest({ success: false })).outcome).toBe('failed');
    expect(suiteFromVitest('x', null).outcome).toBe('failed');
  });
});

describe('certificate', () => {
  it('is given for a passed build; suites of later steps may be blocked', () => {
    expect(certificateProblems(SHA, suites, gate)).toEqual([]);
    expect(certificateProblems(SHA, [...suites, { name: 'golden', outcome: 'blocked' }], gate)).toEqual([]);
  });
  it('is refused for a failed, blocked or missing required suite', () => {
    const change = (outcome: 'failed' | 'blocked') => suites.map((s) => (s.name === 'guards' ? { ...s, outcome } : s));
    expect(certificateProblems(SHA, change('failed'), gate)).toEqual(['Suite guards failed.']);
    expect(certificateProblems(SHA, change('blocked'), gate)).toEqual(['Suite guards did not run.']);
    expect(certificateProblems(SHA, suites.slice(1), gate)).toEqual(['Suite migrate did not run.']);
    expect(certificateProblems(SHA, [...suites, { name: 'golden', outcome: 'failed' }], gate)).toEqual(['Suite golden failed.']);
  });
  it('is refused without a passed gate for the same commit, or without a commit', () => {
    expect(certificateProblems(SHA, suites, null)).toEqual(['There is no gate report.']);
    expect(certificateProblems(SHA, suites, { ...gate, passed: false })).toEqual(['The gate did not pass.']);
    expect(certificateProblems(SHA, suites, { ...gate, headSha: 'b'.repeat(40) })).toEqual(['The gate report is for another commit.']);
    expect(certificateProblems('dev', suites, { ...gate, headSha: 'dev' })).toEqual(['The commit is not known.']);
  });
  it('is read back only by its own build', () => {
    expect(readCertificate(JSON.stringify(good), SHA).productVersion).toBe('2.39.0');
    expect(() => readCertificate(JSON.stringify(good), 'b'.repeat(40))).toThrow(/is for build aaaaaaa/);
    expect(() => readCertificate(JSON.stringify({ ...good, rulesetHash: '' }), SHA)).toThrow(/incomplete/);
  });
});

describe('the golden suites (guide Step 9)', () => {
  const run = { name: 'golden', outcome: 'passed' as const, passed: 12, failed: 0, skipped: 0 };
  const company = { code: 'GC-001', key: 'draft' as const, passed: 40, knownGaps: 2, openGaps: 0, waiting: 1 };
  const restore = [{ code: 'GC-001', archive: true, sentinel: true }];

  it('pass only without undecided differences, and keep the counts per company', () => {
    expect(goldenSuites(run, { companies: [company], restore })).toMatchObject([
      { name: 'golden', outcome: 'passed', companies: [company] },
      { name: 'restore-agreement', outcome: 'passed', passed: 1 },
    ]);
    expect(goldenSuites(run, { companies: [{ ...company, openGaps: 3 }], restore })[0]).toMatchObject({ outcome: 'blocked', detail: expect.stringContaining('3 events') });
  });

  it('a failed replay or a missing report is never a pass', () => {
    expect(goldenSuites({ ...run, outcome: 'failed' }, { companies: [company], restore: [] }).map((s) => s.outcome)).toEqual(['failed', 'failed']);
    expect(goldenSuites(run, null).map((s) => s.outcome)).toEqual(['blocked', 'blocked']);
    expect(goldenSuites(run, { companies: [company], restore: [{ code: 'GC-001', archive: true, sentinel: false }] })[1]).toMatchObject({ outcome: 'failed' });
  });
});
