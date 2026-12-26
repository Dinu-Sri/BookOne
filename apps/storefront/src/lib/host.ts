/**
 * Which shop a request is for: the address the shopper used (design 5.3 "Host → site"). The ERP decides what lives there; the
 * shop only passes the address on. Locally, `{site}.localhost:3200` stands for `{site}.{STOREFRONT_BASE_DOMAIN}` so a shop
 * can be opened without DNS (browsers send *.localhost to this computer).
 */
const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normaliseHost(raw: string | null | undefined): string | null {
  const host = (raw ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host.length > 253 || !HOST.test(host)) return null;
  return host;
}

export function shopHost(raw: string | null | undefined, env: { NODE_ENV?: string; STOREFRONT_BASE_DOMAIN?: string }): string | null {
  const host = normaliseHost(raw);
  if (!host) return null;
  if (env.NODE_ENV !== 'production' && host.endsWith('.localhost')) {
    const site = host.slice(0, -'.localhost'.length);
    if (!site || site.includes('.')) return null;
    const base = (env.STOREFRONT_BASE_DOMAIN ?? '').trim().toLowerCase() || 'bookone.lk';
    return `${site}.${base}`;
  }
  return host;
}

/**
 * The shop's main address, when this request came to another of its addresses (design 5.2 step 4). Null in a preview and outside
 * production, where addresses are stand-ins.
 */
export function mainAddress(host: string, primaryHost: string | null, path: string | null, opts: { production: boolean; preview: boolean }): string | null {
  if (!opts.production || opts.preview || !primaryHost || primaryHost === host || normaliseHost(primaryHost) !== primaryHost) return null;
  const clean = path && /^\/(?![/\\])/.test(path) ? path : '/';
  return `https://${primaryHost}${clean}`;
}

/** The shopper's IP as Cloudflare and Traefik pass it, for the ERP's limits and the robot check. Never trusted for anything else. */
export function clientIp(get: (name: string) => string | null): string {
  const cf = get('cf-connecting-ip')?.trim();
  if (cf) return cf.slice(0, 64);
  const fwd = get('x-forwarded-for')?.split(',')[0]?.trim();
  if (fwd) return fwd.slice(0, 64);
  return get('x-real-ip')?.trim().slice(0, 64) || 'unknown';
}
