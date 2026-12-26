/** Canonical payload for a receive/pay batch. Same key + different invoices must not replay. */
export function paymentOperationFingerprint(input: {
  paymentDate: string;
  paymentAccountCode: string;
  allocations: { documentId: string; amount: number; fx?: unknown }[];
  /** Left out of the text when the customer paid, so that older keys still match. */
  paidBy?: unknown;
}): string {
  const allocations = [...input.allocations]
    .filter((a) => Number(a.amount) > 0)
    .map((a) => ({
      documentId: String(a.documentId),
      amount: Number(a.amount).toFixed(2),
      // Left out for LKR, so that older keys still match.
      ...(a.fx ? { fx: a.fx } : {}),
    }))
    .sort((a, b) => a.documentId.localeCompare(b.documentId) || a.amount.localeCompare(b.amount));
  return JSON.stringify({
    paymentDate: String(input.paymentDate),
    paymentAccountCode: String(input.paymentAccountCode),
    allocations,
    paidBy: input.paidBy,
  });
}

/** True when a completed claim cannot be proven to be the same operation. */
export function paymentFingerprintConflicts(stored: unknown, fingerprint: string): boolean {
  if (!stored || typeof stored !== 'object') return true;
  const rec = stored as { fingerprint?: unknown };
  if (typeof rec.fingerprint !== 'string' || rec.fingerprint.length === 0) return true;
  return rec.fingerprint !== fingerprint;
}
