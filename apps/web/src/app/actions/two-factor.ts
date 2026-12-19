'use server';

import {
  beginTwoFactorSetup,
  confirmSignInCode,
  confirmTwoFactorSetup,
  getSession,
  getSignInStep,
  replaceRecoveryCodes,
  skipDaysLeft,
  skipTwoFactorSetup,
  turnOffTwoFactor,
  twoFactorOverview,
  type TwoFactorOverview,
} from '@bookone/auth';
import { toQrDataUrl } from '@/lib/qr-dataurl';

/**
 * Two-factor sign-in (docs/PARTNER_PROGRAMME_DESIGN.md 19.1). Every action re-reads the sign-in session itself. Adding an
 * authenticator works with a password-only session only while the person has none (an operator is asked to add one at
 * sign-in); confirming a sign-in needs a session that owes a code; the rest need a full session.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function failure(error: unknown, fallback: string): { ok: false; error: string } {
  const message = error instanceof Error ? error.message : '';
  return { ok: false, error: message && message.length < 200 ? message : fallback };
}

/** Where the sign-in stands, for the login page. `skipDays` > 0: an operator may still choose "Skip for now". */
export async function signInStepAction(): Promise<{
  step: 'signed_out' | 'ok' | 'needs_code' | 'needs_setup';
  required: boolean;
  email: string;
  skipDays: number;
}> {
  const s = await getSignInStep();
  if (s.step === 'signed_out') return { step: 'signed_out', required: false, email: '', skipDays: 0 };
  const skipDays = s.step === 'needs_setup' ? await skipDaysLeft(s.authUserId) : 0;
  return { step: s.step, required: s.required, email: s.email, skipDays };
}

/** "Skip for now": an operator inside the grace period opens BookOne without two-factor, for this session. */
export async function skipTwoFactorSetupAction(): Promise<Result> {
  try {
    const s = await getSignInStep();
    if (s.step !== 'needs_setup') return { ok: false, error: 'Sign in again.' };
    await skipTwoFactorSetup(s.authUserId, s.sessionId);
    return { ok: true };
  } catch (error) {
    return failure(error, 'Could not skip two-factor sign-in.');
  }
}

export async function startTwoFactorSetupAction(): Promise<Result<{ secret: string; qr: string | null }>> {
  try {
    const s = await getSignInStep();
    if (s.step === 'signed_out') return { ok: false, error: 'Sign in again.' };
    if (s.step === 'needs_code') return { ok: false, error: 'Enter the code from your authenticator first.' };
    const { secret, uri } = await beginTwoFactorSetup(s.authUserId, s.email);
    return { ok: true, secret, qr: await toQrDataUrl(uri, 200) };
  } catch (error) {
    return failure(error, 'Could not start two-factor sign-in.');
  }
}

export async function confirmTwoFactorSetupAction(code: string): Promise<Result<{ recoveryCodes: string[] }>> {
  try {
    const s = await getSignInStep();
    if (s.step === 'signed_out') return { ok: false, error: 'Sign in again.' };
    if (s.step === 'needs_code') return { ok: false, error: 'Enter the code from your authenticator first.' };
    const { recoveryCodes } = await confirmTwoFactorSetup(s.authUserId, s.sessionId, String(code ?? ''));
    return { ok: true, recoveryCodes };
  } catch (error) {
    return failure(error, 'Could not turn on two-factor sign-in.');
  }
}

export async function confirmSignInCodeAction(code: string): Promise<Result<{ recoveryCodesLeft: number; usedRecovery: boolean }>> {
  try {
    const s = await getSignInStep();
    if (s.step === 'signed_out') return { ok: false, error: 'Sign in again.' };
    if (s.step !== 'needs_code') return { ok: true, recoveryCodesLeft: -1, usedRecovery: false };
    const r = await confirmSignInCode(s.authUserId, s.sessionId, String(code ?? ''));
    return { ok: true, recoveryCodesLeft: r.recoveryCodesLeft, usedRecovery: r.method === 'recovery' };
  } catch (error) {
    return failure(error, 'Could not check the code.');
  }
}

async function fullSession() {
  const session = await getSession();
  const s = await getSignInStep();
  if (!session || s.step !== 'ok') throw new Error('Sign in again.');
  return { user: session.user, authUserId: s.authUserId, required: s.required };
}

export async function twoFactorOverviewAction(): Promise<Result<TwoFactorOverview & { required: boolean }>> {
  try {
    const { authUserId, required } = await fullSession();
    return { ok: true, required, ...(await twoFactorOverview(authUserId)) };
  } catch (error) {
    return failure(error, 'Could not read two-factor sign-in.');
  }
}

export async function replaceRecoveryCodesAction(code: string): Promise<Result<{ recoveryCodes: string[] }>> {
  try {
    const { authUserId } = await fullSession();
    return { ok: true, recoveryCodes: await replaceRecoveryCodes(authUserId, String(code ?? '')) };
  } catch (error) {
    return failure(error, 'Could not make new recovery codes.');
  }
}

export async function turnOffTwoFactorAction(code: string): Promise<Result> {
  try {
    const { authUserId, required } = await fullSession();
    if (required) return { ok: false, error: 'BookOne operators keep two-factor sign-in on. Another operator can reset it if you lose your phone.' };
    await turnOffTwoFactor(authUserId, String(code ?? ''));
    return { ok: true };
  } catch (error) {
    return failure(error, 'Could not turn off two-factor sign-in.');
  }
}
