/**
 * The ERP session cookie (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.1, safeguard 1; release R2d). Shops run on
 * `{site}.bookone.lk`, beside the ERP at `app.bookone.lk`. On https the session cookie is `__Host-better-auth.session_token`:
 * Secure, Path=/ and no Domain, so a page on a shop address can neither overwrite nor plant an ERP session. Local http
 * development keeps the plain name, because browsers refuse `__Host-` cookies without https.
 *
 * Better Auth adds its own `__Secure-` prefix when `useSecureCookies` is on, so it is turned off here and the prefix is part
 * of the name, with `secure` set on every cookie.
 */
type AdvancedCookieOptions = {
  useSecureCookies?: boolean;
  cookiePrefix?: string;
  defaultCookieAttributes?: { secure?: boolean; path?: string };
};

export function sessionCookieOptions(baseURL: string | undefined): AdvancedCookieOptions | undefined {
  if (!baseURL?.startsWith('https://')) return undefined;
  return { useSecureCookies: false, cookiePrefix: '__Host-better-auth', defaultCookieAttributes: { secure: true, path: '/' } };
}

/** Every name the session cookie has had: the middleware looks for any of them, and sign out clears them all. */
export const SESSION_COOKIE_NAMES = [
  '__Host-better-auth.session_token',
  'better-auth.session_token',
  '__Secure-better-auth.session_token',
] as const;
