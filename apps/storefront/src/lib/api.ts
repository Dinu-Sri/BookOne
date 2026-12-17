import 'server-only';
import type { ApiError } from './types';

/**
 * The shop's only way to BookOne: the Storefront API, server to server over the internal network (design 5.3 and 11). The
 * shop holds one secret and no database login. Browsers never call the API; they call this app.
 *
 * Reads that are the same for every shopper (the website, product lists, categories) are cached for a minute, so a price
 * change shows within a minute. Stock on a product page, quotes, checkout and tracking are never cached.
 */
export type CallContext = { host: string; ip: string; preview: string | null };

export function apiBase(): string {
  return (process.env.STOREFRONT_API_URL ?? 'http://web:3100').replace(/\/$/, '');
}

function headers(ctx: CallContext, live: boolean): Record<string, string> {
  const h: Record<string, string> = {
    Authorization: `Bearer ${process.env.STOREFRONT_SERVICE_KEY ?? ''}`,
    'X-Storefront-Host': ctx.host,
    Accept: 'application/json',
  };
  // Cached reads carry no shopper IP, so one cached copy serves everyone; live calls carry it for limits and the robot check.
  if (live) h['X-Storefront-Client-Ip'] = ctx.ip;
  if (ctx.preview) h['X-Storefront-Preview'] = ctx.preview;
  return h;
}

export type ApiResult<T> = ({ ok: true } & T) | ApiError;

async function read<T>(res: Response): Promise<ApiResult<T>> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && body && body.ok !== false) return body as { ok: true } & T;
  return {
    ok: false,
    status: res.status,
    code: typeof body?.code === 'string' ? body.code : 'UNSUPPORTED',
    error: typeof body?.error === 'string' ? body.error : 'The shop could not do this just now. Try again.',
    fields: (body?.fields as Record<string, string> | undefined) ?? undefined,
    details: (body?.details as Record<string, unknown> | undefined) ?? (body?.quoteRefusal ? { quoteRefusal: body.quoteRefusal } : undefined),
  };
}

function unreachable(): ApiError {
  return { ok: false, status: 503, code: 'UNSUPPORTED', error: 'The shop is not answering just now. Try again in a minute.' };
}

export async function apiGet<T>(ctx: CallContext, path: string, opts: { live?: boolean } = {}): Promise<ApiResult<T>> {
  const live = opts.live === true || Boolean(ctx.preview);
  try {
    const res = await fetch(`${apiBase()}/api/storefront/v1/${path}`, {
      headers: headers(ctx, live),
      ...(live ? { cache: 'no-store' as const } : { next: { revalidate: 60, tags: [`shop:${ctx.host}`] } }),
      signal: AbortSignal.timeout(10_000),
    });
    return await read<T>(res);
  } catch {
    return unreachable();
  }
}

export async function apiPost<T>(ctx: CallContext, path: string, body: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${apiBase()}/api/storefront/v1/${path}`, {
      method: 'POST',
      headers: { ...headers(ctx, true), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    return await read<T>(res);
  } catch {
    return unreachable();
  }
}
