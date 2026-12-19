/**
 * Two-factor policy for Control Room operators (migration 101): a setting turns the requirement on (default) or off, and an
 * operator without an authenticator may skip for their own session during a grace period that never restarts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const SECRET = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';

describe.skipIf(!runPostgres)('two-factor policy (101)', () => {
  let h: Harness;
  const person = async () => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_users(id,name,email) VALUES ('${id}','P','${id}@bookone.test')`);
    return id;
  };
  const session = async (user: string) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_sessions(id,"userId",token,"expiresAt") VALUES ('${id}','${user}','${randomUUID()}',now() + interval '1 day')`);
    return id;
  };
  const skip = (s: string, u: string) => h.exec('admin', `INSERT INTO auth_session_mfa_skips(session_id,user_id) VALUES ('${s}','${u}')`);

  beforeAll(async () => {
    h = await createHarness('twofactor101');
  }, 120_000);
  afterAll(async () => {
    await must(h, 'admin', `UPDATE auth_mfa_policy SET operators_required = true, grace_days = 7`);
    await h?.drop();
  });

  it('has one policy row: required, 7 days, never deleted, at most 30 days', async () => {
    expect(await h.scalar('admin', `SELECT operators_required::text || '/' || grace_days FROM auth_mfa_policy`)).toBe('true/7');
    expect(await h.exec('admin', `INSERT INTO auth_mfa_policy(id) VALUES (2)`)).toMatch(/auth_mfa_policy_id_check/);
    expect(await h.exec('admin', `DELETE FROM auth_mfa_policy`)).toMatch(/never deleted/);
    expect(await h.exec('admin', `UPDATE auth_mfa_policy SET grace_days = 31`)).toMatch(/grace_days_check/);
  });

  it('keeps the first prompt, so the grace period never restarts', async () => {
    const u = await person();
    await must(h, 'admin', `INSERT INTO auth_mfa_prompts(user_id) VALUES ('${u}')`);
    expect(await h.exec('admin', `UPDATE auth_mfa_prompts SET first_prompted_at = now() WHERE user_id = '${u}'`)).toMatch(/never restarts/);
  });

  it('allows a skip for your own session inside the grace period, once', async () => {
    const u = await person();
    const other = await person();
    const s = await session(u);
    expect(await skip(s, u)).toMatch(/time to skip has ended/); // never prompted
    await must(h, 'admin', `INSERT INTO auth_mfa_prompts(user_id) VALUES ('${u}')`);
    expect(await skip(s, other)).toMatch(/belongs to someone else/);
    expect(await skip(s, u)).toBeNull();
    expect(await h.exec('admin', `UPDATE auth_session_mfa_skips SET skipped_at = now() WHERE session_id = '${s}'`)).toMatch(/recorded once/);
  });

  it('refuses a skip after the grace period, unless the requirement is off', async () => {
    const u = await person();
    await must(h, 'admin', `INSERT INTO auth_mfa_prompts(user_id, first_prompted_at) VALUES ('${u}', now() - interval '8 days')`);
    expect(await skip(await session(u), u)).toMatch(/time to skip has ended/);
    await must(h, 'admin', `UPDATE auth_mfa_policy SET operators_required = false`);
    expect(await skip(await session(u), u)).toBeNull();
    await must(h, 'admin', `UPDATE auth_mfa_policy SET operators_required = true`);
  });

  it('never lets someone with an authenticator skip; skips go with the session', async () => {
    const u = await person();
    await must(h, 'admin', `INSERT INTO auth_mfa_prompts(user_id) VALUES ('${u}')`);
    const m = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${m}','${u}','${SECRET}')`);
    await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = '${m}'`);
    expect(await skip(await session(u), u)).toMatch(/never skips/);
    const v = await person();
    await must(h, 'admin', `INSERT INTO auth_mfa_prompts(user_id) VALUES ('${v}')`);
    const s = await session(v);
    await must(h, 'admin', `INSERT INTO auth_session_mfa_skips(session_id,user_id) VALUES ('${s}','${v}')`);
    await must(h, 'admin', `DELETE FROM auth_sessions WHERE id = '${s}'`);
    expect(await h.scalar('admin', `SELECT count(*) FROM auth_session_mfa_skips WHERE session_id = '${s}'`)).toBe('0');
  });

  it('is invisible to a company connection', async () => {
    for (const t of ['auth_mfa_policy', 'auth_mfa_prompts', 'auth_session_mfa_skips']) {
      expect(await h.scalar('app', `SELECT count(*) FROM ${t}`), t).toBe('0');
    }
  });
});
