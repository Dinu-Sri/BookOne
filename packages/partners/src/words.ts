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

// ---------- Support tickets (section 10.4) ----------

export const TICKET_CATEGORY: Record<string, string> = {
  how_to: 'How do I…',
  setup: 'Set-up',
  data: 'Data or import',
  bug: 'Something is broken',
  billing: 'My BookOne bill',
  partner: 'About my support partner',
  other: 'Something else',
};

export const TICKET_PRIORITY: Record<string, { label: string; hint: string; tone: Tone }> = {
  urgent: { label: 'Urgent', hint: 'We cannot sell or post', tone: 'danger' },
  high: { label: 'High', hint: 'An important task is blocked', tone: 'warning' },
  normal: { label: 'Normal', hint: 'We can work, but need help', tone: 'neutral' },
  low: { label: 'Low', hint: 'A question or an idea', tone: 'neutral' },
};

/** A ticket's status in the words of the side that reads it. */
export function ticketStatus(status: string, side: 'company' | 'partner' | 'bookone'): { label: string; tone: Tone } {
  switch (status) {
    case 'new':
      return { label: 'New', tone: 'info' };
    case 'open':
      return { label: side === 'company' ? 'Being worked on' : 'Open', tone: 'info' };
    case 'waiting_customer':
      return side === 'company' ? { label: 'Waiting for you', tone: 'warning' } : { label: 'Waiting for the company', tone: 'neutral' };
    case 'waiting_partner':
      return side === 'partner' ? { label: 'BookOne asks you', tone: 'warning' } : { label: side === 'company' ? 'Being worked on' : 'Waiting for the partner', tone: 'neutral' };
    case 'escalated':
      return { label: 'With BookOne', tone: side === 'bookone' ? 'warning' : 'info' };
    case 'resolved':
      return { label: 'Resolved', tone: 'success' };
    default:
      return { label: 'Closed', tone: 'neutral' };
  }
}

export const SUPPORT_LINK_STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: 'Waiting for an answer', tone: 'warning' },
  scheduled: { label: 'Planned', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  lapsed: { label: 'Not answered', tone: 'neutral' },
  ended: { label: 'Ended', tone: 'neutral' },
};

/** A reseller's link with a client (section 11). */
export const RESELLER_LINK_STATUS: Record<string, { label: string; tone: Tone }> = { ...SUPPORT_LINK_STATUS, active: { label: 'You bill it', tone: 'success' } };

export const EMERGENCY_STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: 'Needs a second operator', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  lapsed: { label: 'Lapsed', tone: 'neutral' },
};
