import 'server-only';
import { db, pgClient, sql, tenantAccessState, withTenantContext } from '@bookone/db';
import { checkOwnDomain, readHostname, type HostnameState } from '@bookone/commerce';
import { storefrontBaseDomain } from '@/lib/storefront-sites';

/**
 * A brand's own web address through Cloudflare for SaaS (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.2, release R3). Off until the owner
 * sets CLOUDFLARE_SAAS_API_TOKEN (permission: SSL and Certificates, on that zone only) and CLOUDFLARE_SAAS_ZONE_ID. The address must
 * be unique across BookOne (unique index), G25 keeps its host and website, and only a working address opens a shop.
 */
const API = 'https://api.cloudflare.com/client/v4';
type Row = Record<string, unknown>;
const rows = async (q: ReturnType<typeof sql>) => (await db().execute(q)) as unknown as Row[];

const saas = () => {
  const token = (process.env.CLOUDFLARE_SAAS_API_TOKEN ?? '').trim();
  const zone = (process.env.CLOUDFLARE_SAAS_ZONE_ID ?? '').trim();
  return token && /^[a-f0-9]{32}$/i.test(zone) ? { token, zone } : null;
};
export const ownDomainsOn = () => saas() !== null;
/** Where the brand's CNAME record points. */
export const ownDomainTarget = () => (process.env.CLOUDFLARE_SAAS_TARGET ?? '').trim().toLowerCase() || `customers.${storefrontBaseDomain()}`;

class CloudflareError extends Error {
  constructor(readonly status: number, readonly codes: number[], message: string) {
    super(message);
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const c = saas();
  if (!c) throw new Error('Own web addresses are not switched on for this server yet.');
  const res = await fetch(`${API}/zones/${c.zone}/custom_hostnames${path}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  });
  const out = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { code?: number; message?: string }[] } | null;
  if (!res.ok || !out?.success) throw new CloudflareError(res.status, (out?.errors ?? []).map((e) => Number(e.code)), out?.errors?.[0]?.message ?? `HTTP ${res.status}`);
  return out.result as T;
}

type Answer = Parameters<typeof readHostname>[0];
const SSL = { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } };

/** Asks Cloudflare for the address; one left over from an earlier try is taken up again (our own index allows one website). */
async function createHostname(host: string): Promise<HostnameState> {
  try {
    return readHostname(await call<Answer>('POST', '', { hostname: host, ssl: SSL }));
  } catch (error) {
    if (!(error instanceof CloudflareError) || error.status === 401 || error.status === 403 || error.status >= 500) throw error;
    const [found] = await call<Answer[]>('GET', `?hostname=${encodeURIComponent(host)}`);
    if (!found) throw error;
    return readHostname(found);
  }
}

const plain = (error: unknown) => {
  console.error('[shop-domains]', error instanceof Error ? error.message : error);
  return error instanceof CloudflareError && error.status < 500 && error.status !== 401 && error.status !== 403
    ? `Cloudflare did not accept this address: ${error.message.slice(0, 200)}`
    : 'The address service did not answer. Try again in a few minutes.';
};

/** Keeps what Cloudflare said. A failed address stops being the main one, so shoppers are never sent to it. */
async function keepState(id: string, siteId: string, s: HostnameState): Promise<void> {
  await db().execute(sql`
    UPDATE storefront_site_hosts SET status = ${s.state}, is_primary = is_primary AND ${s.state === 'active'}, cloudflare_hostname_id = ${s.id || null},
           verify_name = ${s.verify?.name.slice(0, 255) ?? null}, verify_value = ${s.verify?.value.slice(0, 255) ?? null}, last_error = ${s.reason}, last_check_at = now(), updated_at = now()
     WHERE id = ${id}::uuid AND status <> 'removed'`);
  await bookOneAddressLeads(siteId);
}

/** When no address leads, the BookOne address does. */
async function bookOneAddressLeads(siteId: string): Promise<void> {
  await db().execute(sql`
    UPDATE storefront_site_hosts SET is_primary = true, updated_at = now()
     WHERE id = (SELECT id FROM storefront_site_hosts WHERE site_id = ${siteId}::uuid AND kind = 'subdomain' AND status = 'active' ORDER BY created_at DESC LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM storefront_site_hosts WHERE site_id = ${siteId}::uuid AND is_primary AND status <> 'removed')`);
}

export type OwnDomain = { id: string; host: string; siteId: string; status: string; cloudflareId: string | null };

async function ownDomain(siteId: string, hostId: string): Promise<OwnDomain> {
  const [h] = await rows(sql`SELECT id, host, site_id, status, cloudflare_hostname_id FROM storefront_site_hosts WHERE id = ${hostId}::uuid AND site_id = ${siteId}::uuid AND kind = 'custom' AND status <> 'removed'`);
  if (!h) throw new Error('This address was not found.');
  return { id: String(h.id), host: String(h.host), siteId: String(h.site_id), status: String(h.status), cloudflareId: h.cloudflare_hostname_id ? String(h.cloudflare_hostname_id) : null };
}

/** Adds an own address: kept first, so two people cannot take it, then asked for at Cloudflare. */
export async function addOwnDomain(tenantId: string, siteId: string, typed: string): Promise<{ host: string }> {
  if (!ownDomainsOn()) throw new Error('Own web addresses are not switched on for this server yet.');
  const erp = (process.env.AUTH_URL ?? '').replace(/^https?:\/\//, '').replace(/[:/].*$/, '');
  const checked = checkOwnDomain(typed, [storefrontBaseDomain(), 'bookone.lk', erp]);
  if (!checked.ok) throw new Error(checked.message);
  const host = checked.host;
  const [open] = await rows(sql`SELECT count(*)::int AS n FROM storefront_site_hosts WHERE site_id = ${siteId}::uuid AND kind = 'custom' AND status <> 'removed'`);
  if (Number(open?.n) >= 5) throw new Error('A website has at most 5 own addresses. Remove one first.');
  const [made] = await rows(sql`
    INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, status) VALUES (${tenantId}::uuid, ${siteId}::uuid, ${host}, 'custom', 'pending')
    ON CONFLICT (host) WHERE status <> 'removed' DO NOTHING RETURNING id`);
  if (!made) throw new Error(`${host} is already used by a BookOne website. If it is your domain, contact BookOne support.`);
  try {
    await keepState(String(made.id), siteId, await createHostname(host));
  } catch (error) {
    await db().execute(sql`UPDATE storefront_site_hosts SET status = 'removed', last_error = 'Not accepted', updated_at = now() WHERE id = ${String(made.id)}::uuid`);
    throw new Error(plain(error));
  }
  return { host };
}

/** Looks again now. `ask` also tells Cloudflare to try the certificate again. */
export async function checkOwnDomainNow(siteId: string, hostId: string, ask = true): Promise<HostnameState> {
  const h = await ownDomain(siteId, hostId);
  try {
    let state = h.cloudflareId ? readHostname(await call<Answer>('GET', `/${h.cloudflareId}`)) : await createHostname(h.host);
    if (state.state !== 'active' && (ask || state.retry)) state = readHostname(await call<Answer>('PATCH', `/${state.id}`, { ssl: SSL }));
    await keepState(h.id, siteId, state);
    return state;
  } catch (error) {
    if (error instanceof CloudflareError && error.status === 404) {
      const gone: HostnameState = { id: '', state: 'failed', reason: 'Cloudflare no longer knows this address. Remove it and add it again.', verify: null, retry: false };
      await keepState(h.id, siteId, gone);
      return gone;
    }
    await db().execute(sql`UPDATE storefront_site_hosts SET last_check_at = now() WHERE id = ${h.id}::uuid`);
    throw new Error(plain(error));
  }
}

/** The address search engines and shoppers see; every other address of the website leads to it. */
export async function makeMainAddress(siteId: string, hostId: string): Promise<string> {
  const [h] = await rows(sql`SELECT host, status FROM storefront_site_hosts WHERE id = ${hostId}::uuid AND site_id = ${siteId}::uuid`);
  if (h?.status !== 'active') throw new Error('Only a working address can be the main one.');
  await db().execute(sql`UPDATE storefront_site_hosts SET is_primary = false, updated_at = now() WHERE site_id = ${siteId}::uuid AND is_primary AND id <> ${hostId}::uuid`);
  await db().execute(sql`UPDATE storefront_site_hosts SET is_primary = true, updated_at = now() WHERE id = ${hostId}::uuid`);
  return String(h.host);
}

async function forget(cloudflareId: string | null): Promise<void> {
  if (!cloudflareId || !ownDomainsOn()) return;
  await call('DELETE', `/${cloudflareId}`).catch((error: unknown) => {
    if (!(error instanceof CloudflareError && error.status === 404)) throw new Error(plain(error));
  });
}

export async function removeOwnDomain(siteId: string, hostId: string): Promise<string> {
  const h = await ownDomain(siteId, hostId);
  await forget(h.cloudflareId);
  await db().execute(sql`UPDATE storefront_site_hosts SET status = 'removed', is_primary = false, updated_at = now() WHERE id = ${h.id}::uuid`);
  await bookOneAddressLeads(siteId);
  return h.host;
}

/** Closing a website gives its own addresses back; one Cloudflare keeps by mistake is taken up again when it is added next time. */
export async function releaseOwnDomains(siteId: string): Promise<void> {
  const open = await rows(sql`SELECT cloudflare_hostname_id AS id FROM storefront_site_hosts WHERE site_id = ${siteId}::uuid AND kind = 'custom' AND cloudflare_hostname_id IS NOT NULL`);
  for (const h of open) await forget(String(h.id)).catch(() => undefined);
}

let looking = false;
let lastLook = 0;
/** Background: the addresses whose turn it is, at most once a minute. */
export async function checkOwnDomainsDue(): Promise<number> {
  if (looking || !ownDomainsOn() || Date.now() - lastLook < 60_000) return 0;
  looking = true;
  lastLook = Date.now();
  try {
    const due = await pgClient()<{ tenant_id: string; host_id: string }[]>`SELECT tenant_id, host_id FROM storefront_hosts_due()`;
    for (const d of due) {
      if ((await tenantAccessState(d.tenant_id).catch(() => 'full' as const)) !== 'full') continue;
      await withTenantContext(d.tenant_id, async () => {
        const [h] = await rows(sql`SELECT site_id FROM storefront_site_hosts WHERE id = ${d.host_id}::uuid`);
        if (h) await checkOwnDomainNow(String(h.site_id), d.host_id, false);
      }).catch(() => undefined);
    }
    return due.length;
  } finally {
    looking = false;
  }
}
