/**
 * Two-factor sign-in (migration 099; docs/PARTNER_PROGRAMME_DESIGN.md 19.1, 19.3). An authenticator starts pending, is
 * turned on with a code and off with a reason, and never changes its person or secret; a code is never accepted twice;
 * a recovery code works once; a session is confirmed once, only by its own person's active authenticator; turning an
 * authenticator off ends the sessions it confirmed. A company connection reads and writes none of it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const SECRET = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';
const HASH = (n: number) => n.toString(16).padStart(64, '0');

describe.skipIf(!runPostgres)('two-factor sign-in (099)', () => {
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
  const mfa = async (user: string, active = true) => {
    const id = randomUUID();
    await must(h, 'admin', `INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${id}','${user}','${SECRET}')`);
    if (active) await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 100 WHERE id = '${id}'`);
    return id;
  };

  beforeAll(async () => {
    h = await createHarness('twofactor099'); // runs 005 and 099 twice, as every start does
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  describe('an authenticator', () => {
    it('starts pending, with an encrypted secret, one live per person', async () => {
      const u = await person();
      expect(await h.exec('admin', `INSERT INTO auth_user_mfa(user_id,secret_enc,status,enabled_at) VALUES ('${u}','${SECRET}','active',now())`)).toMatch(
        /starts pending/,
      );
      expect(await h.exec('admin', `INSERT INTO auth_user_mfa(user_id,secret_enc) VALUES ('${u}','JBSWY3DPEHPK3PXP')`)).toMatch(/auth_user_mfa_secret_ck/);
      await mfa(u, false);
      expect(await h.exec('admin', `INSERT INTO auth_user_mfa(user_id,secret_enc) VALUES ('${u}','${SECRET}')`)).toMatch(/auth_user_mfa_live_uq/);
    });
    it('keeps its person, secret and the day it was turned on; is never pending again', async () => {
      const u = await person();
      const m = await mfa(u);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET secret_enc = '${SECRET.replace('v1.a', 'v1.b')}' WHERE id = '${m}'`)).toMatch(/keeps its person and secret/);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET user_id = '${await person()}' WHERE id = '${m}'`)).toMatch(/keeps its person and secret/);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET status = 'pending', enabled_at = NULL WHERE id = '${m}'`)).toMatch(/never pending again/);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET enabled_at = now() - interval '1 day' WHERE id = '${m}'`)).toMatch(/turned on is kept/);
    });
    it('never accepts a code twice: the accepted step only moves forward', async () => {
      const m = await mfa(await person());
      await must(h, 'admin', `UPDATE auth_user_mfa SET last_step = 101 WHERE id = '${m}'`);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET last_step = 100 WHERE id = '${m}'`)).toMatch(/never accepted twice/);
    });
    it('is turned off with a reason, stays off, and a new one can be added', async () => {
      const u = await person();
      const m = await mfa(u);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now() WHERE id = '${m}'`)).toMatch(/auth_user_mfa_disabled_ck/);
      await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now(), disabled_reason = 'Lost phone' WHERE id = '${m}'`);
      expect(await h.exec('admin', `UPDATE auth_user_mfa SET status = 'active', disabled_at = NULL, disabled_reason = NULL WHERE id = '${m}'`)).toMatch(/stays off/);
      expect(await h.exec('admin', `INSERT INTO auth_user_mfa(user_id,secret_enc) VALUES ('${u}','${SECRET}')`)).toBeNull();
    });
  });

  describe('a recovery code', () => {
    it('works once, keeps its value, and a retired one no longer works', async () => {
      const m = await mfa(await person());
      const a = randomUUID();
      const b = randomUUID();
      await must(h, 'admin', `INSERT INTO auth_mfa_recovery_codes(id,mfa_id,code_hash) VALUES ('${a}','${m}','${HASH(1)}'), ('${b}','${m}','${HASH(2)}')`);
      expect(await h.exec('admin', `INSERT INTO auth_mfa_recovery_codes(mfa_id,code_hash) VALUES ('${m}','ABC')`)).toMatch(/auth_mfa_recovery_codes_hash_ck/);
      expect(await h.exec('admin', `INSERT INTO auth_mfa_recovery_codes(mfa_id,code_hash,used_at) VALUES ('${m}','${HASH(3)}',now())`)).toMatch(/is unused/);
      await must(h, 'admin', `UPDATE auth_mfa_recovery_codes SET used_at = now() WHERE id = '${a}'`);
      expect(await h.exec('admin', `UPDATE auth_mfa_recovery_codes SET used_at = now() + interval '1 minute' WHERE id = '${a}'`)).toMatch(/works once/);
      expect(await h.exec('admin', `UPDATE auth_mfa_recovery_codes SET code_hash = '${HASH(9)}' WHERE id = '${b}'`)).toMatch(/keeps its value/);
      await must(h, 'admin', `UPDATE auth_mfa_recovery_codes SET retired_at = now() WHERE id = '${b}'`);
      expect(await h.exec('admin', `UPDATE auth_mfa_recovery_codes SET used_at = now() WHERE id = '${b}'`)).toMatch(/no longer works/);
      expect(await h.exec('admin', `UPDATE auth_mfa_recovery_codes SET retired_at = NULL WHERE id = '${b}'`)).toMatch(/stays retired/);
    });
  });

  describe('a confirmed session', () => {
    it("is confirmed once, by its own person's active authenticator", async () => {
      const u = await person();
      const other = await person();
      const m = await mfa(u);
      const pending = await mfa(other, false);
      const s = await session(u);
      expect(await h.exec('admin', `INSERT INTO auth_session_mfa(session_id,user_id,mfa_id,method) VALUES ('${s}','${other}','${m}','totp')`)).toMatch(
        /belongs to someone else/,
      );
      expect(await h.exec('admin', `INSERT INTO auth_session_mfa(session_id,user_id,mfa_id,method) VALUES ('${await session(other)}','${other}','${pending}','totp')`)).toMatch(
        /active authenticator/,
      );
      await must(h, 'admin', `INSERT INTO auth_session_mfa(session_id,user_id,mfa_id,method) VALUES ('${s}','${u}','${m}','totp')`);
      expect(await h.exec('admin', `UPDATE auth_session_mfa SET verified_at = now() WHERE session_id = '${s}'`)).toMatch(/recorded once/);
    });
    it('ends when the authenticator is turned off, which also retires its unused recovery codes', async () => {
      const u = await person();
      const m = await mfa(u);
      const s = await session(u);
      await must(h, 'admin', `INSERT INTO auth_session_mfa(session_id,user_id,mfa_id,method) VALUES ('${s}','${u}','${m}','totp')`);
      await must(h, 'admin', `INSERT INTO auth_mfa_recovery_codes(mfa_id,code_hash) VALUES ('${m}','${HASH(10)}')`);
      await must(h, 'admin', `UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now(), disabled_reason = 'Reset by BookOne' WHERE id = '${m}'`);
      expect(await h.scalar('admin', `SELECT count(*) FROM auth_session_mfa WHERE session_id = '${s}'`)).toBe('0');
      expect(await h.scalar('admin', `SELECT count(*) FROM auth_mfa_recovery_codes WHERE mfa_id = '${m}' AND retired_at IS NULL`)).toBe('0');
    });
    it('goes with its session', async () => {
      const u = await person();
      const m = await mfa(u);
      const s = await session(u);
      await must(h, 'admin', `INSERT INTO auth_session_mfa(session_id,user_id,mfa_id,method) VALUES ('${s}','${u}','${m}','totp')`);
      await must(h, 'admin', `DELETE FROM auth_sessions WHERE id = '${s}'`);
      expect(await h.scalar('admin', `SELECT count(*) FROM auth_session_mfa WHERE session_id = '${s}'`)).toBe('0');
    });
  });

  it('is invisible to a company connection, which cannot write it either', async () => {
    const u = await person();
    await mfa(u);
    for (const table of ['auth_user_mfa', 'auth_mfa_recovery_codes', 'auth_session_mfa', 'auth_mfa_attempts']) {
      expect(await h.scalar('app', `SELECT count(*) FROM ${table}`), table).toBe('0');
    }
    expect(await h.exec('app', `INSERT INTO auth_user_mfa(user_id,secret_enc) VALUES ('${u}','${SECRET}')`)).toMatch(/row-level security/);
  });
});
