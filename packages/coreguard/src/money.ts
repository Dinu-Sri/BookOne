/** bigint cents helpers for check results (numeric columns arrive from PostgreSQL as strings). */

/** Parse a numeric value to cents, rounding half away from zero past 2 decimals. null for NaN/empty. */
export function centsOf(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'string' ? value.trim() : typeof value === 'bigint' ? `${value}` : String(value);
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return null;
  const [, minus, whole, frac = ''] = m;
  let cents = BigInt(whole!) * 100n + BigInt((frac + '00').slice(0, 2));
  if (frac.length > 2 && Number(frac[2]) >= 5) cents += 1n;
  return minus ? -cents : cents;
}

export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  return `${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function lkr(value: unknown): string {
  const c = centsOf(value);
  return c === null ? String(value) : `LKR ${formatCents(c)}`;
}
