import { describe, expect, it } from 'vitest';
import { PREVIEW_HOURS, readPreviewToken, signPreviewToken } from '../src/storefront-preview';

const KEY = 'k'.repeat(40);
const tenantId = '11111111-1111-1111-1111-111111111111';
const siteId = '22222222-2222-2222-2222-222222222222';
const now = Date.parse('2026-12-17T10:00:00.000Z');

describe('R2d draft preview links (design section 8: draft, preview only, at a secret link)', () => {
  it('signs a website for a few hours and reads it back', () => {
    const token = signPreviewToken({ tenantId, siteId }, KEY, now);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(readPreviewToken(token, KEY, now + 60_000)).toEqual({ tenantId, siteId, expiresAt: now + PREVIEW_HOURS * 3_600_000 });
  });

  it('refuses an expired link', () => {
    const token = signPreviewToken({ tenantId, siteId }, KEY, now);
    expect(readPreviewToken(token, KEY, now + PREVIEW_HOURS * 3_600_000 + 1)).toBeNull();
  });

  it('refuses a changed website, another key, rubbish and empty values', () => {
    const token = signPreviewToken({ tenantId, siteId }, KEY, now);
    const [body, sig] = token.split('.');
    const other = Buffer.from(JSON.stringify({ t: tenantId, s: '33333333-3333-3333-3333-333333333333', e: now + 3_600_000 })).toString('base64url');
    expect(readPreviewToken(`${other}.${sig}`, KEY, now)).toBeNull();
    expect(readPreviewToken(token, 'x'.repeat(40), now)).toBeNull();
    expect(readPreviewToken(`${body}.`, KEY, now)).toBeNull();
    expect(readPreviewToken('nonsense', KEY, now)).toBeNull();
    expect(readPreviewToken('', KEY, now)).toBeNull();
    expect(readPreviewToken(null, KEY, now)).toBeNull();
    expect(readPreviewToken('a'.repeat(5000), KEY, now)).toBeNull();
  });

  it('needs a key of at least 32 characters', () => {
    expect(() => signPreviewToken({ tenantId, siteId }, 'short', now)).toThrow();
    expect(readPreviewToken(signPreviewToken({ tenantId, siteId }, KEY, now), 'short', now)).toBeNull();
  });

  it('refuses ids that are not uuids', () => {
    expect(() => signPreviewToken({ tenantId: 'x', siteId }, KEY, now)).toThrow();
  });
});
