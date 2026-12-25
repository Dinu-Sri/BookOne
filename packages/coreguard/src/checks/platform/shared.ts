/** Helpers shared by the platform checks. */
import { MANIFEST_CONSTRAINTS, MANIFEST_FUNCTIONS, MANIFEST_INDEXES, MANIFEST_TRIGGERS } from '../../guards/manifest';

export const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

export const expectedRows = [
  ...MANIFEST_TRIGGERS.map((t) => `('trigger', ${q(t.name)}, ${q(t.table)}, ${q(t.migration)})`),
  ...MANIFEST_FUNCTIONS.map((f) => `('function', ${q(f.name)}, 'coreguard', ${q(f.migration)})`),
  ...MANIFEST_INDEXES.map((i) => `('index', ${q(i.name)}, ${q(i.table)}, ${q(i.migration)})`),
  ...MANIFEST_CONSTRAINTS.map((c) => `('rule', ${q(c.name)}, ${q(c.table)}, ${q(c.migration)})`),
].join(',\n       ');

