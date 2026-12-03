/**
 * Where BookOne and an answer key differ today (guide §6.6). `waiver` only after the owner approved one in docs/coreguard/waivers/.
 * A gap that closes must be taken off this list: the replay fails until it is.
 */
import type { GoldenGap } from './replay';

const CGW_0001 = { id: 'CGW-0001', expires: '2027-03-03' };

export const GOLDEN_GAPS: readonly GoldenGap[] = [
  { code: 'GC-001', events: ['E15a', 'E25e2'], text: 'VAT on customer advances is not posted yet.', waiver: CGW_0001 },
  { code: 'GC-001', events: ['E10'], text: "Freight on a supplier's tax invoice gets no VAT. A second entry claims it.", waiver: null, byHand: true },
  { code: 'GC-001', events: ['E14'], text: 'One counter sale cannot be paid in two ways. A transfer moves the card part.', waiver: null, byHand: true },
  { code: 'GC-003', events: ['E03a', 'E15'], text: 'VAT on customer advances is not posted yet.', waiver: null },
  { code: 'GC-003', events: ['E09a'], text: 'A hire deposit cannot be used for an invoice that already exists.', waiver: null },
  { code: 'GC-006', events: ['E02'], text: 'VAT on customer advances is not posted yet.', waiver: null },
  { code: 'GC-010', events: ['E18a'], text: 'There is no credit note for a settlement discount.', waiver: null },
  { code: 'GC-011', events: ['E04'], text: 'One counter sale cannot be paid in two ways. A transfer moves the card part.', waiver: null, byHand: true },
  { code: 'GC-011', events: ['E06'], text: 'There is no credit note for a supplier rebate.', waiver: null },
];

/** Events that use what a waiting or missing event would have made. They are not performed. */
export const AFTER: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'GC-001': { E15c: 'E15a' },
  'GC-003': { E07: 'E03a', E09x: 'E09a', E16: 'E15' },
  'GC-004': { E10x: 'the hotel module', E20: 'E19' },
  'GC-005': { E10x: 'E04', E10: 'E04' },
  'GC-006': { E08: 'E02' },
  'GC-007': { E09: 'E07', E16: 'E13', E17: 'E09', E19: 'E13' },
  'GC-008': { E04: 'E02', E18: 'E10' },
  'GC-010': { E16: 'E12' },
  'GC-011': { E13: 'E06', E17: 'E13' },
  'GC-012': { E04: 'E02', E05: 'E02', E11: 'E04', E15: 'E05', E16c: 'E16a', E19c: 'E19a' },
};
