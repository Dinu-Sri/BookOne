import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Partner identity and bank numbers (docs/PARTNER_PROGRAMME_DESIGN.md 15.1, 19.3): stored encrypted (AES-256-GCM,
 * `v1.<iv>.<tag>.<ciphertext>` base64url, bound to the partner and the field) with a keyed hash (HMAC-SHA256, hex) for
 * duplicate and self-referral matching. The keys come from the environment, never the database: PARTNER_DATA_KEY
 * (32 bytes, base64 or 64 hex characters) when set, otherwise derived from the sign-in secret with HKDF.
 */
/** `services`: messages and files of confidential marketplace orders (legal), apart from the partner's own details. */
export type PartnerDataKeys = { encryption: Buffer; hashing: Buffer; services: Buffer };

export function partnerDataKeys(env: Record<string, string | undefined> = process.env): PartnerDataKeys {
  const raw = env.PARTNER_DATA_KEY?.trim();
  let root: Buffer;
  if (raw) {
    root = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (root.length !== 32) throw new Error('PARTNER_DATA_KEY must be 32 bytes (base64 or 64 hex characters).');
  } else {
    const secret = env.BETTER_AUTH_SECRET?.trim() || env.AUTH_SECRET?.trim();
    if (!secret) throw new Error('Partner details need PARTNER_DATA_KEY or the sign-in secret (BETTER_AUTH_SECRET).');
    root = Buffer.from(hkdfSync('sha256', secret, 'bookone', 'bookone-partner-root-v1', 32));
  }
  return {
    encryption: Buffer.from(hkdfSync('sha256', root, 'bookone', 'partner-field-encryption-v1', 32)),
    hashing: Buffer.from(hkdfSync('sha256', root, 'bookone', 'partner-field-hash-v1', 32)),
    services: Buffer.from(hkdfSync('sha256', root, 'bookone', 'service-order-content-v1', 32)),
  };
}

export type PartnerField = 'nic' | 'reg_no' | 'account_no' | 'phone' | 'gateway_secret' | 'service_message';

const aad = (field: PartnerField, scope: string) => Buffer.from(`bookone-partner:${field}:${scope}`);

/** Encrypts a normalised value; `scope` (the partner id) is bound in, so a value cannot be moved to another partner. */
export function encryptField(value: string, field: PartnerField, scope: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(field, scope));
  const ct = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ct.toString('base64url')}`;
}

export function decryptField(stored: string, field: PartnerField, scope: string, key: Buffer): string {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unknown partner field format.');
  const [, iv, tag, ct] = parts as [string, string, string, string];
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(aad(field, scope));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

/** The matching hash of a normalised value: the same number gives the same hash for every partner. */
export function hashField(value: string, field: PartnerField, key: Buffer): string {
  return createHmac('sha256', key).update(`${field}:${value}`).digest('hex');
}

/** Shows only the end of a number: "•••• 1234". */
export function maskTail(value: string, keep = 4): string {
  return `•••• ${value.slice(-keep)}`;
}
