import type { CheckDefinition } from '../types';

/** Identity helper that keeps check files short and type-checked. */
export function defineCheck(def: CheckDefinition): CheckDefinition {
  return def;
}

export function s(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}
