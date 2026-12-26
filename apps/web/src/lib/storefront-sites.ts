import 'server-only';
import { randomUUID } from 'node:crypto';
import { db, sql, tenantAccessState } from '@bookone/db';
import {
  DEFAULT_TEMPLATE_ID,
  defaultSettings,
  emptyDelivery,
  emptyPages,
  siteHost,
  withDeliveryDefaults,
  siteTemplate,
  type RichDoc,
  type SiteDelivery,
  type SitePageInput,
  type SitePagePlacement,
  type SitePageStatus,
  type SitePages,
  type SiteSettings,
  type SiteStatus,
} from '@bookone/commerce';

/**
 * BookOne websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5, 8, 9; release R2b). Reads and writes of the website rows
 * (migration 089) and of the website's channel. The caller runs these inside `withTenantContext`; guard G25 checks every write
 * in the database. Nothing here posts money, stock or tax: orders reach the books through the channel in commerce-runtime.ts.
 */

type Row = Record<string, unknown>;
async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/** The shop base domain is one setting (design section 4.2), so moving to a dedicated shop domain is configuration. */
export function storefrontBaseDomain(): string {
  return (process.env.STOREFRONT_BASE_DOMAIN ?? '').trim().toLowerCase() || 'bookone.lk';
}

/** Shops answer to the public only once the storefront service runs on the shop addresses (STOREFRONT_PUBLIC=1, release R2d). Until then a website is made, finished and previewed, not published. */
export function storefrontShopsOpen(): boolean {
  return process.env.STOREFRONT_PUBLIC === '1';
}

export type WebsiteListRow = {
  id: string;
  displayName: string;
  siteName: string;
  brandName: string;
  host: string | null;
  status: SiteStatus;
  products: number;
  createdAt: string;
  publishedAt: string | null;
};

/**
 * Moves each open website's BookOne address onto the current base domain (STOREFRONT_BASE_DOMAIN). An address is saved once
 * when the website is made and never edited (G25), so a website made on another base domain (staging before the web service
 * got the setting in v2.71.0, or after the base domain changed) keeps an address nothing answers on. The new address is
 * added, BookOne addresses on other domains are removed (kept for history), and the new one becomes primary when the website
 * has no primary left; a brand's own domain stays primary. Each step can be repeated, so an interrupted move finishes next
 * time. Only a company with full access is changed. Returns how many websites moved.
 */
export async function moveWebsitesToBaseDomain(tenantId: string, userId: string | null): Promise<number> {
  if ((await tenantAccessState(tenantId)) !== 'full') return 0;
  const base = storefrontBaseDomain();
  const sites = await rows<{ id: string; site_name: string }>(sql`
    SELECT s.id, s.site_name FROM storefront_sites s
     WHERE s.tenant_id = ${tenantId}::uuid AND s.voided_at IS NULL AND s.status <> 'closed'
       AND (NOT EXISTS (SELECT 1 FROM storefront_site_hosts h WHERE h.site_id = s.id AND h.status <> 'removed' AND h.kind = 'subdomain'
                          AND h.host = s.site_name || '.' || ${base})
            OR EXISTS (SELECT 1 FROM storefront_site_hosts h WHERE h.site_id = s.id AND h.status <> 'removed' AND h.kind = 'subdomain'
                          AND h.host <> s.site_name || '.' || ${base})
            OR NOT EXISTS (SELECT 1 FROM storefront_site_hosts h WHERE h.site_id = s.id AND h.status <> 'removed' AND h.is_primary))`);
  let moved = 0;
  for (const s of sites) {
    try {
      const target = siteHost(String(s.site_name), base);
      const id = String(s.id);
      await db().execute(sql`
        INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, is_primary, status, last_check_at)
        SELECT ${tenantId}::uuid, ${id}::uuid, ${target}, 'subdomain', false, 'active', now()
         WHERE NOT EXISTS (SELECT 1 FROM storefront_site_hosts WHERE site_id = ${id}::uuid AND host = ${target} AND status <> 'removed')`);
      const removed = await rows<{ host: string }>(sql`
        UPDATE storefront_site_hosts SET status = 'removed', is_primary = false, updated_at = now()
         WHERE site_id = ${id}::uuid AND kind = 'subdomain' AND status <> 'removed' AND host <> ${target} RETURNING host`);
      await db().execute(sql`
        UPDATE storefront_site_hosts SET is_primary = true, updated_at = now()
         WHERE site_id = ${id}::uuid AND host = ${target} AND status <> 'removed'
           AND NOT EXISTS (SELECT 1 FROM storefront_site_hosts p WHERE p.site_id = ${id}::uuid AND p.is_primary AND p.status <> 'removed')`);
      if (userId && removed.length) {
        await auditWebsite(tenantId, userId, id, 'UPDATE', { address: target, removed: removed.map((r) => String(r.host)) },
          `BookOne address moved to ${target} (base domain ${base})`);
      }
      moved += 1;
    } catch (error) {
      console.error('[websites] could not move a website to the base domain', error);
    }
  }
  return moved;
}

export async function listWebsites(tenantId: string): Promise<WebsiteListRow[]> {
  const list = await rows(sql`
    SELECT s.id, s.display_name, s.site_name, s.status, s.created_at, s.published_at, b.name AS brand_name,
           (SELECT h.host FROM storefront_site_hosts h WHERE h.site_id = s.id AND h.is_primary AND h.status <> 'removed' LIMIT 1) AS host,
           (SELECT count(*)::int FROM commerce_channel_products p WHERE p.connection_id = s.connection_id) AS products
      FROM storefront_sites s JOIN brands b ON b.id = s.brand_id
     WHERE s.tenant_id = ${tenantId}::uuid AND s.voided_at IS NULL
     ORDER BY (s.status = 'closed'), s.created_at DESC`);
  return list.map((r) => ({
    id: String(r.id),
    displayName: String(r.display_name),
    siteName: String(r.site_name),
    brandName: String(r.brand_name),
    host: r.host ? String(r.host) : null,
    status: String(r.status) as SiteStatus,
    products: Number(r.products ?? 0),
    createdAt: iso(r.created_at) ?? '',
    publishedAt: iso(r.published_at),
  }));
}

export type BrandChoice = { id: string; name: string; openSite: string | null; locations: { id: string; name: string }[] };

/** Brands of the company, each with its open website (if any) and the locations it can sell from. */
export async function websiteBrandChoices(tenantId: string): Promise<BrandChoice[]> {
  const brands = await rows(sql`
    SELECT b.id, b.name,
           (SELECT s.display_name FROM storefront_sites s WHERE s.brand_id = b.id AND s.status <> 'closed' AND s.voided_at IS NULL LIMIT 1) AS open_site
      FROM brands b
     WHERE b.tenant_id = ${tenantId}::uuid AND b.voided_at IS NULL AND b.status = 'active'
     ORDER BY b.name`);
  const locs = await rows(sql`
    SELECT l.id, l.name, l.brand_id FROM locations l
     WHERE l.tenant_id = ${tenantId}::uuid AND l.brand_id IS NOT NULL AND l.status = 'active' AND l.location_type <> 'quarantine'
     ORDER BY l.name`);
  return brands.map((b) => ({
    id: String(b.id),
    name: String(b.name),
    openSite: b.open_site ? String(b.open_site) : null,
    locations: locs.filter((l) => String(l.brand_id) === String(b.id)).map((l) => ({ id: String(l.id), name: String(l.name) })),
  }));
}

/** Whether a website name is free across BookOne (closed websites release their name). Runs across companies by design. */
export async function siteNameTaken(name: string): Promise<boolean> {
  const [r] = await rows<{ taken: boolean }>(sql`SELECT public.storefront_site_name_taken(${name}) AS taken`);
  return Boolean(r?.taken);
}

export type CreateWebsiteInput = { brandId: string; templateId: string; siteName: string; displayName: string; locationId: string };

/**
 * Makes the website's channel (a BookOne website channel of the brand and location; orders wait for staff), the draft
 * website and its BookOne address, in the caller's transaction. G25 refuses any of them that does not fit together.
 */
export async function insertWebsite(tenantId: string, userId: string, input: CreateWebsiteInput): Promise<{ id: string; host: string }> {
  const template = siteTemplate(input.templateId) ?? siteTemplate(DEFAULT_TEMPLATE_ID)!;
  const connectionId = randomUUID();
  const siteId = randomUUID();
  const host = siteHost(input.siteName, storefrontBaseDomain());
  await db().execute(sql`
    INSERT INTO commerce_connections (id, tenant_id, created_by_user_id, name, kind, environment, location_id, brand_id, currency,
      posting_mode, oversell_policy, reservation_mode, matching_policy, tax_mode, status)
    VALUES (${connectionId}::uuid, ${tenantId}::uuid, ${userId}::uuid, ${`Website: ${input.displayName}`.slice(0, 120)}, 'bookone_site', 'live',
      ${input.locationId}::uuid, ${input.brandId}::uuid, 'LKR', 'preview', 'review', 'disabled', 'sku', 'domestic_inclusive', 'active')`);
  await db().execute(sql`
    INSERT INTO storefront_sites (id, tenant_id, brand_id, connection_id, site_name, display_name, template_id, settings, pages, delivery_rules, status, created_by)
    VALUES (${siteId}::uuid, ${tenantId}::uuid, ${input.brandId}::uuid, ${connectionId}::uuid, ${input.siteName}, ${input.displayName}, ${template.id},
      ${JSON.stringify(defaultSettings(template))}::jsonb, ${JSON.stringify(emptyPages())}::jsonb, ${JSON.stringify(emptyDelivery())}::jsonb, 'draft', ${userId}::uuid)`);
  await db().execute(sql`
    INSERT INTO storefront_site_hosts (tenant_id, site_id, host, kind, is_primary, status, last_check_at)
    VALUES (${tenantId}::uuid, ${siteId}::uuid, ${host}, 'subdomain', true, 'active', now())`);
  return { id: siteId, host };
}

export type WebsiteHost = { id: string; host: string; kind: 'subdomain' | 'custom'; primary: boolean; status: string; note: string | null; verify: { name: string; value: string } | null; checkedAt: string | null };

export type WebsiteDetail = {
  id: string;
  displayName: string;
  siteName: string;
  status: SiteStatus;
  templateId: string;
  settings: SiteSettings;
  pages: SitePages;
  delivery: SiteDelivery;
  createdAt: string;
  publishedAt: string | null;
  brand: { id: string; name: string; bankDetails: string | null };
  connection: { id: string; locationId: string | null; locationName: string | null; postingMode: string };
  brandLocations: { id: string; name: string }[];
  hosts: WebsiteHost[];
  products: number;
  /** The website's own pages (migration 100), without their documents. */
  ownPages: SitePageRow[];
};

export type SitePageRow = { id: string; title: string; slug: string; status: SitePageStatus; placement: SitePagePlacement; sortOrder: number; updatedAt: string };

/** Older rows (and the column default) keep only the rules list; read both shapes, with the R2c settings' defaults. */
export function deliveryFrom(raw: unknown): SiteDelivery {
  if (Array.isArray(raw)) return { ...emptyDelivery(), rules: raw as SiteDelivery['rules'] };
  return withDeliveryDefaults((raw ?? {}) as Partial<SiteDelivery>);
}

export async function getWebsite(tenantId: string, id: string): Promise<WebsiteDetail | null> {
  const [r] = await rows(sql`
    SELECT s.*, b.name AS brand_name, b.bank_details, c.location_id, c.posting_mode, l.name AS location_name,
           (SELECT count(*)::int FROM commerce_channel_products p WHERE p.connection_id = s.connection_id) AS products,
           EXISTS (SELECT 1 FROM storefront_gateways g WHERE g.site_id = s.id AND g.enabled) AS card
      FROM storefront_sites s
      JOIN brands b ON b.id = s.brand_id
      JOIN commerce_connections c ON c.id = s.connection_id
      LEFT JOIN locations l ON l.id = c.location_id
     WHERE s.tenant_id = ${tenantId}::uuid AND s.id = ${id}::uuid AND s.voided_at IS NULL`);
  if (!r) return null;
  const [hosts, locs, ownPages] = await Promise.all([
    rows(sql`SELECT id, host, kind, is_primary, status, last_error, verify_name, verify_value, last_check_at FROM storefront_site_hosts WHERE site_id = ${id}::uuid ORDER BY is_primary DESC, created_at`),
    rows(sql`SELECT id, name FROM locations WHERE tenant_id = ${tenantId}::uuid AND brand_id = ${String(r.brand_id)}::uuid AND status = 'active' AND location_type <> 'quarantine' ORDER BY name`),
    listSitePages(tenantId, id),
  ]);
  const pages = { ...emptyPages(), ...((r.pages ?? {}) as Partial<SitePages>) };
  const template = siteTemplate(String(r.template_id));
  return {
    id: String(r.id),
    displayName: String(r.display_name),
    siteName: String(r.site_name),
    status: String(r.status) as SiteStatus,
    templateId: String(r.template_id),
    settings: { ...(template ? defaultSettings(template) : {}), ...((r.settings ?? {}) as SiteSettings) },
    pages,
    delivery: { ...deliveryFrom(r.delivery_rules), card: Boolean(r.card) },
    createdAt: iso(r.created_at) ?? '',
    publishedAt: iso(r.published_at),
    brand: { id: String(r.brand_id), name: String(r.brand_name), bankDetails: r.bank_details ? String(r.bank_details) : null },
    connection: {
      id: String(r.connection_id),
      locationId: r.location_id ? String(r.location_id) : null,
      locationName: r.location_name ? String(r.location_name) : null,
      postingMode: String(r.posting_mode),
    },
    brandLocations: locs.map((l) => ({ id: String(l.id), name: String(l.name) })),
    hosts: hosts.map((h) => ({ id: String(h.id), host: String(h.host), kind: String(h.kind) as WebsiteHost['kind'], primary: Boolean(h.is_primary), status: String(h.status),
      note: h.last_error ? String(h.last_error) : null, verify: h.verify_name && h.verify_value ? { name: String(h.verify_name), value: String(h.verify_value) } : null, checkedAt: iso(h.last_check_at),
    })),
    products: Number(r.products ?? 0),
    ownPages,
  };
}

// ---------------------------------------------------------------------------
// The website's own pages and pictures (migration 100, design section 18). Content only: nothing here moves money or stock.

function pageRow(r: Row): SitePageRow {
  return {
    id: String(r.id),
    title: String(r.title),
    slug: String(r.slug),
    status: String(r.status) as SitePageStatus,
    placement: String(r.placement) as SitePagePlacement,
    sortOrder: Number(r.sort_order ?? 0),
    updatedAt: iso(r.updated_at) ?? '',
  };
}

export async function listSitePages(tenantId: string, siteId: string): Promise<SitePageRow[]> {
  const list = await rows(sql`
    SELECT id, title, slug, status, placement, sort_order, updated_at FROM storefront_pages
     WHERE tenant_id = ${tenantId}::uuid AND site_id = ${siteId}::uuid AND voided_at IS NULL
     ORDER BY sort_order, created_at`);
  return list.map(pageRow);
}

export async function getSitePage(tenantId: string, siteId: string, pageId: string): Promise<(SitePageRow & { body: RichDoc }) | null> {
  const [r] = await rows(sql`
    SELECT id, title, slug, status, placement, sort_order, updated_at, body FROM storefront_pages
     WHERE tenant_id = ${tenantId}::uuid AND site_id = ${siteId}::uuid AND id = ${pageId}::uuid AND voided_at IS NULL`);
  return r ? { ...pageRow(r), body: (r.body ?? { v: 1, blocks: [] }) as RichDoc } : null;
}

/** One own page by its address, for the shop. Drafts only when `withDrafts` (a staff preview). */
export async function sitePageBySlug(tenantId: string, siteId: string, slug: string, withDrafts: boolean): Promise<(SitePageRow & { body: RichDoc }) | null> {
  const [r] = await rows(sql`
    SELECT id, title, slug, status, placement, sort_order, updated_at, body FROM storefront_pages
     WHERE tenant_id = ${tenantId}::uuid AND site_id = ${siteId}::uuid AND slug = ${slug} AND voided_at IS NULL
       AND (${withDrafts} OR status = 'published')`);
  return r ? { ...pageRow(r), body: (r.body ?? { v: 1, blocks: [] }) as RichDoc } : null;
}

export async function sitePageSlugTaken(siteId: string, slug: string, exceptId: string | null): Promise<boolean> {
  const [r] = await rows<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM storefront_pages
     WHERE site_id = ${siteId}::uuid AND slug = ${slug} AND voided_at IS NULL AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)`);
  return Number(r?.n ?? 0) > 0;
}

export async function insertSitePage(tenantId: string, siteId: string, userId: string, page: SitePageInput, body: RichDoc): Promise<string> {
  const [r] = await rows<{ id: string }>(sql`
    INSERT INTO storefront_pages (tenant_id, site_id, slug, title, body, status, placement, sort_order, created_by, updated_by)
    VALUES (${tenantId}::uuid, ${siteId}::uuid, ${page.slug}, ${page.title}, ${JSON.stringify(body)}::jsonb, ${page.status}, ${page.placement},
      (SELECT coalesce(max(sort_order), 0) + 10 FROM storefront_pages WHERE site_id = ${siteId}::uuid AND voided_at IS NULL), ${userId}::uuid, ${userId}::uuid)
    RETURNING id`);
  return String(r!.id);
}

export async function updateSitePage(siteId: string, pageId: string, userId: string, page: SitePageInput, body: RichDoc): Promise<boolean> {
  const r = await rows(sql`
    UPDATE storefront_pages SET slug = ${page.slug}, title = ${page.title}, body = ${JSON.stringify(body)}::jsonb, status = ${page.status},
      placement = ${page.placement}, updated_by = ${userId}::uuid, updated_at = now()
     WHERE site_id = ${siteId}::uuid AND id = ${pageId}::uuid AND voided_at IS NULL RETURNING id`);
  return r.length > 0;
}

/** Deleting a page marks it deleted (kept for history); its address can be used again. */
export async function voidSitePage(siteId: string, pageId: string, userId: string): Promise<boolean> {
  const r = await rows(sql`
    UPDATE storefront_pages SET voided_at = now(), updated_by = ${userId}::uuid, updated_at = now()
     WHERE site_id = ${siteId}::uuid AND id = ${pageId}::uuid AND voided_at IS NULL RETURNING id`);
  return r.length > 0;
}

/** Moves a page one place up or down in the menu and footer order. */
export async function moveSitePage(siteId: string, pageId: string, direction: 'up' | 'down'): Promise<void> {
  const list = await rows<{ id: string }>(sql`SELECT id FROM storefront_pages WHERE site_id = ${siteId}::uuid AND voided_at IS NULL ORDER BY sort_order, created_at`);
  const ids = list.map((r) => String(r.id));
  const at = ids.indexOf(pageId);
  const to = direction === 'up' ? at - 1 : at + 1;
  if (at < 0 || to < 0 || to >= ids.length) return;
  [ids[at], ids[to]] = [ids[to]!, ids[at]!];
  for (const [i, id] of ids.entries()) {
    await db().execute(sql`UPDATE storefront_pages SET sort_order = ${(i + 1) * 10} WHERE id = ${id}::uuid AND sort_order IS DISTINCT FROM ${(i + 1) * 10}`);
  }
}

export async function countSitePages(siteId: string): Promise<number> {
  const [r] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM storefront_pages WHERE site_id = ${siteId}::uuid AND voided_at IS NULL`);
  return Number(r?.n ?? 0);
}

/** The pictures uploaded to a website: page documents and the home page may show only these. */
export async function siteImageIds(tenantId: string, siteId: string): Promise<Set<string>> {
  const list = await rows<{ id: string }>(sql`SELECT id FROM storefront_media WHERE tenant_id = ${tenantId}::uuid AND site_id = ${siteId}::uuid AND voided_at IS NULL`);
  return new Set(list.map((r) => String(r.id)));
}

export async function insertSiteMedia(tenantId: string, siteId: string, userId: string, m: { storageKey: string; width: number; height: number }): Promise<string> {
  const [r] = await rows<{ id: string }>(sql`
    INSERT INTO storefront_media (tenant_id, site_id, storage_key, width, height, created_by)
    VALUES (${tenantId}::uuid, ${siteId}::uuid, ${m.storageKey}, ${m.width}, ${m.height}, ${userId}::uuid) RETURNING id`);
  return String(r!.id);
}

/** Where a website picture is stored, for the public media route (inside the company's row-level security). */
export async function siteMediaKey(tenantId: string, mediaId: string): Promise<string | null> {
  const [r] = await rows<{ storage_key: string }>(sql`SELECT storage_key FROM storefront_media WHERE tenant_id = ${tenantId}::uuid AND id = ${mediaId}::uuid AND voided_at IS NULL`);
  return r ? String(r.storage_key) : null;
}

/** Each website channel's hold time for orders waiting for confirmation (R2c), by channel id. */
export async function siteHoldHoursByConnection(tenantId: string): Promise<Map<string, number>> {
  const list = await rows(sql`SELECT connection_id, delivery_rules FROM storefront_sites WHERE tenant_id = ${tenantId}::uuid AND voided_at IS NULL`);
  return new Map(list.map((r) => [String(r.connection_id), deliveryFrom(r.delivery_rules).holdHours]));
}

/** Locks the website row for a change, so two people saving at once apply one after the other. */
export async function lockWebsite(tenantId: string, id: string): Promise<{ status: SiteStatus; connectionId: string; brandId: string; templateId: string } | null> {
  const [r] = await rows(sql`SELECT status, connection_id, brand_id, template_id FROM storefront_sites WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND voided_at IS NULL FOR UPDATE`);
  return r ? { status: String(r.status) as SiteStatus, connectionId: String(r.connection_id), brandId: String(r.brand_id), templateId: String(r.template_id) } : null;
}

export async function updateWebsiteDesign(id: string, templateId: string, displayName: string, settings: SiteSettings) {
  await db().execute(sql`UPDATE storefront_sites SET template_id = ${templateId}, display_name = ${displayName}, settings = ${JSON.stringify(settings)}::jsonb, updated_at = now() WHERE id = ${id}::uuid`);
}

export async function updateWebsitePages(id: string, pages: SitePages) {
  await db().execute(sql`UPDATE storefront_sites SET pages = ${JSON.stringify(pages)}::jsonb, updated_at = now() WHERE id = ${id}::uuid`);
}

export async function updateWebsiteDelivery(id: string, connectionId: string, delivery: SiteDelivery, locationId: string) {
  await db().execute(sql`UPDATE storefront_sites SET delivery_rules = ${JSON.stringify(delivery)}::jsonb, updated_at = now() WHERE id = ${id}::uuid`);
  await db().execute(sql`UPDATE commerce_connections SET location_id = ${locationId}::uuid, updated_at = now() WHERE id = ${connectionId}::uuid AND location_id IS DISTINCT FROM ${locationId}::uuid`);
}

/**
 * Sets the status. Closing releases the website's addresses and name (so they can be used again) and stops new orders on its
 * channel; orders already taken stay and are finished in Online orders.
 */
export async function updateWebsiteStatus(id: string, connectionId: string, to: SiteStatus) {
  await db().execute(sql`
    UPDATE storefront_sites SET status = ${to}, updated_at = now(),
      published_at = CASE WHEN ${to} = 'live' AND published_at IS NULL THEN now() ELSE published_at END
     WHERE id = ${id}::uuid`);
  if (to === 'closed') {
    await db().execute(sql`UPDATE storefront_site_hosts SET status = 'removed', is_primary = false, updated_at = now() WHERE site_id = ${id}::uuid AND status <> 'removed'`);
    await db().execute(sql`UPDATE commerce_connections SET inbound_paused = '1', updated_at = now() WHERE id = ${connectionId}::uuid`);
  }
}

export async function auditWebsite(tenantId: string, userId: string, siteId: string, action: 'INSERT' | 'UPDATE', values: unknown, notes: string) {
  await db().execute(sql`INSERT INTO audit_log(tenant_id, user_id, action, table_name, record_id, new_values, notes)
    VALUES (${tenantId}::uuid, ${userId}::uuid, ${action}, 'storefront_sites', ${siteId}::uuid, ${JSON.stringify(values)}::jsonb, ${notes})`);
}
