/** Fixed assets phase C: verification round rules (docs/ASSETS_MODULE_DESIGN.md section 13.3). Pure, no database. */
import { describe, expect, it } from 'vitest';
import {
  closeProblem,
  decisionsFor,
  defaultDecision,
  handOverProblem,
  isDifference,
  mayApprove,
  nextVerificationDue,
  roundNumber,
  roundSummary,
  statusMoveAllowed,
  verifiedOnClose,
  type VerificationItem,
} from '../../../apps/web/src/lib/asset-verification';

const item = (over: Partial<VerificationItem> = {}): VerificationItem => ({ assetId: 'a', result: null, decision: null, ...over });

describe('decisions a reviewer may take', () => {
  it('follow the result', () => {
    expect(decisionsFor('found', false)).toEqual(['confirmed']);
    expect(decisionsFor('elsewhere', false)).toEqual(['update_location', 'leave']);
    expect(decisionsFor('damaged', false)).toEqual(['under_repair', 'keep_using', 'write_off']);
    expect(decisionsFor('not_found', false)).toEqual(['write_off', 'keep_looking']);
    expect(decisionsFor(null, true)).toEqual(['noted']);
    expect(decisionsFor(null, false)).toEqual([]);
  });

  it('only a found asset is decided without a reviewer', () => {
    expect(defaultDecision('found', false)).toBe('confirmed');
    expect(defaultDecision('elsewhere', false)).toBeNull();
    expect(defaultDecision('not_found', false)).toBeNull();
    expect(defaultDecision(null, true)).toBeNull();
  });

  it('a difference is anything but found, and every unknown tag', () => {
    expect(isDifference(item({ result: 'found' }))).toBe(false);
    expect(isDifference(item({ result: 'elsewhere' }))).toBe(true);
    expect(isDifference(item({ result: 'not_found' }))).toBe(true);
    expect(isDifference(item({ assetId: null, result: null }))).toBe(true);
  });
});

describe('moving a round on', () => {
  it('hands over only when every asset has a result', () => {
    expect(handOverProblem([item({ result: 'found' }), item(), item()])).toBe('2 assets are not counted yet. Count them or mark the rest not found.');
    expect(handOverProblem([item({ result: 'found' }), item()])).toBe('1 asset is not counted yet. Count it or mark the rest not found.');
    expect(handOverProblem([item({ result: 'found' }), item({ assetId: null })])).toBeNull();
    expect(handOverProblem([])).toBe('This round has no assets to count.');
  });

  it('closes only when every difference has a decision allowed for its result', () => {
    const decided = [item({ result: 'found', decision: 'confirmed' }), item({ result: 'not_found', decision: 'write_off' })];
    expect(closeProblem(decided)).toBeNull();
    expect(closeProblem([...decided, item({ result: 'damaged' })])).toBe('1 difference has no decision yet.');
    expect(closeProblem([item({ result: 'found', decision: 'confirmed' }), item()])).toBe('1 asset is not counted yet.');
    expect(closeProblem([item({ result: 'not_found', decision: 'update_location' })])).toBe('A decision does not fit its result. Choose again.');
  });

  it('follows counting, review, closed or cancelled', () => {
    expect(statusMoveAllowed('counting', 'review')).toBe(true);
    expect(statusMoveAllowed('review', 'counting')).toBe(true);
    expect(statusMoveAllowed('review', 'closed')).toBe(true);
    expect(statusMoveAllowed('counting', 'cancelled')).toBe(true);
    expect(statusMoveAllowed('review', 'cancelled')).toBe(true);
    expect(statusMoveAllowed('counting', 'closed')).toBe(false);
    expect(statusMoveAllowed('closed', 'counting')).toBe(false);
    expect(statusMoveAllowed('cancelled', 'counting')).toBe(false);
  });

  it('marks as verified on close what was seen and kept', () => {
    expect(verifiedOnClose('confirmed')).toBe(true);
    expect(verifiedOnClose('update_location')).toBe(true);
    expect(verifiedOnClose('leave')).toBe(true);
    expect(verifiedOnClose('under_repair')).toBe(true);
    expect(verifiedOnClose('keep_using')).toBe(true);
    expect(verifiedOnClose('write_off')).toBe(false);
    expect(verifiedOnClose('keep_looking')).toBe(false);
    expect(verifiedOnClose('noted')).toBe(false);
  });
});

describe('who may approve', () => {
  it('not someone who counted, except the company owner', () => {
    const counted = new Set(['u1', 'u2']);
    expect(mayApprove({ userId: 'u3', countedBy: counted, isOwner: false })).toBe(true);
    expect(mayApprove({ userId: 'u1', countedBy: counted, isOwner: false })).toBe(false);
    expect(mayApprove({ userId: 'u1', countedBy: counted, isOwner: true })).toBe(true);
  });
});

describe('when the next verification is due', () => {
  it('counts months from the last verification, else from when it was acquired', () => {
    expect(nextVerificationDue(null, '2026-03-15', 12)).toBe('2027-03-15');
    expect(nextVerificationDue('2026-11-30', '2020-01-01', 12)).toBe('2027-11-30');
    expect(nextVerificationDue('2026-01-31', '2020-01-01', 1)).toBe('2026-02-28');
    expect(nextVerificationDue('2027-12-31', '2020-01-01', 2)).toBe('2028-02-29');
  });

  it('is never when the company has reminders off', () => {
    expect(nextVerificationDue('2026-01-31', '2020-01-01', 0)).toBeNull();
  });
});

describe('round number and summary', () => {
  it('numbers rounds per year', () => {
    expect(roundNumber(2026, 1)).toBe('AVR-2026-0001');
    expect(roundNumber(2027, 42)).toBe('AVR-2027-0042');
  });

  it('counts results and what closing will post', () => {
    const s = roundSummary([
      item({ result: 'found', decision: 'confirmed' }),
      item({ result: 'found' }),
      item({ result: 'elsewhere', decision: 'update_location' }),
      item({ result: 'damaged' }),
      item({ result: 'not_found', decision: 'write_off' }),
      item({ result: 'not_found', decision: 'keep_looking' }),
      item(),
      item({ assetId: null, decision: 'noted' }),
    ]);
    expect(s).toEqual({ total: 7, found: 2, elsewhere: 1, damaged: 1, notFound: 2, uncounted: 1, unknown: 1, undecided: 1, writeOffs: 1, moves: 1 });
  });
});
