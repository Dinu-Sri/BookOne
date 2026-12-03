import { describe, expect, it } from 'vitest';
import { compareJournal, compareStock, expectedLedger, expectedTrialBalance } from '../src/golden/compare';
import { loadGolden } from '../src/golden/dsl';
import { replay, type GoldenDriver, type Probe } from '../src/golden/replay';

const line = (account: string, debit: number, credit: number, party: string | null = null, date = '2026-04-01') => ({ date, account, party, debit, credit });

describe('comparing one event', () => {
  it('lines may be split, but account, party, date and cents must agree', () => {
    const expected = [line('1300', 1180, 0, 'CUS-001'), line('4000', 0, 1000), line('2200', 0, 180)];
    expect(compareJournal(expected, [line('1300', 1000, 0, 'CUS-001'), line('1300', 180, 0, 'CUS-001'), line('4000', 0, 1000), line('2200', 0, 180)])).toEqual([]);
    expect(compareJournal(expected, [line('1300', 1180, 0, 'CUS-002'), line('4000', 0, 1000), line('2200', 0, 180)])).toHaveLength(2);
    expect(compareJournal(expected, [line('1300', 1181, 0, 'CUS-001'), line('4000', 0, 1001), line('2200', 0, 180)])).toHaveLength(2);
    expect(compareJournal(expected, expected.map((l) => ({ ...l, date: '2026-04-02' })))).toHaveLength(6);
    expect(compareJournal(expected, [])).toHaveLength(3);
  });

  it('one sale paid in cash and by card may be a sale and a transfer, but each account must end at the same amount', () => {
    const expected = [line('1000', 600, 0), line('1200', 400, 0), line('4000', 0, 1000)];
    const twoSteps = [line('1000', 1000, 0), line('4000', 0, 1000), line('1200', 400, 0), line('1000', 0, 400)];
    expect(compareJournal(expected, twoSteps)).toEqual([]);
    expect(compareJournal(expected, twoSteps.slice(0, 2))).toHaveLength(2);
  });

  it('a party is checked only where the key names one', () => {
    expect(compareJournal([line('6500', 5, 0), line('1000', 0, 5)], [line('6500', 5, 0, 'SUP-004'), line('1000', 0, 5)])).toEqual([]);
  });

  it('stock: quantity and value per product, place and unit cost', () => {
    const expected = [{ product: 'LED', location: 'COL', qty: -100, unitCost: 250, value: -25000 }];
    expect(compareStock(expected, [{ product: 'LED', location: 'COL', qty: -100, value: -25000 }])).toEqual([]);
    expect(compareStock(expected, [{ product: 'LED', location: 'KDY', qty: -100, value: -25000 }])).toHaveLength(4);
    expect(compareStock(expected, [{ product: 'LED', location: 'COL', qty: -100, value: -24999 }])).toHaveLength(1);
  });
});

describe('the answer keys agree with themselves', () => {
  it.each(['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012'])('GC-%s: the trial balances are the sum of the entries', (n) => {
    const golden = loadGolden(`GC-${n}`);
    for (const date of Object.keys(golden.expected.snapshots)) expect(expectedTrialBalance(golden, date, new Set())).toEqual(expectedLedger(golden, date, new Set()));
  });
});

describe('replay', () => {
  const golden = loadGolden('GC-002');
  /** A perfect system: it posts exactly what the key says, unless told otherwise. */
  const perfect = (over: Partial<Record<string, 'refuse' | 'post' | 'wrong'>> = {}) => {
    let journal: ReturnType<typeof line>[] = [];
    const driver: GoldenDriver = {
      perform: async (event) => {
        const key = golden.expected.events.find((e) => e.id === event.id)!;
        const ask = over[event.id];
        if (ask === 'refuse' || (!ask && event.expect.outcome === 'rejected')) return { status: 'refused', reason: 'This month is closed.' };
        journal = (key.journal ?? []).map((l) => ({ ...l, debit: ask === 'wrong' ? l.debit + 1 : l.debit }));
        if (ask === 'post') journal = [line('1000', 1, 0), line('3000', 0, 1)];
        return { status: 'done' };
      },
    };
    const probe: Probe = { take: async () => { const j = journal; journal = []; return { journal: j, stock: [] }; }, snapshot: async () => [] };
    return { driver, probe };
  };
  const run = (over?: Parameters<typeof perfect>[0], gaps: Parameters<typeof replay>[0]['gaps'] = [], after = {}) => replay({ golden, ...perfect(over), gaps, after, today: '2026-06-01' });

  it('a perfect system passes every event, and the report says the key is a draft', async () => {
    const report = await run();
    expect(report.failures).toEqual([]);
    expect(report).toMatchObject({ code: 'GC-002', key: 'draft', events: 23, passed: 23, knownGaps: 0, openGaps: 0, waiting: 0 });
  });

  it('a wrong amount, a missing refusal and an unexpected refusal fail', async () => {
    expect((await run({ S02: 'wrong' })).failures).toEqual([expect.stringMatching(/^GC-002 S02: 2026-04-03 1100 debit/)]);
    expect((await run({ S21: 'post' })).failures).toEqual([expect.stringMatching(/S21: .*should have been refused/)]);
    expect((await run({ S02: 'refuse' })).failures).toEqual([expect.stringMatching(/S02: refused: This month is closed/)]);
  });

  it('a refusal for another reason does not count', async () => {
    const { driver, probe } = perfect();
    const other: GoldenDriver = { perform: async (e) => (e.id === 'S21' ? { status: 'refused', reason: 'Validation error' } : driver.perform(e)) };
    expect((await replay({ golden, driver: other, probe, gaps: [], after: {}, today: '2026-06-01' })).failures).toEqual([expect.stringMatching(/S21: refused for another reason: Validation error/)]);
  });

  it('a difference made right by hand counts as a difference, and must still give the right books', async () => {
    const gap = { code: 'GC-002', events: ['S02'], text: 'x', waiver: null, byHand: true };
    expect(await run({}, [gap])).toMatchObject({ failures: [], openGaps: 1, passed: 22 });
    expect((await run({ S02: 'wrong' }, [gap])).failures).toEqual([expect.stringMatching(/S02: 2026-04-03 1100 debit/)]);
  });

  it('a listed gap counts as known only with a waiver that has not expired, and fails when it has closed', async () => {
    const gap = { code: 'GC-002', events: ['S02'], text: 'x', waiver: null as { id: string; expires: string } | null };
    expect(await run({ S02: 'refuse' }, [gap])).toMatchObject({ failures: [], openGaps: 1, knownGaps: 0, passed: 22 });
    const waived = { ...gap, waiver: { id: 'CGW-0009', expires: '2999-01-01' } };
    expect(await run({ S02: 'refuse' }, [waived])).toMatchObject({ failures: [], openGaps: 0, knownGaps: 1 });
    expect((await run({ S02: 'refuse' }, [{ ...waived, waiver: { id: 'CGW-0009', expires: '2026-01-01' } }])).failures).toEqual([expect.stringMatching(/CGW-0009 has expired/)]);
    expect((await run({}, [gap])).failures).toEqual([expect.stringMatching(/S02: passes now\. Take it off the list/)]);
  });

  it('an event with a missing module, or after one, waits and is not performed', async () => {
    expect(await run({ S02: 'wrong' }, [], { S02: 'E99 waits' })).toMatchObject({ failures: [], waiting: 1, passed: 22 });
  });
});
