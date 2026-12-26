/**
 * Reading the report of a payment gateway or courier (docs/ECOMMERCE_SETTLEMENT_DESIGN.md 6, decision 2: no fixed formats; the person says
 * which column is which, once, and the channel remembers it). Pure: rows of text in, matched and unmatched lines out. Amounts are cents.
 */
export type ReportProfile = { reference: string; amount: string; fee: string | null };
export type ReportRow = { row: number; reference: string; amount: number; fee: number };
export type ReportItem = { transactionId: string; reference: string; order: string | null; amount: number; kind: 'charge' | 'refund' | 'chargeback' | 'cod' };
export type ReportMatch = { row: ReportRow; item: ReportItem | null; problem: string | null };

/** "Rs 1,234.50", "(500.00)" and "-500" in cents; null when it is not an amount. */
export function reportCents(value: unknown): number | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const negative = /^\(.*\)$/.test(raw) || /^[^\d]*-/.test(raw) || /-$/.test(raw);
  const text = raw.replace(/^\(|\)$/g, '').replace(/lkr|rs\.?/gi, '').replace(/[,\s+-]/g, '');
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Math.abs(cents / 100 - Number(text)) > 0.0001 ? null : negative ? -cents : cents;
}

const plain = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The heading row is the first with at least two filled cells. */
export function reportTable(matrix: readonly (readonly unknown[])[]): { heads: string[]; rows: { row: number; cells: string[] }[] } | null {
  const at = matrix.findIndex((r) => r.filter((c) => String(c ?? '').trim()).length >= 2);
  if (at < 0) return null;
  const heads = matrix[at]!.map((c, i) => String(c ?? '').trim() || `Column ${i + 1}`);
  const rows = matrix.slice(at + 1).map((r, i) => ({ row: at + i + 2, cells: heads.map((_, c) => String(r[c] ?? '').trim()) })).filter((r) => r.cells.some(Boolean));
  return { heads, rows };
}

const GUESS = { reference: /order|invoice|reference|\bref\b|tracking|waybill/i, amount: /^(gross|amount|cod|collected|payment)|amount/i, fee: /fee|commission|charge|deduct/i };

/** The saved columns when the report still has them, otherwise a guess from the headings. */
export function reportColumns(heads: readonly string[], saved: ReportProfile | null): ReportProfile {
  if (saved && heads.includes(saved.reference) && heads.includes(saved.amount) && (saved.fee === null || heads.includes(saved.fee))) return saved;
  const fee = heads.find((h) => GUESS.fee.test(h)) ?? null;
  const amount = heads.find((h) => GUESS.amount.test(h) && h !== fee && !/net|balance/i.test(h));
  return { reference: heads.find((h) => GUESS.reference.test(h)) ?? '', amount: amount ?? '', fee };
}

export function readReport(table: { heads: string[]; rows: { row: number; cells: string[] }[] }, columns: ReportProfile): { rows: ReportRow[]; skipped: number[] } {
  const [r, a, f] = [columns.reference, columns.amount, columns.fee].map((h) => (h ? table.heads.indexOf(h) : -1)) as [number, number, number];
  const rows: ReportRow[] = [];
  const skipped: number[] = [];
  for (const line of table.rows) {
    const amount = a < 0 ? null : reportCents(line.cells[a]);
    const reference = r < 0 ? '' : line.cells[r]!;
    // A total under the list has an amount but no order.
    if (amount === null || amount === 0 || !reference || /^(grand |sub ?)?total/i.test(reference)) {
      skipped.push(line.row);
      continue;
    }
    rows.push({ row: line.row, reference, amount, fee: f < 0 ? 0 : Math.abs(reportCents(line.cells[f]) ?? 0) });
  }
  return { rows, skipped };
}

/** Each row to one open item: the order or invoice number must agree, and the amount to the cent. An item is used once. */
export function matchReport(rows: readonly ReportRow[], items: readonly ReportItem[]): ReportMatch[] {
  const used = new Set<string>();
  return rows.map((row) => {
    const key = plain(row.reference);
    const named = items.filter((i) => !used.has(i.transactionId) && (plain(i.reference) === key || (i.order ?? '').split(',').some((o) => plain(o) === key)) && (i.kind === 'charge' || i.kind === 'cod') === row.amount > 0);
    const item = named.find((i) => i.amount === Math.abs(row.amount)) ?? null;
    if (item) used.add(item.transactionId);
    return { row, item, problem: item ? null : named.length ? 'amount' : row.amount < 0 ? 'refund' : 'order' };
  });
}
