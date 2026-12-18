/**
 * Words for the access gate (docs/PARTNER_PROGRAMME_DESIGN.md 6.10). Shared by Control Room, the banner and the
 * suspended page, so the same state always reads the same way. No server-only imports.
 */
export type AccessState = 'full' | 'read_only' | 'suspended';

/** The reasons an operator can give in Control Room. Guard G26 also accepts those billing will set (trial_ended, paused, cancelled). */
export const OPERATOR_ACCESS_REASONS = ['operator', 'billing', 'owner_request', 'abuse'] as const;

const REASON_LABELS: Record<string, string> = {
  operator: 'BookOne decision',
  billing: 'Unpaid BookOne invoice',
  owner_request: "Owner's request",
  abuse: 'Breach of the terms of use',
  trial_ended: 'Trial ended',
  paused: 'Paused subscription',
  cancelled: 'Cancelled subscription',
  baseline: 'Set before the access gate',
};

export function accessReasonLabel(reason: string | null | undefined): string {
  if (!reason) return '';
  return REASON_LABELS[reason] ?? reason.replace(/_/g, ' ');
}

/** Control Room's name for a company status. */
export function companyStatusLabel(status: string | null | undefined): string {
  if (status === 'read_only') return 'Read-only';
  if (status === 'suspended') return 'Suspended';
  if (status === 'archived') return 'Archived';
  return 'Active';
}
