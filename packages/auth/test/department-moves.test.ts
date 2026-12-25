import { describe, expect, it } from 'vitest';
import { afterMove, moveLines } from '../../../apps/web/src/lib/department-moves';

/** The entry a move between departments becomes (roadmap item 14 DP3). */
describe('move between departments', () => {
  it('takes a cost out of one department and puts it into others, to the cent', () => {
    expect(moveLines('sales', [{ department: 'shop', amount: '1,000.10' }, { department: 'none', amount: '0.90' }, { department: '', amount: '' }], 'debit')).toEqual({
      ok: true,
      total: 100100n,
      lines: [
        { side: 'credit', amount: '1001.00', departmentId: 'sales' },
        { side: 'debit', amount: '1000.10', departmentId: 'shop' },
        { side: 'debit', amount: '0.90', departmentId: undefined },
      ],
    });
  });
  it('turns the sides round for income', () => {
    const r = moveLines('none', [{ department: 'shop', amount: '5' }], 'credit');
    expect(r.ok && r.lines).toEqual([{ side: 'debit', amount: '5.00', departmentId: undefined }, { side: 'credit', amount: '5.00', departmentId: 'shop' }]);
  });
  it.each([
    ['', [{ department: 'a', amount: '1' }], /is in now/],
    ['a', [{ department: 'a', amount: '1' }], /another department/],
    ['a', [{ department: 'b', amount: '1' }, { department: 'b', amount: '2' }], /Line 2: this department is already/],
    ['a', [{ department: 'b', amount: '-1' }], /as a number/],
    ['a', [{ department: 'b', amount: '1.005' }], /two decimals/],
    ['a', [{ department: 'b', amount: '0' }], /enter an amount/],
    ['a', [{ department: '', amount: '4' }], /moves to/],
    ['a', [], /Choose a department and an amount/],
  ])('refuses from %s to %j', (from, to, why) => {
    const r = moveLines(from, to, 'debit');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(why);
  });
  it('shows what each department has afterwards', () => {
    const now = [{ department: 'none', cents: 5000 }, { department: 'a', cents: 1000 }];
    expect(afterMove(now, 'none', [{ department: 'a', amount: '20' }, { department: 'b', amount: '5' }, { department: 'c', amount: 'x' }])).toEqual([
      { department: 'none', cents: 5000, after: 2500 },
      { department: 'a', cents: 1000, after: 3000 },
      { department: 'b', cents: 0, after: 500 },
    ]);
  });
});
