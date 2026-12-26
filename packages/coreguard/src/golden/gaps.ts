/**
 * Where BookOne and an answer key differ today (guide §6.6). `waiver` only after the owner approved one in docs/coreguard/waivers/.
 * A gap that closes must be taken off this list: the replay fails until it is.
 */
import type { GoldenGap } from './replay';

export const GOLDEN_GAPS: readonly GoldenGap[] = [];

/** Events that use what a waiting or missing event would have made. They are not performed. */
export const AFTER: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'GC-003': { E16: 'cancelling a booking' },
  'GC-004': { E10x: 'the hotel module', E20: 'E19' },
  'GC-007': { E09: 'E07', E16: 'E13', E17: 'E09', E19: 'E13' },
  'GC-008': { E04: 'a fee billed after the goods, added to their cost', E12: 'E11', E13: 'E12', E14: 'E13', E16: 'E12', E18: 'E10' },
  'GC-012': { E04: 'E02', E05: 'E02', E11: 'E04', E15: 'E05', E16c: 'E16a', E19c: 'E19a' },
};

/** The `requiresModule` names of the answer keys that BookOne has built. Their events are entered like any other. */
export const BUILT_MODULES: ReadonlySet<string> = new Set(['loyalty points', 'input VAT apportionment', 'e-commerce (gateway settlement, courier COD remittance)', 'deferred revenue schedules', 'foreign currency (USD invoices, revaluation)', 'foreign currency (USD invoices and payables, revaluation)']);
