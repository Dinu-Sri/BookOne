import { describe, expect, it } from 'vitest';
import { centsText, journalCents, journalPostingLines, type JournalEntryLine } from '../../../apps/web/src/lib/general-journal';
import { JOB_TEMPLATES } from '../src/permissions/templates';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const line = (accountId: string, debit = '', credit = ''): JournalEntryLine => ({ accountId, debit, credit });
const refused = (lines: JournalEntryLine[]) => {
  const r = journalPostingLines(lines);
  return r.ok ? 'accepted' : r.error;
};

describe('general journal checks', () => {
  it('reads amounts to the cent, and nothing that is not an amount', () => {
    for (const [raw, cents] of [['', 0n], ['12', 1200n], ['12.5', 1250n], ['0.01', 1n], ['1,234,567.89', 123456789n], ['9007199254740993.00', null], ['9999999999999.99', 999999999999999n]] as const) expect(journalCents(raw), raw).toBe(cents);
    for (const raw of ['-5', '1.234', '1,2', '12,34.00', '1e3', 'abc', '5 000']) expect(journalCents(raw), raw).toBeNull();
    expect(centsText(5n)).toBe('0.05');
  });

  it('gives the lines to post and leaves out empty ones', () => {
    expect(journalPostingLines([line(A, '0.10'), line(''), line(A, '0.20'), line(B, '', '0.30')])).toEqual({
      ok: true,
      lines: [
        { accountId: A, side: 'debit', amount: '0.10', memo: undefined },
        { accountId: A, side: 'debit', amount: '0.20', memo: undefined },
        { accountId: B, side: 'credit', amount: '0.30', memo: undefined },
      ],
    });
  });

  it('names the first thing to fix', () => {
    expect(refused([line(A, '10')])).toBe('A journal entry needs at least two lines.');
    expect(refused([line(A, '10'), line(B, '', '9.99')])).toBe('Debits 10.00 and credits 9.99 are not equal.');
    expect(refused([line(A, '10', '10'), line(B)])).toBe('Line 1: enter a debit or a credit, not both.');
    expect(refused([line(A, '10'), line(B)])).toBe('Line 2: enter an amount.');
    expect(refused([line('', '10'), line(B, '', '10')])).toBe('Line 1: choose an account.');
    expect(refused([line(A, '10'), line(A, '', '10')])).toBe('Use at least two different accounts.');
    expect(refused([line(A, 'ten'), line(B, '', '10')])).toMatch(/^Line 1: enter the amount/);
  });

  it('owner, admin and accountant may post; other jobs may not', () => {
    const may = JOB_TEMPLATES.filter((t) => t.grants.includes('accounting.journal.write')).map((t) => t.key);
    expect(may).toEqual(['owner', 'admin', 'accountant']);
  });
});
