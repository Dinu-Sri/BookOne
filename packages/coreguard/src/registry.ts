/**
 * All Sentinel checks (guide Step 3). `validateRegistry` enforces unique ids, the id format, a positive revision,
 * tenant checks that take $1, platform checks that don't, and (given the detector ids found on disk) that every
 * check has a detector test (CI-2).
 */
import { ALL_CHECKS } from './checks';
import type { CheckDefinition } from './types';

export const REGISTRY: readonly CheckDefinition[] = ALL_CHECKS;

const ID = /^CG-[A-Z]\d{2}$/;

export function validateRegistry(checks: readonly CheckDefinition[], detectorIds?: Iterable<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const check of checks) {
    if (!ID.test(check.id)) problems.push(`${check.id}: id must look like CG-X00`);
    if (seen.has(check.id)) problems.push(`${check.id}: duplicate id`);
    seen.add(check.id);
    if (!Number.isInteger(check.revision) || check.revision < 1) problems.push(`${check.id}: revision must be ≥ 1`);
    if (!check.title || !check.explain || !check.remediation) problems.push(`${check.id}: title, explain and remediation are required`);
    if (check.scope === 'tenant' && !/\$1\b/.test(check.sql)) problems.push(`${check.id}: tenant check must use $1 (tenant id)`);
    if (check.scope === 'platform' && /\$1\b/.test(check.sql)) problems.push(`${check.id}: platform check must not take a tenant`);
    if (/\b(insert|update|delete|truncate|alter|drop|create|grant)\b\s/i.test(check.sql.replace(/'[^']*'/g, "''"))) {
      problems.push(`${check.id}: check SQL must be read-only`);
    }
  }
  if (detectorIds) {
    const detectors = new Set(detectorIds);
    for (const check of checks) {
      if (!detectors.has(check.id)) problems.push(`${check.id}: no detector test (test/detectors/${check.id}.test.ts)`);
    }
  }
  return problems;
}

export function checkById(id: string): CheckDefinition | undefined {
  return REGISTRY.find((c) => c.id === id);
}
