/**
 * Provider API keys at rest (docs/AI_AGENTS_DESIGN.md section 8.4): AES-256-GCM under PLATFORM_SECRETS_KEY, a 12-byte random
 * nonce per key, the provider name as associated data (a key saved for one provider cannot be read as another's), and only
 * the last four characters kept in clear for the screen. node:crypto only.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export type SealedSecret = { ciphertext: Buffer; nonce: Buffer; tag: Buffer; last4: string };

/** PLATFORM_SECRETS_KEY: 32 bytes as 64 hex characters or base64. */
export function parseSecretsKey(raw: string | undefined | null): Buffer {
  const value = (raw ?? '').trim();
  if (!value) throw new Error('PLATFORM_SECRETS_KEY is not set on the server.');
  const key = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('PLATFORM_SECRETS_KEY must be 32 bytes (64 hex characters or base64).');
  return key;
}

export function sealSecret(plain: string, provider: string, key: Buffer): SealedSecret {
  const value = plain.trim();
  if (value.length < 8) throw new Error('That key is too short to be a provider API key.');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(`bookone-ai-provider:${provider}`));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { ciphertext, nonce, tag: cipher.getAuthTag(), last4: value.slice(-4) };
}

export function openSecret(sealed: { ciphertext: Buffer; nonce: Buffer; tag: Buffer }, provider: string, key: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce);
  decipher.setAAD(Buffer.from(`bookone-ai-provider:${provider}`));
  decipher.setAuthTag(sealed.tag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
}
