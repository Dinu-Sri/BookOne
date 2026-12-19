/**
 * Checks and normal forms for what a partner types (docs/PARTNER_PROGRAMME_DESIGN.md 7.1). A normalised value is what is
 * encrypted and hashed, so "199012345678", "1990 1234 5678" and "199012345678 " match.
 */

/** Sri Lankan NIC: the old 9 digits + V or X, or the new 12 digits. A passport number (letter + 7 digits) is accepted too. */
export function normaliseNic(input: string): string | null {
  const v = input.toUpperCase().replace(/[\s-]/g, '');
  if (/^\d{9}[VX]$/.test(v) || /^\d{12}$/.test(v) || /^[A-Z]\d{7}$/.test(v)) return v;
  return null;
}

/** Business registration number: letters and digits, e.g. PV 12345 → PV12345. */
export function normaliseRegNo(input: string): string | null {
  const v = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return v.length >= 3 && v.length <= 30 ? v : null;
}

/** Bank account number: digits only, 6 to 20. */
export function normaliseAccountNo(input: string): string | null {
  const v = input.replace(/[\s-]/g, '');
  return /^\d{6,20}$/.test(v) ? v : null;
}

/** A phone number: digits with an optional leading +, 9 to 15 digits. */
export function normalisePhone(input: string): string | null {
  const v = input.replace(/[\s()-]/g, '');
  return /^\+?\d{9,15}$/.test(v) ? v : null;
}

export function looksLikeEmail(input: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.trim());
}
