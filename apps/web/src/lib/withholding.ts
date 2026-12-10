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

// ── The monthly schedule for the IRD ──

/** One deduction as the schedule needs it; `monthGross` is what the supplier was paid in the month (full bill amounts). */
export type ScheduleDeduction = {
  partyId: string;
  supplier: string;
  tin: string | null;
  nic: string | null;
  address: string | null;
  kind: string | null;
  ratePercent: string;
  certificateNumber: string;
  deductedOn: string;
  monthGross: number;
  amount: number;
  status: 'to_pay' | 'paid' | 'reversed';
};

export type ScheduleLine = {
  partyId: string;
  supplier: string;
  tin: string | null;
  nic: string | null;
  address: string | null;
  kind: string | null;
  ratePercent: string;
  paymentsInMonth: number;
  taxKept: number;
  certificates: string[];
};

export type WithholdingSchedule = {
  month: string;
  dueOn: string;
  lines: ScheduleLine[];
  total: { paymentsInMonth: number; taxKept: number; suppliers: number; certificates: number };
  /** Suppliers with neither TIN nor NIC: the IRD needs one of them. */
  missingId: string[];
};

/** One line per supplier: what they were paid in the month, the tax kept and its certificates. Undone payments are left out. */
export function withholdingSchedule(month: string, deductions: ScheduleDeduction[]): WithholdingSchedule {
  const by = new Map<string, ScheduleLine>();
  for (const d of deductions.filter((x) => x.status !== 'reversed').sort((a, b) => a.certificateNumber.localeCompare(b.certificateNumber))) {
    const line = by.get(d.partyId) ?? {
      partyId: d.partyId,
      supplier: d.supplier,
      tin: d.tin,
      nic: d.nic,
      address: d.address,
      kind: d.kind,
      ratePercent: d.ratePercent,
      paymentsInMonth: 0,
      taxKept: 0,
      certificates: [],
    };
    line.paymentsInMonth = Math.max(line.paymentsInMonth, d.monthGross);
    line.taxKept = round2(line.taxKept + d.amount);
    line.certificates.push(d.certificateNumber);
    by.set(d.partyId, line);
  }
  const lines = [...by.values()].sort((a, b) => a.supplier.localeCompare(b.supplier));
  return {
    month,
    dueOn: remittanceDueDate(month),
    lines,
    total: {
      paymentsInMonth: round2(lines.reduce((t, l) => t + l.paymentsInMonth, 0)),
      taxKept: round2(lines.reduce((t, l) => t + l.taxKept, 0)),
      suppliers: lines.length,
      certificates: lines.reduce((t, l) => t + l.certificates.length, 0),
    },
    missingId: lines.filter((l) => !l.tin && !l.nic).map((l) => l.supplier),
  };
}

const csvCell = (v: string | number | null) => {
  const s = v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The schedule as CSV (CRLF), amounts with 2 decimals and no thousands separators, a total line last. */
export function withholdingScheduleCsv(s: WithholdingSchedule): string {
  const rows: (string | number | null)[][] = [
    ['Month', 'Supplier', 'TIN', 'NIC', 'Address', 'Nature of payment', 'Rate %', 'Payments in month', 'Tax kept', 'Certificates'],
    ...s.lines.map((l) => [s.month, l.supplier, l.tin, l.nic, l.address, l.kind, l.ratePercent, l.paymentsInMonth.toFixed(2), l.taxKept.toFixed(2), l.certificates.join(' ')]),
    [s.month, 'Total', '', '', '', '', '', s.total.paymentsInMonth.toFixed(2), s.total.taxKept.toFixed(2), s.total.certificates],
  ];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
