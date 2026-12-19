import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, hashField, maskTail, partnerDataKeys } from '../src/crypto';
import { hubCan, normaliseAccountNo, normaliseNic, normalisePhone, normaliseRegNo } from '../src';

const env = { BETTER_AUTH_SECRET: 'test-secret-for-partner-fields' };

describe('partner fields', () => {
  it('derives keys from PARTNER_DATA_KEY or the sign-in secret', () => {
    const a = partnerDataKeys(env);
    expect(a.encryption.length).toBe(32);
    expect(a.encryption.equals(a.hashing)).toBe(false);
    const b = partnerDataKeys({ PARTNER_DATA_KEY: 'ab'.repeat(32) });
    expect(b.encryption.equals(a.encryption)).toBe(false);
    expect(() => partnerDataKeys({ PARTNER_DATA_KEY: 'short' })).toThrow(/32 bytes/);
    expect(() => partnerDataKeys({})).toThrow(/PARTNER_DATA_KEY/);
  });

  it('encrypts bound to the partner and field; the hash matches the same number anywhere', () => {
    const k = partnerDataKeys(env);
    const enc = encryptField('199012345678', 'nic', 'p1', k.encryption);
    expect(enc).toMatch(/^v1\./);
    expect(decryptField(enc, 'nic', 'p1', k.encryption)).toBe('199012345678');
    expect(() => decryptField(enc, 'nic', 'p2', k.encryption)).toThrow();
    expect(() => decryptField(enc, 'reg_no', 'p1', k.encryption)).toThrow();
    expect(hashField('199012345678', 'nic', k.hashing)).toBe(hashField('199012345678', 'nic', k.hashing));
    expect(hashField('199012345678', 'nic', k.hashing)).not.toBe(hashField('199012345678', 'account_no', k.hashing));
    expect(hashField('x', 'nic', k.hashing)).toMatch(/^[0-9a-f]{64}$/);
    expect(maskTail('0012345678')).toBe('•••• 5678');
  });
});

describe('partner input', () => {
  it('normalises NIC, registration, account and phone numbers', () => {
    expect(normaliseNic('901234567v')).toBe('901234567V');
    expect(normaliseNic('1990 1234 5678')).toBe('199012345678');
    expect(normaliseNic('N1234567')).toBe('N1234567');
    expect(normaliseNic('12345')).toBeNull();
    expect(normaliseRegNo('pv 12345')).toBe('PV12345');
    expect(normaliseRegNo('x')).toBeNull();
    expect(normaliseAccountNo('0012-3456-78')).toBe('0012345678');
    expect(normaliseAccountNo('12ab')).toBeNull();
    expect(normalisePhone('+94 77 123 4567')).toBe('+94771234567');
    expect(normalisePhone('123')).toBeNull();
  });

  it('lets only the owner change bank details, owners and admins manage the team', () => {
    expect(hubCan('owner', 'bank')).toBe(true);
    expect(hubCan('admin', 'bank')).toBe(false);
    expect(hubCan('admin', 'team')).toBe(true);
    expect(hubCan('agent', 'team')).toBe(false);
    expect(hubCan('finance', 'money')).toBe(true);
    expect(hubCan('agent', 'money')).toBe(false);
  });
});
