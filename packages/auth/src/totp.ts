import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Two-factor building blocks (docs/PARTNER_PROGRAMME_DESIGN.md 19.1, 19.3): authenticator codes (TOTP, RFC 6238: HMAC-SHA1,
 * 30-second steps, 6 digits), the secret's encryption at rest (AES-256-GCM) and recovery codes (keyed hashes). Own code,
 * no dependency. Pure functions; the database side is in two-factor.ts.
 */

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Codes from one step before and after are accepted too, for a phone clock a little off. */
export const TOTP_WINDOW = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error('Not a base32 secret.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new authenticator secret: 20 random bytes, base32 (what authenticator apps expect). */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const code = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(code % 10 ** digits).padStart(digits, '0');
}

export function totpStep(atMs: number): number {
  return Math.floor(atMs / 1000 / TOTP_STEP_SECONDS);
}

export function totpCode(secretBase32: string, atMs: number, digits = TOTP_DIGITS): string {
  return hotp(base32Decode(secretBase32), totpStep(atMs), digits);
}

/**
 * The step a code belongs to, when it is valid now (within the window) and later than `lastStep`, the step last accepted;
 * otherwise null. A code is never accepted twice.
 */
export function matchTotp(secretBase32: string, code: string, atMs: number, lastStep: number): number | null {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const secret = base32Decode(secretBase32);
  const now = totpStep(atMs);
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta += 1) {
    const step = now + delta;
    if (step <= lastStep) continue;
    const expected = Buffer.from(hotp(secret, step));
    if (timingSafeEqual(expected, Buffer.from(clean))) return step;
  }
  return null;
}

/** The link an authenticator app reads from the QR code. */
export function otpauthUri(secretBase32: string, account: string, issuer = 'BookOne'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---------- Keys ----------

/**
 * The keys come from the environment, never the database: MFA_ENCRYPTION_KEY (32 bytes, base64 or hex) when set, otherwise
 * derived from the sign-in secret (BETTER_AUTH_SECRET / AUTH_SECRET) with HKDF. Changing either makes stored secrets
 * unreadable, so people would set up their authenticator again.
 */
export function mfaKeys(env: Record<string, string | undefined> = process.env): {
  encryption: Buffer;
  hashing: Buffer;
} {
  const raw = env.MFA_ENCRYPTION_KEY?.trim();
  let root: Buffer;
  if (raw) {
    root = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (root.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must be 32 bytes (base64 or 64 hex characters).');
  } else {
    const secret = env.BETTER_AUTH_SECRET?.trim() || env.AUTH_SECRET?.trim();
    if (!secret) throw new Error('Two-factor sign-in needs MFA_ENCRYPTION_KEY or the sign-in secret (BETTER_AUTH_SECRET).');
    root = Buffer.from(hkdfSync('sha256', secret, 'bookone', 'bookone-mfa-root-v1', 32));
  }
  return {
    encryption: Buffer.from(hkdfSync('sha256', root, 'bookone', 'mfa-secret-encryption-v1', 32)),
    hashing: Buffer.from(hkdfSync('sha256', root, 'bookone', 'mfa-recovery-hash-v1', 32)),
  };
}

const b64u = (b: Buffer) => b.toString('base64url');

/** AES-256-GCM: `v1.<iv>.<tag>.<ciphertext>`, base64url. The person's id is bound in, so a secret cannot be moved to someone else. */
export function encryptSecret(secretBase32: string, userId: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`bookone-mfa:${userId}`));
  const ct = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  return `v1.${b64u(iv)}.${b64u(cipher.getAuthTag())}.${b64u(ct)}`;
}

export function decryptSecret(stored: string, userId: string, key: Buffer): string {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unknown two-factor secret format.');
  const [, iv, tag, ct] = parts as [string, string, string, string];
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(`bookone-mfa:${userId}`));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

// ---------- Recovery codes ----------

export const RECOVERY_CODE_COUNT = 10;
// No 0/O, 1/I/L: easy to read back from paper.
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Ten codes like `K7QM-3XRA`, shown once. */
export function newRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from({ length: 8 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
}

export function normaliseRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function looksLikeRecoveryCode(code: string): boolean {
  return normaliseRecoveryCode(code).length === 8 && !/^\d+$/.test(normaliseRecoveryCode(code));
}

/** HMAC-SHA256 with the hashing key, hex: a stolen database cannot be checked against guesses. */
export function hashRecoveryCode(code: string, key: Buffer): string {
  return createHmac('sha256', key).update(normaliseRecoveryCode(code)).digest('hex');
}
