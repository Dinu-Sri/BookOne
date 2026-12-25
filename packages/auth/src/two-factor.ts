import 'server-only';

import { platformSql } from '@bookone/db';
import {
  decryptSecret,
  encryptSecret,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  matchTotp,
  mfaKeys,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
} from './totp';

/**
 * Two-factor sign-in (docs/PARTNER_PROGRAMME_DESIGN.md 19.1; migration 099). A person adds an authenticator app; then each
 * sign-in session, by password or Google, gives a code from the app or a recovery code once before BookOne opens.
 * Control Room operators must have one. The tables belong to no company, so the platform login reads them; a company
 * connection sees none of it (row-level security with no policy).
 */
const q = () => platformSql();

/** What a signed-in session still has to do. */
export type SecondFactorState = 'ok' | 'needs_code' | 'needs_setup';

export const MAX_WRONG_CODES = 5;
export const LOCK_MINUTES = 15;

function isMissingTable(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '42P01';
}

type Row = Record<string, unknown>;

export type TwoFactorPolicy = { operatorsRequired: boolean; graceDays: number };
const DEFAULT_POLICY: TwoFactorPolicy = { operatorsRequired: true, graceDays: 7 };

/** Control Room setting (migration 101): operators must use two-factor (default), with a grace period to skip for now. */
export async function twoFactorPolicy(): Promise<TwoFactorPolicy> {
  try {
    const [r] = await q()<Row[]>`SELECT operators_required, grace_days FROM auth_mfa_policy WHERE id = 1`;
    return r ? { operatorsRequired: Boolean(r.operators_required), graceDays: Number(r.grace_days) } : DEFAULT_POLICY;
  } catch (error) {
    if (isMissingTable(error)) return DEFAULT_POLICY;
    throw error;
  }
}

export async function setTwoFactorPolicy(policy: TwoFactorPolicy, operatorAuthUserId: string): Promise<void> {
  const days = Math.max(0, Math.min(30, Math.round(policy.graceDays)));
  await q()`UPDATE auth_mfa_policy SET operators_required = ${policy.operatorsRequired}, grace_days = ${days}, updated_by = ${operatorAuthUserId} WHERE id = 1`;
}

/**
 * The session's state. `operator` is true for Control Room operators: they must have two-factor while the policy says so,
 * unless this session chose "Skip for now" inside the grace period. Before migration 099 runs, everyone is 'ok'.
 */
export async function secondFactorState(authUserId: string, sessionId: string, operator: boolean): Promise<SecondFactorState> {
  try {
    const rows = await q()<Row[]>`
      SELECT m.id, EXISTS (SELECT 1 FROM auth_session_mfa s WHERE s.session_id = ${sessionId} AND s.mfa_id = m.id) AS verified
        FROM auth_user_mfa m WHERE m.user_id = ${authUserId} AND m.status = 'active'`;
    const active = rows[0];
    if (active) return active.verified ? 'ok' : 'needs_code';
    if (!operator) return 'ok';
    if (!(await twoFactorPolicy()).operatorsRequired) return 'ok';
    try {
      const skipped = await q()<Row[]>`SELECT 1 FROM auth_session_mfa_skips WHERE session_id = ${sessionId} AND user_id = ${authUserId}`;
      if (skipped.length) return 'ok';
    } catch (error) {
      if (!isMissingTable(error)) throw error;
    }
    return 'needs_setup';
  } catch (error) {
    if (isMissingTable(error)) return 'ok';
    throw error;
  }
}

/**
 * For the setup screen: records the operator's first prompt (once; the grace period counts from it) and says how many
 * days are left to skip. 0 means setup is required now.
 */
export async function skipDaysLeft(authUserId: string): Promise<number> {
  const policy = await twoFactorPolicy();
  if (!policy.operatorsRequired) return 30;
  try {
    await q()`INSERT INTO auth_mfa_prompts (user_id) VALUES (${authUserId}) ON CONFLICT (user_id) DO NOTHING`;
    const [r] = await q()<Row[]>`
      SELECT ceil(extract(epoch FROM (first_prompted_at + make_interval(days => ${policy.graceDays}) - now())) / 86400)::int AS left_days
        FROM auth_mfa_prompts WHERE user_id = ${authUserId}`;
    return Math.max(0, Number(r?.left_days ?? 0));
  } catch (error) {
    if (isMissingTable(error)) return 0;
    throw error;
  }
}

/** "Skip for now": this session opens without two-factor (refused by the database once the grace period has ended). */
export async function skipTwoFactorSetup(authUserId: string, sessionId: string): Promise<void> {
  if ((await skipDaysLeft(authUserId)) <= 0) throw new Error('The time to skip has ended: set up two-factor sign-in to continue.');
  await q()`INSERT INTO auth_session_mfa_skips (session_id, user_id) VALUES (${sessionId}, ${authUserId}) ON CONFLICT (session_id) DO NOTHING`;
}

export type TwoFactorOverview = { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number };

export async function twoFactorOverview(authUserId: string): Promise<TwoFactorOverview> {
  const rows = await q()<Row[]>`
    SELECT m.enabled_at,
           (SELECT count(*)::int FROM auth_mfa_recovery_codes c WHERE c.mfa_id = m.id AND c.used_at IS NULL AND c.retired_at IS NULL) AS left_codes
      FROM auth_user_mfa m WHERE m.user_id = ${authUserId} AND m.status = 'active'`;
  const r = rows[0];
  if (!r) return { enabled: false, enabledAt: null, recoveryCodesLeft: 0 };
  return {
    enabled: true,
    enabledAt: r.enabled_at instanceof Date ? r.enabled_at.toISOString() : String(r.enabled_at),
    recoveryCodesLeft: Number(r.left_codes ?? 0),
  };
}

/** Starts adding an authenticator: a new secret, shown once as a QR code and as text. Replaces an unconfirmed one. */
export async function beginTwoFactorSetup(authUserId: string, email: string): Promise<{ secret: string; uri: string }> {
  const keys = mfaKeys();
  const secret = newTotpSecret();
  await q().begin(async (tx) => {
    const active = await tx<Row[]>`SELECT 1 FROM auth_user_mfa WHERE user_id = ${authUserId} AND status = 'active'`;
    if (active.length) throw new Error('Two-factor sign-in is already on. Turn it off first to use another authenticator.');
    await tx`UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now(), disabled_reason = 'Replaced before it was confirmed'
              WHERE user_id = ${authUserId} AND status = 'pending'`;
    await tx`INSERT INTO auth_user_mfa (user_id, secret_enc) VALUES (${authUserId}, ${encryptSecret(secret, authUserId, keys.encryption)})`;
  });
  return { secret, uri: otpauthUri(secret, email) };
}

async function wrongCodesRecently(authUserId: string): Promise<number> {
  const [r] = await q()<Row[]>`
    SELECT count(*)::int AS n FROM auth_mfa_attempts
     WHERE user_id = ${authUserId} AND NOT ok AND at > now() - make_interval(mins => ${LOCK_MINUTES})
       AND at > coalesce((SELECT max(at) FROM auth_mfa_attempts WHERE user_id = ${authUserId} AND ok), '-infinity')`;
  return Number(r?.n ?? 0);
}

async function recordAttempt(authUserId: string, ok: boolean): Promise<void> {
  await q()`INSERT INTO auth_mfa_attempts (user_id, ok) VALUES (${authUserId}, ${ok})`;
}

const LOCKED = `Too many wrong codes. Wait ${LOCK_MINUTES} minutes and try again.`;

/** Confirms the new authenticator with a code from it: turns it on, confirms this session and returns ten recovery codes (shown once). */
export async function confirmTwoFactorSetup(authUserId: string, sessionId: string, code: string): Promise<{ recoveryCodes: string[] }> {
  if ((await wrongCodesRecently(authUserId)) >= MAX_WRONG_CODES) throw new Error(LOCKED);
  const keys = mfaKeys();
  const [pending] = await q()<Row[]>`SELECT id, secret_enc FROM auth_user_mfa WHERE user_id = ${authUserId} AND status = 'pending'`;
  if (!pending) throw new Error('Start again: scan a new QR code.');
  const step = matchTotp(decryptSecret(String(pending.secret_enc), authUserId, keys.encryption), code, Date.now(), 0);
  if (step === null) {
    await recordAttempt(authUserId, false);
    throw new Error('That code is not right. Check the time on your phone and enter the code shown now.');
  }
  const recoveryCodes = newRecoveryCodes();
  await q().begin(async (tx) => {
    await tx`UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = ${step} WHERE id = ${String(pending.id)}::uuid AND status = 'pending'`;
    for (const c of recoveryCodes) {
      await tx`INSERT INTO auth_mfa_recovery_codes (mfa_id, code_hash) VALUES (${String(pending.id)}::uuid, ${hashRecoveryCode(c, keys.hashing)})`;
    }
    await tx`INSERT INTO auth_session_mfa (session_id, user_id, mfa_id, method) VALUES (${sessionId}, ${authUserId}, ${String(pending.id)}::uuid, 'enrolment')
             ON CONFLICT (session_id) DO NOTHING`;
  });
  await recordAttempt(authUserId, true);
  return { recoveryCodes };
}

/**
 * Checks a code from the authenticator or a recovery code against the person's active authenticator. Returns the
 * authenticator id and how it was confirmed; throws with a message for the person when wrong, used or locked.
 */
async function checkCode(authUserId: string, code: string): Promise<{ mfaId: string; method: 'totp' | 'recovery' }> {
  if ((await wrongCodesRecently(authUserId)) >= MAX_WRONG_CODES) throw new Error(LOCKED);
  const [m] = await q()<Row[]>`SELECT id, secret_enc, last_step FROM auth_user_mfa WHERE user_id = ${authUserId} AND status = 'active'`;
  if (!m) throw new Error('Two-factor sign-in is not on for this account.');
  const keys = mfaKeys();
  const mfaId = String(m.id);
  if (looksLikeRecoveryCode(code)) {
    const used = await q()<Row[]>`
      UPDATE auth_mfa_recovery_codes SET used_at = now()
       WHERE mfa_id = ${mfaId}::uuid AND code_hash = ${hashRecoveryCode(code, keys.hashing)} AND used_at IS NULL AND retired_at IS NULL
       RETURNING id`;
    if (used.length) {
      await recordAttempt(authUserId, true);
      return { mfaId, method: 'recovery' };
    }
  } else {
    const step = matchTotp(decryptSecret(String(m.secret_enc), authUserId, keys.encryption), code, Date.now(), Number(m.last_step ?? 0));
    if (step !== null) {
      // Only one request can take a step: a code is never accepted twice.
      const took = await q()<Row[]>`UPDATE auth_user_mfa SET last_step = ${step} WHERE id = ${mfaId}::uuid AND last_step < ${step} RETURNING id`;
      if (took.length) {
        await recordAttempt(authUserId, true);
        return { mfaId, method: 'totp' };
      }
    }
  }
  await recordAttempt(authUserId, false);
  throw new Error('That code is not right, or it was used already.');
}

/** The sign-in step: confirms this session with a code. */
export async function confirmSignInCode(authUserId: string, sessionId: string, code: string): Promise<{ method: 'totp' | 'recovery'; recoveryCodesLeft: number }> {
  const { mfaId, method } = await checkCode(authUserId, code);
  await q()`INSERT INTO auth_session_mfa (session_id, user_id, mfa_id, method) VALUES (${sessionId}, ${authUserId}, ${mfaId}::uuid, ${method})
            ON CONFLICT (session_id) DO NOTHING`;
  const overview = await twoFactorOverview(authUserId);
  return { method, recoveryCodesLeft: overview.recoveryCodesLeft };
}

/** Asks for a code again before something about money, in a session that is signed in already. Throws when it is wrong. */
export async function confirmSecondFactor(authUserId: string, code: string): Promise<void> {
  if (!code.trim()) throw new Error('Enter the code from your authenticator app.');
  await checkCode(authUserId, code.trim());
}

/** New recovery codes (with a code from the authenticator): the old unused ones stop working. */
export async function replaceRecoveryCodes(authUserId: string, code: string): Promise<string[]> {
  const { mfaId } = await checkCode(authUserId, code);
  const keys = mfaKeys();
  const codes = newRecoveryCodes();
  await q().begin(async (tx) => {
    await tx`UPDATE auth_mfa_recovery_codes SET retired_at = now() WHERE mfa_id = ${mfaId}::uuid AND retired_at IS NULL AND used_at IS NULL`;
    for (const c of codes) {
      await tx`INSERT INTO auth_mfa_recovery_codes (mfa_id, code_hash) VALUES (${mfaId}::uuid, ${hashRecoveryCode(c, keys.hashing)})`;
    }
  });
  return codes;
}

/** The person turns it off, with a code. Every session it confirmed must sign in again with the password only. */
export async function turnOffTwoFactor(authUserId: string, code: string): Promise<void> {
  const { mfaId } = await checkCode(authUserId, code);
  await q()`UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now(), disabled_by = ${authUserId}, disabled_reason = 'Turned off by the person'
            WHERE id = ${mfaId}::uuid AND status = 'active'`;
}

/** A BookOne operator turns it off for someone who lost their phone and recovery codes. Returns false when it was not on. */
export async function resetTwoFactorByOperator(targetAuthUserId: string, operatorAuthUserId: string, reason: string): Promise<boolean> {
  const why = reason.trim();
  if (!why) throw new Error('Give the reason: it is kept with the change.');
  const rows = await q()<Row[]>`
    UPDATE auth_user_mfa SET status = 'disabled', disabled_at = now(), disabled_by = ${operatorAuthUserId},
           disabled_reason = ${`Reset by BookOne: ${why.slice(0, 300)}`}
     WHERE user_id = ${targetAuthUserId} AND status <> 'disabled' RETURNING status`;
  return rows.length > 0;
}

/** For Control Room lists: which of these sign-in emails have two-factor on. */
export async function twoFactorOnForEmails(emails: string[]): Promise<Map<string, { authUserId: string; enabledAt: string }>> {
  const out = new Map<string, { authUserId: string; enabledAt: string }>();
  const clean = [...new Set(emails.map((e) => e.toLowerCase().trim()).filter(Boolean))];
  if (!clean.length) return out;
  try {
    const rows = await q()<Row[]>`
      SELECT lower(u.email) AS email, u.id, m.enabled_at FROM auth_users u
        JOIN auth_user_mfa m ON m.user_id = u.id AND m.status = 'active'
       WHERE lower(u.email) = ANY(${clean})`;
    for (const r of rows) {
      out.set(String(r.email), {
        authUserId: String(r.id),
        enabledAt: r.enabled_at instanceof Date ? r.enabled_at.toISOString() : String(r.enabled_at),
      });
    }
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }
  return out;
}

/** The sign-in login id for an email (to reset someone's two-factor from Control Room). */
export async function authUserIdForEmail(email: string): Promise<string | null> {
  const [r] = await q()<Row[]>`SELECT id FROM auth_users WHERE lower(email) = ${email.toLowerCase().trim()} LIMIT 1`;
  return r ? String(r.id) : null;
}
