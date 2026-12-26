/**
 * A brand's own web address for its shop (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.2, release R3). Pure: which addresses staff may
 * enter, and what Cloudflare's answer about one means in plain words. The calls are in apps/web/src/lib/shop-domains.ts.
 */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Endings people register names under, so `brand.com.lk` is a bare domain too. */
const TWO_PART_ENDINGS = /^(?:com|org|net|edu|sch|ac|gov|ngo|soc|web|ltd|assn|grp|hotel|int|co)\.[a-z]{2}$/;

/** Checks an address staff typed; a pasted link is accepted. `taken` are BookOne's own domains. */
export function checkOwnDomain(typed: string, taken: readonly string[]): { ok: true; host: string } | { ok: false; message: string } {
  const host = typed.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  const labels = host.split('.');
  if (host.length > 200 || labels.length < 2 || !labels.every((l) => LABEL.test(l)) || !/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)) {
    return { ok: false, message: 'Enter a web address such as www.yourbrand.lk.' };
  }
  if (taken.some((d) => d && (host === d || host.endsWith(`.${d}`)))) {
    return { ok: false, message: 'This is a BookOne address. Enter an address of your own domain, such as www.yourbrand.lk.' };
  }
  if (labels.length === (TWO_PART_ENDINGS.test(labels.slice(-2).join('.')) ? 3 : 2)) {
    return { ok: false, message: `Enter www.${host}. Then, where you bought ${host}, forward it to www.${host}.` };
  }
  return { ok: true, host };
}

type HostnameAnswer = {
  id?: string;
  status?: string;
  ownership_verification?: { name?: string; value?: string } | null;
  verification_errors?: string[] | null;
  ssl?: { status?: string; validation_errors?: { message?: string }[] | null } | null;
};
export type HostnameState = { id: string; state: 'active' | 'pending' | 'failed'; reason: string | null; verify: { name: string; value: string } | null; retry: boolean };

/** What Cloudflare says about an address: works, still waiting (and for what), or failed. */
export function readHostname(answer: HostnameAnswer): HostnameState {
  const status = answer.status ?? 'pending';
  const ssl = answer.ssl?.status ?? 'initializing';
  const own = answer.ownership_verification;
  const base = { id: String(answer.id ?? ''), verify: own?.name && own.value ? { name: own.name, value: own.value } : null, retry: false };
  if (/^(blocked|moved|deleted|pending_deletion|pending_blocked|test_failed|test_blocked)$/.test(status)) {
    return { ...base, state: 'failed', reason: status.includes('blocked') ? 'Cloudflare does not allow this address. Contact BookOne support.' : 'The address no longer points to BookOne. Check its CNAME record.' };
  }
  if (status === 'active' && ssl === 'active') return { ...base, state: 'active', reason: null };
  if (/timed_out|^expired$|^inactive$|^deleted$/.test(ssl)) {
    return { ...base, state: 'pending', retry: true, reason: 'The certificate could not be made yet. Check the CNAME record, then press Check now.' };
  }
  if (status === 'active') return { ...base, state: 'pending', reason: 'The records are found. The security certificate is being made; this takes a few minutes.' };
  const says = [...(answer.verification_errors ?? []), ...(answer.ssl?.validation_errors ?? []).map((e) => e.message ?? '')].find((m) => m.trim());
  return { ...base, state: 'pending', reason: says ? `The records are not found yet. Cloudflare says: ${says.slice(0, 200)}` : 'The records are not found yet. A new record can take a few hours to appear.' };
}
