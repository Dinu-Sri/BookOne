/** A small JSON Schema check for tool inputs (the subset in JsonSchema). Returns the first problem, or null. */
import type { JsonSchema } from './types';

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeOk(expected: string, actual: string): boolean {
  return expected === actual || (expected === 'number' && actual === 'integer');
}

export function validateInput(schema: JsonSchema, value: unknown, path = 'input'): string | null {
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    if (!types.some((t) => typeOk(t, actual))) return `${path} should be ${types.join(' or ')}`;
  }
  if (schema.enum && !schema.enum.includes(value as string | number | null)) return `${path} should be one of ${schema.enum.join(', ')}`;
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} should be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} should be at most ${schema.maximum}`;
  }
  if (typeof value === 'string') {
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} is longer than ${schema.maxLength}`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${path} is not in the expected format`;
  }
  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i += 1) {
      const problem = validateInput(schema.items, value[i], `${path}[${i}]`);
      if (problem) return problem;
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) return `${path}.${key} is missing`;
    const props = schema.properties ?? {};
    for (const [key, v] of Object.entries(obj)) {
      const sub = props[key];
      if (!sub) {
        if (schema.additionalProperties === false) return `${path}.${key} is not expected`;
        continue;
      }
      const problem = validateInput(sub, v, `${path}.${key}`);
      if (problem) return problem;
    }
  }
  return null;
}
