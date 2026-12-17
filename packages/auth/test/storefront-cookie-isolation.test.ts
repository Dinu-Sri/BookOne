import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getCookies } from 'better-auth/cookies';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAMES, sessionCookieOptions } from '../src/session-cookie';

/**
 * Brand websites R2d (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.1 safeguards 1 and 2): shops on `{site}.bookone.lk` share the
 * ERP's domain, so a shop page must not be able to plant or overwrite an ERP session cookie.
 */
const root = path.resolve(__dirname, '../../..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

describe('ERP session cookie on a shared domain', () => {
  it('is __Host- on https: Secure, Path=/, no Domain', () => {
    const base = 'https://app.bookone.lk';
    const cookies = getCookies({ baseURL: base, advanced: sessionCookieOptions(base) });
    expect(cookies.sessionToken.name).toBe('__Host-better-auth.session_token');
    expect(cookies.sessionToken.attributes.secure).toBe(true);
    expect(cookies.sessionToken.attributes.path).toBe('/');
    expect(cookies.sessionToken.attributes.domain).toBeUndefined();
    for (const c of [cookies.sessionData, cookies.dontRememberToken, cookies.accountData]) {
      expect(c.name.startsWith('__Host-')).toBe(true);
      expect(c.attributes.domain).toBeUndefined();
    }
  });

  it('keeps the plain name on http (local development)', () => {
    const base = 'http://localhost:3100';
    const cookies = getCookies({ baseURL: base, advanced: sessionCookieOptions(base) });
    expect(cookies.sessionToken.name).toBe('better-auth.session_token');
  });

  it('is the name the middleware and sign out know', () => {
    expect(SESSION_COOKIE_NAMES).toContain('__Host-better-auth.session_token');
    expect(SESSION_COOKIE_NAMES).toContain('better-auth.session_token');
    const middleware = readFileSync(path.join(root, 'apps/web/src/middleware.ts'), 'utf8');
    const signOut = readFileSync(path.join(root, 'apps/web/src/app/actions/auth-session.ts'), 'utf8');
    // The middleware keeps its own list (it runs on the edge and imports nothing from @bookone/auth).
    for (const name of SESSION_COOKIE_NAMES) {
      expect(middleware).toContain(`'${name}'`);
      expect(signOut).toContain(`'${name}'`);
    }
    const auth = readFileSync(path.join(root, 'packages/auth/src/auth.ts'), 'utf8');
    expect(auth).toMatch(/advanced:\s*sessionCookieOptions\(/);
    expect(auth).not.toMatch(/crossSubDomainCookies/);
  });

  it('no ERP cookie is ever set with a Domain', () => {
    const files = [...walk(path.join(root, 'apps/web/src')), ...walk(path.join(root, 'packages/auth/src'))];
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      // Any cookie write that names a domain: `domain:` inside an options object near a cookie set, or a raw Set-Cookie header.
      if (/\.set\([^)]*\bdomain\s*:/s.test(text) && /cookie/i.test(text)) offenders.push(path.relative(root, f));
      if (/Set-Cookie[^\n]*Domain=/i.test(text)) offenders.push(path.relative(root, f));
      if (/crossSubDomainCookies/.test(text)) offenders.push(path.relative(root, f));
    }
    expect(offenders).toEqual([]);
  });
});
