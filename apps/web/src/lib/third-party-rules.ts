/** Rules for payments by someone else (CoreGuard BR-2), shared by screens and server. */
export const THIRD_PARTY_REASON_OPTIONS = [
  { value: 'parent_company', label: 'Parent company' },
  { value: 'group_company', label: 'Group company' },
  { value: 'director_or_owner', label: 'Director or owner' },
  { value: 'insurer', label: 'Insurer' },
  { value: 'family_member', label: 'Family member' },
  { value: 'agent_or_broker', label: 'Agent or broker' },
  { value: 'other', label: 'Other (add a note)' },
] as const;

export const thirdPartyReasonLabel = (value: string | null) => THIRD_PARTY_REASON_OPTIONS.find((o) => o.value === value)?.label ?? null;

export const BUSINESS_SECTORS = [
  { value: 'general', label: 'General trade or services' },
  { value: 'gems_jewellery', label: 'Gems and jewellery' },
  { value: 'real_estate', label: 'Real estate' },
  { value: 'other', label: 'Other' },
] as const;

export const sectorNeedsAttachment = (sector: string | null | undefined) => sector === 'gems_jewellery' || sector === 'real_estate';

/** `setting` is '1', '0' or empty; empty follows the business sector. */
export const attachmentRequired = (setting: string | null | undefined, sector: string | null | undefined) => (setting ? setting === '1' : sectorNeedsAttachment(sector));

export type PaidBy = { partyId: string; reason?: string; reference?: string; note?: string; attachmentRef?: string };

/** What is missing in the "Paid on behalf of" details, in words for the person filling the form. */
export function paidByProblem(paidBy: PaidBy, rules: { allowed: boolean; attachmentRequired: boolean }): string | null {
  if (!rules.allowed) return 'Payments by someone else are switched off in Sales settings.';
  if (!THIRD_PARTY_REASON_OPTIONS.some((o) => o.value === paidBy.reason) || !paidBy.reference?.trim()) {
    return 'Someone else paid this invoice: add a reason and a reference.';
  }
  if (paidBy.reason === 'other' && !paidBy.note?.trim()) return 'Add a note that explains who paid and why.';
  if (rules.attachmentRequired && !paidBy.attachmentRef) return 'Attach a proof, such as a letter from the payer.';
  return null;
}
