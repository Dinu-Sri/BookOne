/** Money as the shop shows it: BookOne's amounts are decimal strings; the shop never works out a price itself. */
export function formatMoney(amount: string | number | null | undefined, currency = 'LKR'): string {
  const n = typeof amount === 'number' ? amount : Number(amount ?? '');
  if (!Number.isFinite(n)) return '';
  const text = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${currency} ${text}`;
}

/** Exact cents of a money string, for adding cart lines without floating point. */
export function cents(amount: string | null | undefined): number {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec((amount ?? '').trim());
  if (!m) return 0;
  const value = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -value : value;
}

export function fromCents(c: number): string {
  const sign = c < 0 ? '-' : '';
  const abs = Math.abs(c);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
