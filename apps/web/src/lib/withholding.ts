/**
 * Withholding tax on supplier payments (docs/WITHHOLDING_TAX_DESIGN.md). Pure rules: no database.
 * Rates and thresholds are company data set per supplier, never constants here.
 */

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const money = (n: number) =>
  n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ratePercent(rateBp: number): string {
  return String(rateBp / 100);
}

/**
 * Tax to keep from this payment. The month's full amounts (earlier payments + this one) above the threshold carry
 * tax at the rate; what the month already kept is taken off, so the payment that crosses the threshold catches up.
 */
export function withholdingDue(input: {
  rateBp: number | null;
  threshold: number;
  monthGrossBefore: number;
  monthKeptBefore: number;
  gross: number;
}): number {
  const { rateBp, threshold, monthGrossBefore, monthKeptBefore, gross } = input;
  if (!rateBp || rateBp <= 0 || gross <= 0) return 0;
  const monthGross = round2(monthGrossBefore + gross);
  if (monthGross <= threshold) return 0;
  const due = round2((monthGross * rateBp) / 10_000 - monthKeptBefore);
  return Math.min(Math.max(due, 0), round2(gross));
}

/** Null when the tax kept is right; otherwise what to tell the person. Nothing is posted. */
export function withholdingProblem(input: {
  kind: string | null;
  rateBp: number | null;
  threshold: number;
  due: number;
  kept: number;
}): string | null {
  const due = round2(input.due);
  const kept = round2(input.kept);
  if (due === kept) return null;
  if (due === 0) return `No withholding tax is due on this payment, so keep nothing (LKR ${money(kept)} was entered). Nothing is posted.`;
  const who = input.kind?.trim() || 'this supplier';
  return `Payment to ${who} above LKR ${money(input.threshold)} in the month needs ${ratePercent(input.rateBp ?? 0)} % WHT (LKR ${money(due)}). Nothing is posted.`;
}

/** Tax kept split over the bills of one payment, in proportion to their amounts; the last bill takes the cents. */
export function splitWithholding(kept: number, grosses: number[]): number[] {
  const total = grosses.reduce((s, g) => s + g, 0);
  if (kept <= 0 || total <= 0) return grosses.map(() => 0);
  let left = round2(kept);
  return grosses.map((g, i) => {
    if (i === grosses.length - 1) return round2(left);
    const share = round2((kept * g) / total);
    left = round2(left - share);
    return share;
  });
}

export type WithholdingLine = { role: 'payables' | 'bank' | 'withholding'; side: 'debit' | 'credit'; amount: string };

/** Dr payables in full; Cr bank what is paid; Cr withholding what is kept. */
export function withholdingPaymentLines(input: { gross: number; kept: number }): WithholdingLine[] {
  const gross = round2(input.gross);
  const kept = round2(input.kept);
  const lines: WithholdingLine[] = [
    { role: 'payables', side: 'debit', amount: gross.toFixed(2) },
    { role: 'bank', side: 'credit', amount: round2(gross - kept).toFixed(2) },
  ];
  if (kept > 0) lines.push({ role: 'withholding', side: 'credit', amount: kept.toFixed(2) });
  return lines;
}

export function certificateNumber(month: string, seq: number): string {
  return `WHT-${month.replace('-', '')}-${String(seq).padStart(4, '0')}`;
}

/** The IRD wants a month's tax by the 15th of the next month. */
export function remittanceDueDate(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-15`;
}
