/**
 * A payout of a payment gateway or a courier (docs/ECOMMERCE_SETTLEMENT_DESIGN.md 3 and 4, golden rules EC-01 to EC-04). A web
 * order paid by card or by cash on delivery sits in a clearing account: "the gateway (or the courier) owes us this". The payout
 * empties it into the bank and books the fee and its VAT. A chargeback (the bank took a customer's payment back) is first a debit note
 * for that customer on the clearing account, so here it counts like a refund. All amounts are whole cents. The payout must equal the bank to the cent.
 */

export type SettlementKind = 'gateway' | 'courier';
export type SettlementLineKind = 'charge' | 'refund' | 'chargeback' | 'cod';
/** `amount` is always above zero; the kind says which way it goes. */
export type SettlementLine = { kind: SettlementLineKind; reference: string; amount: number; matched: boolean };

export type SettlementInput = {
  kind: SettlementKind;
  lines: readonly SettlementLine[];
  feeNet: number;
  feeVat: number;
  /** The fee's tax invoice; input VAT is claimed only with it. */
  feeInvoiceNumber: string | null;
  /** What the bank received (below zero: it was taken from the bank). */
  net: number;
};

export type SettlementRole = 'bank' | 'fee' | 'fee_vat' | 'clearing';
export type SettlementPosting = { role: SettlementRole; side: 'debit' | 'credit'; amount: number };
export type SettlementTotals = { charges: number; refunds: number; chargebacks: number; cod: number; clearing: number; net: number };
export type SettlementResult = { ok: true; totals: SettlementTotals; postings: SettlementPosting[] } | { ok: false; error: string };

const lkr = (cents: number) => (cents / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n: number) => Number.isSafeInteger(n);

export function settlementTotals(input: Pick<SettlementInput, 'lines' | 'feeNet' | 'feeVat'>): SettlementTotals {
  const of = (kind: SettlementLineKind) => input.lines.reduce((t, l) => t + (l.kind === kind ? l.amount : 0), 0);
  const [charges, refunds, chargebacks, cod] = [of('charge'), of('refund'), of('chargeback'), of('cod')];
  const clearing = charges + cod - refunds - chargebacks;
  return { charges, refunds, chargebacks, cod, clearing, net: clearing - input.feeNet - input.feeVat };
}

export function settlementPosting(input: SettlementInput): SettlementResult {
  const no = (error: string): SettlementResult => ({ ok: false, error: `${error} Nothing is posted.` });
  if (input.lines.length === 0) return no('Add the orders this payout pays for.');
  if (![input.feeNet, input.feeVat, input.net].every(whole) || input.feeNet < 0 || input.feeVat < 0) return no('Enter amounts with at most two decimals.');
  for (const l of input.lines) {
    if (!whole(l.amount) || l.amount <= 0) return no(`${l.reference} needs an amount above zero.`);
    if (input.kind === 'courier' && l.kind !== 'cod') return no('A courier payout holds cash on delivery only.');
    if (input.kind === 'gateway' && l.kind === 'cod') return no('A gateway payout holds card payments only.');
    if (!l.matched) {
      return no(
        l.kind === 'refund'
          ? `Refund ${lkr(l.amount)} (${l.reference}) on the report has no credit note in BookOne. Record the return first.`
          : l.kind === 'chargeback'
          ? `Chargeback ${lkr(l.amount)} (${l.reference}) is not in BookOne yet. Record it first.`
          : `${l.reference} (${lkr(l.amount)}) is not an open order of this channel in BookOne.`,
      );
    }
  }
  if (input.feeVat > 0 && !input.feeInvoiceNumber?.trim()) return no('VAT on the fee can be claimed only with the number of its tax invoice.');
  if (input.feeVat > input.feeNet) return no('The VAT on the fee is more than the fee.');
  const totals = settlementTotals(input);
  if (totals.net !== input.net) {
    return no(`The lines come to ${lkr(totals.net)}, but the bank received ${lkr(input.net)}. The difference is ${lkr(input.net - totals.net)}.`);
  }
  const both = (role: SettlementRole, debit: number): SettlementPosting[] =>
    debit === 0 ? [] : [{ role, side: debit > 0 ? 'debit' : 'credit', amount: Math.abs(debit) }];
  const postings = [
    ...both('bank', totals.net),
    ...both('fee', input.feeNet),
    ...both('fee_vat', input.feeVat),
    ...both('clearing', -totals.clearing),
  ];
  if (postings.length < 2) return no('This payout moves no money.');
  return { ok: true, totals, postings };
}

/** A fee that is not the agreed share, to say on the screen. The report is the fact: it posts. `rateBp` 300 = 3 %. Null when it fits. */
export function feeWarning(input: { base: number; feeNet: number; rateBp: number | null; lines: number }): string | null {
  if (!input.rateBp || input.base <= 0) return null;
  const expected = Math.round((input.base * input.rateBp) / 10_000);
  if (Math.abs(expected - input.feeNet) <= Math.max(1, input.lines)) return null;
  return `The fee is ${((input.feeNet / input.base) * 100).toFixed(2)} % of the payments. Agreed: ${(input.rateBp / 100).toFixed(2)} %, which is ${lkr(expected)}.`;
}
