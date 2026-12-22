import 'server-only';
import { platformSql } from '@bookone/db';
import { tellCompanySide, tellPartnerSide } from '@/lib/support-links';

/**
 * What a company is told about the access it gave (docs/PARTNER_PROGRAMME_DESIGN.md 17; migration 108): a grant that ends
 * within three days, once, to both sides; and the changes a partner's people made in its books, to its owners and admins,
 * as a summary the next day or as they happen. A company chooses which; it cannot turn them off.
 */
const sqlp = () => platformSql();
const missing = (error: unknown) => error instanceof Error && /access_notices|access_ending_notices/.test(error.message) && /does not exist/.test(error.message);

export type ChangeNotice = 'daily' | 'instant';

export async function changeNotice(tenantId: string): Promise<ChangeNotice> {
  try {
    const [r] = await sqlp()`SELECT changes FROM access_notices WHERE tenant_id = ${tenantId}`;
    return r?.changes === 'instant' ? 'instant' : 'daily';
  } catch (error) {
    if (missing(error)) return 'daily';
    throw error;
  }
}

export async function saveChangeNotice(tenantId: string, userId: string, changes: ChangeNotice): Promise<void> {
  await sqlp()`
    INSERT INTO access_notices (tenant_id, changes, updated_by) VALUES (${tenantId}, ${changes}, ${userId})
    ON CONFLICT (tenant_id) DO UPDATE SET changes = excluded.changes, updated_by = excluded.updated_by, updated_at = now()`;
}

const longDay = (v: unknown) => new Date(String(v instanceof Date ? v.toISOString() : v)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Colombo' });

/** Access that ends within three days, told once. Grants of four days or less are not announced: they are always near their end. */
async function tellEndingAccess(): Promise<number> {
  const rows = await sqlp()`
    WITH soon AS (
      INSERT INTO access_ending_notices (grant_id)
      SELECT g.id FROM access_grants g
       WHERE g.status = 'active' AND g.ends_at > now() AND g.ends_at <= now() + interval '3 days' AND g.ends_at - g.starts_at > interval '4 days'
      ON CONFLICT (grant_id) DO NOTHING RETURNING grant_id)
    SELECT g.id, g.tenant_id, g.partner_id, g.ends_at, t.name AS tenant, coalesce(o.trading_name, o.legal_name) AS partner, r.name AS job
      FROM soon s JOIN access_grants g ON g.id = s.grant_id JOIN tenants t ON t.id = g.tenant_id
      JOIN partner_orgs o ON o.id = g.partner_id JOIN tenant_roles r ON r.id = g.role_id`;
  for (const g of rows) {
    const until = longDay(g.ends_at);
    await tellCompanySide(String(g.tenant_id), `${String(g.partner)}'s access to ${String(g.tenant)} ends on ${until}`, `It works in your books as ${String(g.job)}. It ends by itself; if you still need the partner, give access again in Company → Access.`, `access_ending:${String(g.id)}`);
    await tellPartnerSide(String(g.partner_id), `Your access to ${String(g.tenant)} ends on ${until}`, `You work there as ${String(g.job)}. If you still need it, ask again in Clients once it has ended.`, `access_ending:${String(g.id)}`, '/hub/clients', true);
  }
  return rows.length;
}

/** Changes partners made since the company was last told: up to midnight for a daily summary, up to now when instant. */
async function tellPartnerChanges(): Promise<number> {
  const due = await sqlp()`
    SELECT l.tenant_id, t.name AS tenant, coalesce(n.told_log_id, 0)::text AS told, max(l.id)::text AS last, count(*)::int AS n
      FROM external_access_log l JOIN tenants t ON t.id = l.tenant_id
      LEFT JOIN access_notices n ON n.tenant_id = l.tenant_id
     WHERE l.kind = 'write' AND l.id > coalesce(n.told_log_id, 0) AND l.at > now() - interval '2 days'
       AND (n.changes = 'instant' OR l.at < date_trunc('day', now() AT TIME ZONE 'Asia/Colombo') AT TIME ZONE 'Asia/Colombo')
     GROUP BY l.tenant_id, t.name, n.told_log_id`;
  let told = 0;
  for (const d of due) {
    const tenantId = String(d.tenant_id);
    const [claimed] = await sqlp()`
      INSERT INTO access_notices AS a (tenant_id, told_log_id) VALUES (${tenantId}, ${String(d.last)}::bigint)
      ON CONFLICT (tenant_id) DO UPDATE SET told_log_id = excluded.told_log_id WHERE a.told_log_id = ${String(d.told)}::bigint
      RETURNING tenant_id`;
    if (!claimed) continue;
    const lines = await sqlp()`
      SELECT coalesce(o.trading_name, o.legal_name) AS partner, coalesce(u.name, u.email) AS person, l.what, count(*)::int AS n
        FROM external_access_log l JOIN access_grants g ON g.id = l.grant_id JOIN partner_orgs o ON o.id = g.partner_id JOIN users u ON u.id = l.user_id
       WHERE l.tenant_id = ${tenantId} AND l.kind = 'write' AND l.id > ${String(d.told)}::bigint AND l.id <= ${String(d.last)}::bigint AND l.at > now() - interval '2 days'
       GROUP BY 1, 2, 3 ORDER BY 1, 2, min(l.id)`;
    const shown = lines.slice(0, 20).map((l) => `${String(l.partner)}, ${String(l.person)}: ${String(l.what)}${Number(l.n) > 1 ? ` (${Number(l.n)} times)` : ''}`);
    const more = lines.length > shown.length ? `\n…and ${lines.length - shown.length} more.` : '';
    const n = Number(d.n);
    const who = [...new Set(lines.map((l) => String(l.partner)))].join(' and ');
    await tellCompanySide(tenantId, `${who} made ${n} change${n === 1 ? '' : 's'} in ${String(d.tenant)}`, `${shown.join('\n')}${more}\n\nSee every page and change in Company → Access → Access log. You can end the access there at any time.`, `partner_changes:${tenantId}:${String(d.last)}`);
    told += 1;
  }
  return told;
}

/** With the housekeeping, every ten minutes. */
export async function sweepAccessNotices(): Promise<number> {
  try {
    return (await tellEndingAccess()) + (await tellPartnerChanges());
  } catch (error) {
    if (missing(error)) return 0;
    throw error;
  }
}
