/** General journal (roadmap item 18, S4): the checks a journal entry must pass before it reaches the books. No database here. */

import { departmentFromForm } from '@/lib/department-words';

export type JournalEntryLine = { accountId: string; debit: string; credit: string; note?: string; /** An id, 'none' or empty (lib/department-words.ts). */ department?: string };
export type JournalEntryInput = { date: string; reason: string; reference?: string; brandId?: string | null; lines: JournalEntryLine[] };
export type JournalPostingLine = { accountId: string; side: 'debit' | 'credit'; amount: string; memo?: string; departmentId?: string };

export const MAX_JOURNAL_LINES = 50;

/** Cents of an amount typed by a person: up to 2 decimals, thousands commas allowed, blank is zero. Null when it is not an amount. */
export function journalCents(raw: string): bigint | null {
  const text = raw.trim();
  if (!text) return 0n;
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(text)) return null;
  const [whole, part = ''] = text.replace(/,/g, '').split('.');
  if (whole!.replace(/^0+/, '').length > 13) return null;
  return BigInt(whole!) * 100n + BigInt(part.padEnd(2, '0') || '0');
}

export const centsText = (cents: bigint): string => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;

export function journalTotals(lines: JournalEntryLine[]): { debit: bigint; credit: bigint } {
  return lines.reduce((sum, l) => ({ debit: sum.debit + (journalCents(l.debit) ?? 0n), credit: sum.credit + (journalCents(l.credit) ?? 0n) }), { debit: 0n, credit: 0n });
}

/** The lines to post, or the first thing to fix. Lines without an account and an amount are left out. */
export function journalPostingLines(lines: JournalEntryLine[]): { ok: true; lines: JournalPostingLine[] } | { ok: false; error: string } {
  const out: JournalPostingLine[] = [];
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1}`;
    const debit = journalCents(line.debit);
    const credit = journalCents(line.credit);
    if (debit === null || credit === null) return { ok: false, error: `${at}: enter the amount as a number with up to two decimals.` };
    if (!line.accountId && !debit && !credit) continue;
    if (!line.accountId) return { ok: false, error: `${at}: choose an account.` };
    if (debit && credit) return { ok: false, error: `${at}: enter a debit or a credit, not both.` };
    if (!debit && !credit) return { ok: false, error: `${at}: enter an amount.` };
    const { departmentId } = departmentFromForm(line.department);
    out.push({ accountId: line.accountId, side: debit ? 'debit' : 'credit', amount: centsText(debit || credit), memo: line.note?.trim().slice(0, 500) || undefined, ...(departmentId ? { departmentId } : {}) });
  }
  if (out.length < 2) return { ok: false, error: 'A journal entry needs at least two lines.' };
  if (out.length > MAX_JOURNAL_LINES) return { ok: false, error: `A journal entry can have up to ${MAX_JOURNAL_LINES} lines.` };
  if (new Set(out.map((l) => l.accountId)).size < 2) return { ok: false, error: 'Use at least two different accounts.' };
  const { debit, credit } = journalTotals(lines);
  if (debit !== credit) return { ok: false, error: `Debits ${centsText(debit)} and credits ${centsText(credit)} are not equal.` };
  return { ok: true, lines: out };
}

/** Why BookOne keeps an account itself (coreguard.general_journal_refusal, guard G31), and where to make the entry instead. */
export const JOURNAL_REFUSALS: Record<string, string> = {
  group: 'is a heading. Choose an account under it.',
  inactive: 'is not in use.',
  money: 'holds money. Record it in Simple Entry, or as a payment.',
  customers: 'is kept by invoices and customer payments. Use a sales return or a payment.',
  suppliers: 'is kept by bills and supplier payments. Use a purchase return or a payment.',
  advances: 'is kept by Advances.',
  stock: 'is kept by stock. Use a stock adjustment or a stocktake.',
  vat: 'is kept by invoices and bills with VAT.',
  deposits: 'is kept by customer deposits.',
  assets: 'is kept by the fixed asset register.',
  withholding: 'is kept by withholding tax on supplier payments.',
  loyalty: 'is kept by loyalty points.',
};
