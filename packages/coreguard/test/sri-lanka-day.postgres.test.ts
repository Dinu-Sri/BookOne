/** Migration 116: database functions take "today" from Sri Lanka, not from the UTC clock (roadmap item 22). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, runPostgres, type Harness } from './pg-harness';

describe.skipIf(!runPostgres)('the day in Sri Lanka', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness('srilankaday116', ['sentinel_tables.sql']);
  }, 180_000);
  afterAll(async () => h?.drop());

  it('no function uses the UTC day', async () => {
    expect(
      await h.scalar(
        'admin',
        `SELECT coalesce(string_agg(p.proname, ', ' ORDER BY p.proname), '') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname IN ('public', 'coreguard') AND p.prokind = 'f' AND pg_get_functiondef(p.oid) ~* '\\mcurrent_date\\M|now\\(\\)::date'`,
      ),
    ).toBe('');
  });
  it('the functions keep their rights and their search path', async () => {
    expect(
      await h.scalar(
        'admin',
        `SELECT string_agg(p.proname || ':' || CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END || ':' || coalesce(p.proconfig[1], '-'), ' | ' ORDER BY p.proname)
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname IN ('platform_start_trial', 'platform_attach_extra_company', 'reseller_addon_add')`,
      ),
    ).toBe(
      'platform_attach_extra_company:invoker:search_path=public, pg_temp | platform_start_trial:invoker:search_path=public, pg_temp | reseller_addon_add:definer:search_path=public, coreguard, pg_temp',
    );
  });
});
