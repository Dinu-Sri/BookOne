import { describe, expect, it } from 'vitest';
import { openingInBooksProblem } from '../../../apps/web/src/lib/assets';

/** "Already in the opening balances" only when the books hold it (staging v2.64.2: assets registered this way with no opening balances, CG-F01/F02 critical). */
describe('registering an asset that is already in the opening balances', () => {
  const cost = { code: '1520', notInRegister: 12_750_000 };
  const acc = { code: '1530', notInRegister: 2_350_000 };

  it('accepts it when the books hold its cost and depreciation', () => {
    expect(openingInBooksProblem({ cost: 12_750_000, accumulated: 2_350_000, costAccount: cost, accumulatedAccount: acc })).toBeNull();
  });

  it('refuses it when the cost account holds less than its cost', () => {
    const problem = openingInBooksProblem({ cost: 12_750_000, accumulated: 0, costAccount: { code: '1520', notInRegister: 0 } });
    expect(problem).toContain('account 1520');
    expect(problem).toContain('LKR 0.00');
    expect(problem).toContain('No: post it against equity');
  });

  it('refuses it when the depreciation account holds less than its depreciation to date', () => {
    const problem = openingInBooksProblem({ cost: 12_750_000, accumulated: 2_350_000, costAccount: cost, accumulatedAccount: { code: '1530', notInRegister: 1_000_000 } });
    expect(problem).toContain('account 1530');
  });

  it('counts in cents, and a negative room reads as nothing', () => {
    expect(openingInBooksProblem({ cost: 100.004, accumulated: 0, costAccount: { code: '1500', notInRegister: 100 } })).toBeNull();
    expect(openingInBooksProblem({ cost: 0.01, accumulated: 0, costAccount: { code: '1500', notInRegister: -5 } })).toContain('LKR 0.00');
  });
});
