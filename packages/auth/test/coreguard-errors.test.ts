import { describe, expect, it } from 'vitest';
import {
  COREGUARD_GENERIC_MESSAGE,
  COREGUARD_USER_MESSAGES,
  coreguardErrorInfo,
} from '../../../apps/web/src/lib/coreguard-error-map';

// CoreGuard error contract (guide §4.4): users see plain messages, never SQL.
describe('CoreGuard error messages', () => {
  it('maps every guard code to the message in the guide', () => {
    expect(COREGUARD_USER_MESSAGES).toEqual({
      G01: "This entry doesn't balance, so nothing was saved.",
      G02: 'An amount, date or side in this entry is not valid, so nothing was saved.',
      G03: "This entry refers to an account or contact that can't be used here.",
      G04: "Posted entries can't be changed. Post a reversal instead.",
      G05: 'This month is closed. Reopen it (with a reason) or use an open date.',
      G06: 'An amount, date or side in this entry is not valid, so nothing was saved.',
      G07: 'This entry could not be saved completely, so nothing was saved. Please try again.',
      G09: 'This entry could not be saved completely, so nothing was saved. Please try again.',
      G10: 'Choose the customer, supplier or staff member for this entry.',
      G11: 'This payment is from a different party than the invoice. Record it as a third-party payment with a reason and reference.',
      G12: 'Expert review records are permanent. Add a new decision instead.',
      G13: "This cheque can't change that way. A cheque is deposited on or after its date, returned only after a deposit, and a returned or cancelled cheque stays as it is.",
      G14: 'This location is being counted. Sales, receipts, transfers and adjustments there wait until counting finishes.',
      G15: "A stocktake can't change that way. Counts and expected quantities stay as they were entered, and a closed or cancelled stocktake stays as it is.",
      G16: 'Tax kept from a payment stays as it was recorded, and a month paid to the IRD stays paid. To correct a payment, undo it and pay again.',
      G17: "An asset's depreciation and disposals stay as they were posted, and its cost and life stay fixed once it has them. Record a correction as a new entry.",
      G18: "An asset's history, label codes and signatures are kept as recorded, and an asset at a location of a brand belongs to that brand. Move it to change where it is.",
      G19: "A verification round stays as it was approved or cancelled. Results are entered while it is counted, decisions in review, and it closes when every difference is decided and its write-offs and moves are done.",
      G20: "A VAT claim on a shared or exempt cost stays as it was posted, at the share its ratio gives. Undo the purchase and enter it again to change it.",
      G21: "Deferred revenue stays as it was scheduled and released. To correct it, issue a credit note or undo the newest release.",
      G22: "Loyalty points stay as they were recorded. Points are used once, only from the customer's own points, and expire on or after their date. Correct them with an adjustment.",
      G26: "This company is read-only or suspended, so nothing can be posted in it. Pay BookOne's open invoice or contact BookOne support to make it active again.",
      G27: "This is not allowed for a partner or a support ticket now. If your access to this company has ended, ask the company to give it again.",
      G28: "This order, listing or fee of the marketplace cannot change like this now. Reload the page to see where it stands.",
      G29: "A tax invoice keeps the number and the date it was issued with. To correct it, credit it and post a new one.",
      G30: "A tax invoice can list only goods and services that carry VAT. Take the exempt items off and sell them on a separate commercial invoice.",
      G32: 'A department goes on income and expense lines only. It must be one of this company\'s departments in use, and it stays on the entry once posted.',
      G33: 'Moving between departments keeps the same account, location and brand. Take out and put back the same amount on one income or expense account.',
      G34: "A foreign currency invoice or bill keeps its rate and is paid in its own currency. Enter the payment in Receive payments or Pay vendors, or undo it and enter it again.",
      G31: 'A journal entry cannot use this account, because BookOne keeps it from your documents, stock or registers. Choose another account.',
      G25: "A website stays on its brand, its channel and its addresses, and an order keeps the price quote it was placed at. A channel of a brand sells from that brand's locations; choose its brand before its first order.",
      G23: "This payout stays as it was posted. Undo it and enter it again, or reload the page to see where it stands.",
      G24: "The AI's record stays as it happened: messages and steps are kept as written, a finished run as it finished, and each AI role uses only models approved for it. The AI only suggests: a person confirms each of its suggestions.",
    });
    expect(COREGUARD_GENERIC_MESSAGE).toBe(
      'Nothing was saved because the books would have become inconsistent. The error has been logged.',
    );
  });

  it('recognises a guard error and keeps the original for the log only', () => {
    const err = Object.assign(new Error('COREGUARD G05: period 2026-01 is locked'), { code: '23514' });
    const info = coreguardErrorInfo(err);
    expect(info?.code).toBe('G05');
    expect(info?.userMessage).toBe(COREGUARD_USER_MESSAGES.G05);
    expect(info?.original).toContain('period 2026-01 is locked');
    expect(info?.userMessage).not.toMatch(/COREGUARD|period_locks|SQL/);
  });

  it('finds the guard error in a wrapped cause (drizzle wraps driver errors)', () => {
    const cause = new Error('COREGUARD G01: journal entry x does not balance (difference 0.01, 1 debit lines, 1 credit lines, 0 invalid lines)');
    const wrapped = new Error('Failed query: insert into "journal_lines" ...', { cause });
    expect(coreguardErrorInfo(wrapped)?.code).toBe('G01');
  });

  it('uses the generic message for unknown CoreGuard codes and CoreGuard unique indexes', () => {
    expect(coreguardErrorInfo(new Error('COREGUARD G99: something new'))?.userMessage).toBe(COREGUARD_GENERIC_MESSAGE);
    expect(coreguardErrorInfo(new Error('COREGUARD: something else'))?.userMessage).toBe(COREGUARD_GENERIC_MESSAGE);
    expect(
      coreguardErrorInfo(new Error('duplicate key value violates unique constraint "cg_one_live_entry_per_tx"'))?.code,
    ).toBe('INDEX');
  });

  it('says what to do about a missing or reused form key', () => {
    expect(coreguardErrorInfo(new Error('COREGUARD: operation key required (16-80 characters)'))?.userMessage).toContain('Reload the page');
    expect(coreguardErrorInfo(new Error('COREGUARD: operation key abc reused with different contents'))?.userMessage).toContain('already saved');
  });

  it('leaves other errors alone', () => {
    expect(coreguardErrorInfo(new Error('SKU already exists.'))).toBeNull();
    expect(coreguardErrorInfo(new Error('duplicate key value violates unique constraint "accounts_code_uidx"'))).toBeNull();
  });
});
