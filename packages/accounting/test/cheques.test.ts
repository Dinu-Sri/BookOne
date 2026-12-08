import { describe, expect, it } from 'vitest';
import { CHEQUE_MOVES, chequeDishonourPosting, chequeMoveProblem, customerDebitNotePosting } from '../src';

/** Rule HW-03 (golden GC-010): post-dated cheques, dishonour, recharge of the bank fee. */
describe('cheque dishonour posting', () => {
  it('puts the cheque back on the customer and takes it out of the bank (GC-010 E12)', () => {
    const r = chequeDishonourPosting({ amount: 864_940, bankAccountCode: '1100', chequeNumber: '456789' });
    expect(r.lines).toEqual([
      { accountCode: '1300', side: 'debit', amount: 864_940, memo: 'Cheque 456789 dishonoured' },
      { accountCode: '1100', side: 'credit', amount: 864_940, memo: 'Cheque 456789 dishonoured' },
    ]);
  });

  it('adds the bank fee as a bank charge when there is one', () => {
    const r = chequeDishonourPosting({ amount: 1000, bankAccountCode: '1110', chequeNumber: '1', bankFee: 750 });
    expect(r.feeLines).toEqual([
      { accountCode: '6600', side: 'debit', amount: 750, memo: 'Bank charge for returned cheque 1' },
      { accountCode: '1110', side: 'credit', amount: 750, memo: 'Bank charge for returned cheque 1' },
    ]);
  });

  it('has no fee lines without a fee', () => {
    expect(chequeDishonourPosting({ amount: 10, bankAccountCode: '1100', chequeNumber: '2' }).feeLines).toEqual([]);
  });

  it('refuses an amount of nothing, a negative fee and more than two decimals', () => {
    expect(() => chequeDishonourPosting({ amount: 0, bankAccountCode: '1100', chequeNumber: '1' })).toThrow(/more than 0/);
    expect(() => chequeDishonourPosting({ amount: 10, bankAccountCode: '1100', chequeNumber: '1', bankFee: -1 })).toThrow(/fee/);
    expect(() => chequeDishonourPosting({ amount: 10.005, bankAccountCode: '1100', chequeNumber: '1' })).toThrow(/two decimals/);
  });

  it('refuses a dishonour to the customer control account itself', () => {
    expect(() => chequeDishonourPosting({ amount: 10, bankAccountCode: '1300', chequeNumber: '1' })).toThrow(/bank/);
  });
});

describe('customer debit note posting', () => {
  it('charges the customer and credits the income account, no VAT (GC-010 E13b)', () => {
    const r = customerDebitNotePosting({ amount: 750, incomeAccountCode: '4300', memo: 'Recharge returned-cheque fee' });
    expect(r.lines).toEqual([
      { accountCode: '1300', side: 'debit', amount: 750, memo: 'Recharge returned-cheque fee' },
      { accountCode: '4300', side: 'credit', amount: 750, memo: 'Recharge returned-cheque fee' },
    ]);
  });

  it('refuses nothing, the control account and a non-income account', () => {
    expect(() => customerDebitNotePosting({ amount: 0, incomeAccountCode: '4300' })).toThrow(/more than 0/);
    expect(() => customerDebitNotePosting({ amount: 5, incomeAccountCode: '1300' })).toThrow(/income/);
    expect(() => customerDebitNotePosting({ amount: 5, incomeAccountCode: '6600' })).toThrow(/income/);
  });
});

describe('cheque status moves (guard G13 says the same in the database)', () => {
  it('allows only pending → deposited, pending → cancelled and deposited → dishonoured', () => {
    expect(CHEQUE_MOVES).toEqual({ pending: ['deposited', 'cancelled'], deposited: ['dishonoured'], dishonoured: [], cancelled: [] });
    expect(chequeMoveProblem('pending', 'deposited')).toBeNull();
    expect(chequeMoveProblem('deposited', 'dishonoured')).toBeNull();
    expect(chequeMoveProblem('pending', 'dishonoured')).toMatch(/deposited first/);
    expect(chequeMoveProblem('dishonoured', 'deposited')).toMatch(/final/);
    expect(chequeMoveProblem('cancelled', 'pending')).toMatch(/final/);
    expect(chequeMoveProblem('deposited', 'cancelled')).toMatch(/returned/);
  });

  it('refuses a deposit before the date on the cheque', () => {
    expect(chequeMoveProblem('pending', 'deposited', { chequeDate: '2026-05-10', on: '2026-05-09' })).toMatch(/10 May 2026|2026-05-10/);
    expect(chequeMoveProblem('pending', 'deposited', { chequeDate: '2026-05-10', on: '2026-05-10' })).toBeNull();
  });
});
