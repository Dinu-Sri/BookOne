/** Words and limits of the expert review that the browser also needs. No node imports here (client components use it). */
export const INVITE_VALIDITY = {
  '24h': { label: '24 hours', ms: 24 * 3600_000 },
  '3d': { label: '3 days', ms: 3 * 24 * 3600_000 },
  '7d': { label: '7 days', ms: 7 * 24 * 3600_000 },
  '30d': { label: '30 days', ms: 30 * 24 * 3600_000 },
  none: { label: 'No time limit', ms: null },
} as const;

export const MIN_PASSWORD_LENGTH = 12;

export const QUALIFICATION_TYPES = {
  degree: 'Degree',
  masters: 'Masters',
  phd: 'PhD',
  ca_sri_lanka: 'CA Sri Lanka',
  cima: 'CIMA',
  acca: 'ACCA',
  aat_sri_lanka: 'AAT Sri Lanka',
  cma_sri_lanka: 'CMA Sri Lanka',
  other: 'Other',
} as const;

export const EXPERTISE_AREAS = {
  vat: 'VAT',
  income_tax: 'Income tax',
  slfrs_smes: 'SLFRS for SMEs',
  full_slfrs: 'Full SLFRS',
  inventory: 'Inventory',
  payroll: 'Payroll',
  audit: 'Audit',
  industries: 'Industries',
} as const;
