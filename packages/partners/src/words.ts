/** Labels and tones for partner statuses, shared by the Hub and Control Room. */
export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export const PARTNER_STATUS: Record<string, { label: string; tone: Tone }> = {
  applied: { label: 'Applied', tone: 'info' },
  needs_info: { label: 'Needs information', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'warning' },
  terminated: { label: 'Ended', tone: 'neutral' },
  refused: { label: 'Refused', tone: 'danger' },
};

export const ROLE_STATUS: Record<string, { label: string; tone: Tone }> = {
  applied: { label: 'Waiting for review', tone: 'info' },
  active: { label: 'Live', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'warning' },
  terminated: { label: 'Ended', tone: 'neutral' },
  refused: { label: 'Refused', tone: 'danger' },
};

export const REVIEW_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for review', tone: 'info' },
  verified: { label: 'Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  replaced: { label: 'Replaced', tone: 'neutral' },
};

export const ROLE_LABEL: Record<string, string> = {
  referrer: 'Referrer',
  support: 'Support partner',
  reseller: 'Reseller',
  provider: 'Service provider',
};

export const HUB_ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  agent: 'Agent',
  finance: 'Finance',
};

export const DOCUMENT_KIND_LABEL: Record<string, string> = {
  nic: 'NIC',
  passport: 'Passport',
  business_registration: 'Business registration',
  bank_proof: 'Bank letter or statement',
  licence: 'Professional licence',
  insurance: 'Insurance',
  other: 'Other',
};

/** What a Hub role may do (section 7.4). */
export function hubCan(role: string, action: 'bank' | 'team' | 'documents' | 'terms' | 'money'): boolean {
  switch (action) {
    case 'bank':
      return role === 'owner';
    case 'team':
    case 'terms':
      return role === 'owner' || role === 'admin';
    case 'documents':
      return role === 'owner' || role === 'admin';
    case 'money':
      return role === 'owner' || role === 'admin' || role === 'finance';
  }
}
