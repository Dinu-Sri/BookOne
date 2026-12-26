/**
 * The shop's content security policy (design 5.1 safeguard 4: shops have their own headers, apart from the ERP's). Shops run
 * only BookOne's template code, so scripts need this request's nonce; the one outside script is Cloudflare Turnstile on the
 * checkout, and a form may go only to this shop or to PayHere's payment page. Images come from BookOne's media address over https. No page may frame a shop.
 */
import { PAYHERE_ORIGINS } from './pay';

export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

export function buildCsp(nonce: string, opts: { dev?: boolean } = {}): string {
  const dev = opts.dev === true;
  const directives: [string, string[]][] = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", TURNSTILE_ORIGIN, ...(dev ? ["'unsafe-eval'"] : [])]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'https:', ...(dev ? ['http:'] : [])]],
    ['font-src', ["'self'"]],
    ['connect-src', ["'self'", TURNSTILE_ORIGIN, ...(dev ? ['ws:'] : [])]],
    ['frame-src', [TURNSTILE_ORIGIN]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'", ...PAYHERE_ORIGINS]],
    ['object-src', ["'none'"]],
  ];
  const text = directives.map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
  return dev ? text : `${text}; upgrade-insecure-requests`;
}
