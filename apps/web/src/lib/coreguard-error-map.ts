/**
 * CoreGuard error contract (guide §4.4). Database guards raise SQLSTATE 23514 with a message starting
 * "COREGUARD Gxx:". Users see the plain message below, never the SQL text. Pure module (no server-only),
 * so it can be unit-tested; `coreguard-errors.ts` adds logging.
 */

export const COREGUARD_GENERIC_MESSAGE =
  'Nothing was saved because the books would have become inconsistent. The error has been logged.';

export const OPERATION_KEY_MESSAGE = 'This form is out of date, so nothing was saved. Reload the page and try again.';
export const OPERATION_REUSED_MESSAGE =
  'This form was already saved with other details. Reload the page and check the saved entry before you try again.';

export const COREGUARD_USER_MESSAGES: Readonly<Record<string, string>> = {
  G01: "This entry doesn't balance, so nothing was saved.",
  G02: 'An amount, date or side in this entry is not valid, so nothing was saved.',
  G03: "This entry refers to an account or contact that can't be used here.",
  G04: "Posted entries can't be changed. Post a reversal instead.",
  G05: 'This month is closed. Reopen it (with a reason) or use an open date.',
  G06: 'An amount, date or side in this entry is not valid, so nothing was saved.',
  G07: 'This entry could not be saved completely, so nothing was saved. Please try again.',
  G09: 'This entry could not be saved completely, so nothing was saved. Please try again.',
  G10: 'Choose the customer, supplier or staff member for this entry.',
  G12: 'Expert review records are permanent. Add a new decision instead.',
  G13: "This cheque can't change that way. A cheque is deposited on or after its date, returned only after a deposit, and a returned or cancelled cheque stays as it is.",
  G14: 'This location is being counted. Sales, receipts, transfers and adjustments there wait until counting finishes.',
  G15: "A stocktake can't change that way. Counts and expected quantities stay as they were entered, and a closed or cancelled stocktake stays as it is.",
  G16: 'Tax kept from a payment stays as it was recorded, and a month paid to the IRD stays paid. To correct a payment, undo it and pay again.',
  G17: "An asset's depreciation and disposals stay as they were posted, and its cost and life stay fixed once it has them. Record a correction as a new entry.",
  G19: "A verification round stays as it was approved or cancelled. Results are entered while it is counted, decisions in review, and it closes when every difference is decided and its write-offs and moves are done.",
  G20: "A VAT claim on a shared or exempt cost stays as it was posted, at the share its ratio gives. Undo the purchase and enter it again to change it.",
  G21: "Deferred revenue stays as it was scheduled and released. To correct it, issue a credit note or undo the newest release.",
  G22: "Loyalty points stay as they were recorded. Points are used once, only from the customer's own points, and expire on or after their date. Correct them with an adjustment.",
  G23: "This payout stays as it was posted. Undo it and enter it again, or reload the page to see where it stands.",
  G24: "The AI's record stays as it happened: messages and steps are kept as written, a finished run as it finished, and each AI role uses only models approved for it. The AI only suggests: a person confirms each of its suggestions.",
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
  G18: "An asset's history, label codes and signatures are kept as recorded, and an asset at a location of a brand belongs to that brand. Move it to change where it is.",
  G11: 'This payment is from a different party than the invoice. Record it as a third-party payment with a reason and reference.',
};

/** Unique indexes owned by the CoreGuard migrations (061+). A violation means the books would be inconsistent. */
const COREGUARD_INDEX = /\b(cg_[a-z0-9_]+)\b/;

export type CoreGuardErrorInfo = {
  /** Guard code ("G01"…), "INDEX" for a CoreGuard unique index, or "COREGUARD" when the code is unknown. */
  code: string;
  userMessage: string;
  /** The original database message, for /ops/logs only. */
  original: string;
};

function messageChain(error: unknown): string[] {
  const out: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (current instanceof Error) {
      out.push(current.message);
      current = (current as Error & { cause?: unknown }).cause;
    } else if (typeof current === 'object' && current && 'message' in current) {
      out.push(String((current as { message: unknown }).message));
      current = (current as { cause?: unknown }).cause;
    } else {
      out.push(String(current));
      break;
    }
  }
  return out;
}

/** Recognise a CoreGuard guard or index error anywhere in the error chain; null for any other error. */
export function coreguardErrorInfo(error: unknown): CoreGuardErrorInfo | null {
  for (const message of messageChain(error)) {
    const guard = /COREGUARD\s+(G\d{2})\s*:/.exec(message);
    if (guard) {
      const code = guard[1]!;
      return { code, userMessage: COREGUARD_USER_MESSAGES[code] ?? COREGUARD_GENERIC_MESSAGE, original: message };
    }
    if (/operation key/i.test(message)) {
      const reused = /reused with different contents/.test(message);
      return { code: reused ? 'KEY-REUSED' : 'KEY', userMessage: reused ? OPERATION_REUSED_MESSAGE : OPERATION_KEY_MESSAGE, original: message };
    }
    if (/\bCOREGUARD\b/.test(message)) {
      return { code: 'COREGUARD', userMessage: COREGUARD_GENERIC_MESSAGE, original: message };
    }
    if (/duplicate key value violates unique constraint/i.test(message) && COREGUARD_INDEX.test(message)) {
      return { code: 'INDEX', userMessage: COREGUARD_GENERIC_MESSAGE, original: message };
    }
  }
  return null;
}
