import type { PostingLine } from './document-posting';

/**
 * Cheques received from customers (rule HW-03, docs/CHEQUE_MANAGEMENT_DESIGN.md). Pure: the app posts what these return.
 * A post-dated cheque posts nothing until it is deposited; the deposit is an ordinary customer receipt.
 */

export type ChequeStatus = 'pending' | 'deposited' | 'dishonoured' | 'cancelled';

/** The status moves guard G13 allows in the database. */
export const CHEQUE_MOVES: Readonly<Record<ChequeStatus, readonly ChequeStatus[]>> = {
  pending: ['deposited', 'cancelled'],
  deposited: ['dishonoured'],
  dishonoured: [],
  cancelled: [],
};

const CONTROL = '1300';

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d} ${months[(m ?? 1) - 1]} ${y}`;
}

/** Why a cheque cannot move from one status to another, or null when it can. */
export function chequeMoveProblem(from: ChequeStatus, to: ChequeStatus, facts: { chequeDate?: string; on?: string } = {}): string | null {
  if (CHEQUE_MOVES[from].includes(to)) {
    if (to === 'deposited' && facts.chequeDate && facts.on && facts.on < facts.chequeDate) {
      return `This cheque is dated ${longDate(facts.chequeDate)}. The bank does not pay it before that date.`;
    }
    return null;
  }
  if (from === 'dishonoured' || from === 'cancelled') return `This cheque is ${from === 'dishonoured' ? 'returned' : 'cancelled'}; that is final.`;
  if (from === 'pending' && to === 'dishonoured') return 'A cheque is deposited first; only then can the bank return it.';
  if (from === 'deposited' && to === 'cancelled') return 'This cheque is deposited. If the bank sends it back, mark it as returned.';
  return `A ${from} cheque cannot become ${to}.`;
}

function money(amount: number, what: string): number {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error(`The ${what} must be more than 0.`);
  if (Math.round(amount * 100) !== Math.round(amount * 1000) / 10) throw new Error(`The ${what} has more than two decimals.`);
  return Math.round(amount * 100) / 100;
}

/**
 * The bank returned a deposited cheque (GC-010 E12): Dr customer control / Cr the bank it was deposited to.
 * The invoices stay settled by the receipt; the returned-cheque item carries the debt again. An optional bank fee is a bank charge.
 */
export function chequeDishonourPosting(input: {
  amount: number;
  bankAccountCode: string;
  chequeNumber: string;
  bankFee?: number;
  bankChargesAccountCode?: string;
  receivableAccountCode?: string;
}): { amount: number; lines: PostingLine[]; feeLines: PostingLine[] } {
  const amount = money(input.amount, 'cheque amount');
  const receivable = input.receivableAccountCode ?? CONTROL;
  if (!input.bankAccountCode || input.bankAccountCode === receivable) throw new Error('Choose the bank account the cheque was deposited to.');
  const memo = `Cheque ${input.chequeNumber} dishonoured`;
  const lines: PostingLine[] = [
    { accountCode: receivable, side: 'debit', amount, memo },
    { accountCode: input.bankAccountCode, side: 'credit', amount, memo },
  ];
  const feeLines: PostingLine[] = [];
  if (input.bankFee !== undefined && input.bankFee !== 0) {
    if (!(input.bankFee > 0)) throw new Error('The bank fee cannot be less than 0.');
    const fee = money(input.bankFee, 'bank fee');
    const feeMemo = `Bank charge for returned cheque ${input.chequeNumber}`;
    feeLines.push(
      { accountCode: input.bankChargesAccountCode ?? '6600', side: 'debit', amount: fee, memo: feeMemo },
      { accountCode: input.bankAccountCode, side: 'credit', amount: fee, memo: feeMemo },
    );
  }
  return { amount, lines, feeLines };
}

/**
 * A customer debit note (GC-010 E13b): the customer owes a charge, e.g. a returned-cheque fee. Dr customer control / Cr an income
 * account (4xxx). No VAT in version 1 (recovery of a disbursement).
 */
export function customerDebitNotePosting(input: {
  amount: number;
  incomeAccountCode: string;
  memo?: string;
  receivableAccountCode?: string;
  /** A chargeback: the payment gateway took the payment back, so its clearing account (1201 to 1299) is credited, not income. */
  clearing?: boolean;
}): { amount: number; lines: PostingLine[] } {
  const amount = money(input.amount, 'amount');
  if (input.clearing) {
    if (!/^12(0[1-9]|[1-9]\d)$/.test(input.incomeAccountCode)) throw new Error('A chargeback comes off a clearing account, from 1201 to 1299.');
  } else if (!/^4\d{3}/.test(input.incomeAccountCode)) throw new Error('Choose an income account (4xxx) for the charge.');
  const memo = input.memo ?? 'Customer debit note';
  return {
    amount,
    lines: [
      { accountCode: input.receivableAccountCode ?? CONTROL, side: 'debit', amount, memo },
      { accountCode: input.incomeAccountCode, side: 'credit', amount, memo },
    ],
  };
}
