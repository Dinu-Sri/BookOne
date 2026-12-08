import { describe, expect, it } from 'vitest';
import { withoutFilteredTables } from '../src/push-filter';

// `drizzle-kit pull` returned the auth_* tables although drizzle.config.ts excludes them. With any new schema table
// in the diff, drizzle-kit then asked "created or renamed from auth_...?" and the start-up push failed without a TTY
// (found while adding the expert review tables, v2.47.0). The snapshot must drop excluded tables before the diff.
describe('pulled snapshot without the tables drizzle.config.ts excludes', () => {
  const snapshot = {
    id: 'x',
    tables: {
      'public.tenants': { name: 'tenants' },
      'public.auth_users': { name: 'auth_users' },
      'public.auth_sessions': { name: 'auth_sessions' },
      'public.ledger_operations': { name: 'ledger_operations' },
      'public.review_experts': { name: 'review_experts' },
    },
  };

  it('drops tables matched by a negative filter and keeps the rest', () => {
    const out = withoutFilteredTables(snapshot, ['*', '!auth_*', '!ledger_operations']);
    expect(Object.keys(out.tables)).toEqual(['public.tenants', 'public.review_experts']);
    expect(out.id).toBe('x');
  });

  it('does not change the snapshot it was given', () => {
    withoutFilteredTables(snapshot, ['!auth_*']);
    expect(Object.keys(snapshot.tables)).toHaveLength(5);
  });
});
