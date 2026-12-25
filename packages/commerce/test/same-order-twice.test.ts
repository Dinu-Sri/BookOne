import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from '../src/unique-violation';

const wrapped = (code: string, constraint: string) =>
  Object.assign(new Error('Failed query: insert into "commerce_order_events" ...\nparams: duplicate'), { cause: { code, constraint_name: constraint } });

describe('a repeat the database refused', () => {
  it('is recognised through the error the query library wraps around it', () => {
    expect(isUniqueViolation(wrapped('23505', 'commerce_order_events_external_uq'), 'commerce_order_events_external_uq')).toBe(true);
  });
  it('is not mistaken for another rule, another error or a word in the data', () => {
    expect(isUniqueViolation(wrapped('23505', 'commerce_refunds_external_uq'), 'commerce_order_events_external_uq')).toBe(false);
    expect(isUniqueViolation(wrapped('23514', 'commerce_order_events_external_uq'), 'commerce_order_events_external_uq')).toBe(false);
    expect(isUniqueViolation(new Error('duplicate'), 'commerce_order_events_external_uq')).toBe(false);
  });
});
