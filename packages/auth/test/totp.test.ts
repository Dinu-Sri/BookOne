import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  hashRecoveryCode,
  hotp,
  looksLikeRecoveryCode,
  matchTotp,
  mfaKeys,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
  totpCode,
  totpStep,
} from '../src/totp';

// RFC 6238 appendix B: the SHA1 secret is the ASCII "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('authenticator codes (RFC 6238)', () => {
  it('matches the published SHA1 test values', () => {
    expect(hotp(base32Decode(RFC_SECRET), totpStep(59_000), 8)).toBe('94287082');
    expect(totpCode(RFC_SECRET, 1_111_111_109_000, 8)).toBe('07081804');
    expect(totpCode(RFC_SECRET, 1_234_567_890_000, 8)).toBe('89005924');
    expect(totpCode(RFC_SECRET, 2_000_000_000_000, 8)).toBe('69279037');
    expect(totpCode(RFC_SECRET, 59_000)).toBe('287082');
  });
  it('round-trips base32 and makes 20-byte secrets', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
    expect(base32Encode(base32Decode('JBSWY3DPEHPK3PXP'))).toBe('JBSWY3DPEHPK3PXP');
  });
  it('accepts the step before and after, never an older step or the same step twice', () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, now);
    expect(matchTotp(RFC_SECRET, code, now, 0)).toBe(step);
    expect(matchTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 30_000), now, 0)).toBe(step - 1);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, now + 30_000), now, 0)).toBe(step + 1);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 90_000), now, 0)).toBeNull();
    expect(matchTotp(RFC_SECRET, '12345', now, 0)).toBeNull();
    expect(matchTotp(RFC_SECRET, ` ${code.slice(0, 3)} ${code.slice(3)} `, now, 0)).toBe(step);
  });
  it('builds the otpauth link authenticator apps read', () => {
    expect(otpauthUri('JBSWY3DPEHPK3PXP', 'pat@example.com')).toBe(
      'otpauth://totp/BookOne%3Apat%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=BookOne&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('secret encryption and recovery codes', () => {
  const keys = mfaKeys({ BETTER_AUTH_SECRET: 'test-secret-for-ci-only' });

  it('derives stable keys from the sign-in secret, or uses MFA_ENCRYPTION_KEY', () => {
    expect(mfaKeys({ BETTER_AUTH_SECRET: 'test-secret-for-ci-only' }).encryption.equals(keys.encryption)).toBe(true);
    expect(keys.encryption.equals(keys.hashing)).toBe(false);
    const own = mfaKeys({ MFA_ENCRYPTION_KEY: 'a'.repeat(64), BETTER_AUTH_SECRET: 'x' });
    expect(own.encryption.equals(keys.encryption)).toBe(false);
    expect(() => mfaKeys({ MFA_ENCRYPTION_KEY: 'short' })).toThrow(/32 bytes/);
    expect(() => mfaKeys({})).toThrow(/MFA_ENCRYPTION_KEY/);
  });
  it('encrypts with AES-256-GCM bound to the person; tampering or another person fails', () => {
    const stored = encryptSecret('JBSWY3DPEHPK3PXP', 'user-1', keys.encryption);
    expect(stored).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(stored, 'user-1', keys.encryption)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptSecret(stored, 'user-2', keys.encryption)).toThrow();
    const parts = stored.split('.');
    const bad = [parts[0], parts[1], parts[2], Buffer.from('XXXXXXXXXXXXXXXX').toString('base64url')].join('.');
    expect(() => decryptSecret(bad, 'user-1', keys.encryption)).toThrow();
    expect(() => decryptSecret(stored, 'user-1', keys.hashing)).toThrow();
  });
  it('makes ten readable recovery codes and hashes them case- and dash-insensitively', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    const h = hashRecoveryCode(codes[0]!, keys.hashing);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRecoveryCode(codes[0]!.toLowerCase().replace('-', ' '), keys.hashing)).toBe(h);
    expect(looksLikeRecoveryCode(codes[0]!)).toBe(true);
    expect(looksLikeRecoveryCode('123456')).toBe(false);
  });
});
