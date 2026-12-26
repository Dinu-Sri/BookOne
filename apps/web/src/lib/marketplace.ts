import 'server-only';
import { randomUUID } from 'node:crypto';
import { platformSql } from '@bookone/db';
import { encryptField, maskTail, partnerDataKeys } from '@bookone/partners/crypto';
import { readPrivateFile, storePrivateFile } from '@/lib/private-files';
import { processProviderLogo } from '@/lib/product-image';
import { tellOperators } from '@/lib/service-tell';
import { tellPartnerSide } from '@/lib/support-links';

/**
 * The services marketplace: settings, categories, a provider's set-up and its listings (docs/PARTNER_PROGRAMME_DESIGN.md 12.1,
 * 12.2, 12.9, 12.13; migration 120, guard G28). Orders are in lib/service-orders, books in lib/service-books, fees in lib/service-fees.
 */
const sqlp = () => platformSql();
export const text = (v: unknown): string => (v == null ? '' : String(v));
export const opt = (v: unknown): string | null => (v == null || v === '' ? null : String(v));
export const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
export const isId = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const missing = (error: unknown) => error instanceof Error && /marketplace_|service_/.test(error.message) && /does not exist/.test(error.message);

/** Refusals of the database in plain words. */
export function serviceErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/service_payments_gateway_uq/.test(message)) return 'This gateway payment is recorded already.';
  if (/service_disputes_open_uq/.test(message)) return 'A dispute about this order is open already.';
  if (/service_reviews_order_id_key/.test(message)) return 'This order has a review already.';
  if (/service_listing_versions_open_uq/.test(message)) return 'A change to this listing is open already.';
  if (/partner_gateway_accounts_pending_uq/.test(message)) return 'A payment gateway is waiting for review already.';
  const m = /^(?:COREGUARD )?(?:partners|G26|G27|G28|notifications):\s*(.+)$/.exec(message);
  if (m) return m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1) + (m[1]!.endsWith('.') ? '' : '.');
  if (/violates check constraint/.test(message)) return 'Something in the form is not allowed. Check it and try again.';
  return message;
}

// ---------- Settings ----------

export type MarketSettings = {
  open: boolean;
  acceptAfterDays: number;
  grantAfterDays: number;
  disputeDays: number;
  replyBusinessDays: number;
  feeDueDays: number;
  pauseAfterDays: number;
  suspendAfterDays: number;
  newProviderLimit: string;
  newProviderStatements: number;
  reviewsShownFrom: number;
};

export async function marketSettings(): Promise<MarketSettings> {
  let r: Record<string, unknown> | undefined;
  try {
    [r] = await sqlp()`SELECT * FROM marketplace_settings WHERE id = 1`;
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return {
    open: Boolean(r?.is_open),
    acceptAfterDays: Number(r?.accept_after_days ?? 7),
    grantAfterDays: Number(r?.grant_after_days ?? 7),
    disputeDays: Number(r?.dispute_days ?? 30),
    replyBusinessDays: Number(r?.reply_business_days ?? 3),
    feeDueDays: Number(r?.fee_due_days ?? 14),
    pauseAfterDays: Number(r?.pause_after_days ?? 30),
    suspendAfterDays: Number(r?.suspend_after_days ?? 60),
    newProviderLimit: text(r?.new_provider_limit ?? '50000.00'),
    newProviderStatements: Number(r?.new_provider_statements ?? 3),
    reviewsShownFrom: Number(r?.reviews_shown_from ?? 3),
  };
}

export async function saveMarketSettings(s: MarketSettings, by: string): Promise<void> {
  if (s.suspendAfterDays < s.pauseAfterDays) throw new Error('A provider is suspended after its listings are paused, not before.');
  await sqlp()`
    UPDATE marketplace_settings SET is_open = ${s.open}, accept_after_days = ${s.acceptAfterDays}, grant_after_days = ${s.grantAfterDays}, dispute_days = ${s.disputeDays},
           reply_business_days = ${s.replyBusinessDays}, fee_due_days = ${s.feeDueDays}, pause_after_days = ${s.pauseAfterDays}, suspend_after_days = ${s.suspendAfterDays},
           new_provider_limit = ${s.newProviderLimit}::numeric, new_provider_statements = ${s.newProviderStatements}, reviews_shown_from = ${s.reviewsShownFrom}, updated_at = now(), updated_by = ${by}
     WHERE id = 1`;
}

/** The Services menu: the marketplace is open, and the company's owner did not hide it. */
export async function servicesShown(tenantId: string): Promise<boolean> {
  try {
    const [r] = await sqlp()`
      SELECT m.is_open AND NOT coalesce(c.hidden, false) AS shown FROM marketplace_settings m LEFT JOIN service_company_settings c ON c.tenant_id = ${tenantId}::uuid WHERE m.id = 1`;
    return Boolean(r?.shown);
  } catch {
    return false;
  }
}

export async function hideServices(tenantId: string, userId: string, hidden: boolean): Promise<void> {
  await sqlp()`
    INSERT INTO service_company_settings (tenant_id, hidden, updated_by) VALUES (${tenantId}, ${hidden}, ${userId})
    ON CONFLICT (tenant_id) DO UPDATE SET hidden = excluded.hidden, updated_by = excluded.updated_by, updated_at = now()`;
}

// ---------- Categories ----------

export type Category = {
  code: string;
  name: string;
  summary: string;
  requiredDocuments: string[];
  notice: string | null;
  confidential: boolean;
  showRatings: boolean;
  goods: boolean;
  active: boolean;
  feeModel: 'percent' | 'flat';
  rateBp: number;
  flatAmount: string;
  feeVersion: number;
};

export async function categories(): Promise<Category[]> {
  const rows = await sqlp()`
    SELECT c.*, t.fee_model, t.rate_bp, t.flat_amount, t.version FROM service_categories c CROSS JOIN LATERAL public.service_terms_now(c.code) t ORDER BY c.sort_order, c.name`;
  return rows.map((r) => ({
    code: text(r.code),
    name: text(r.name),
    summary: text(r.summary),
    requiredDocuments: r.required_documents as string[],
    notice: opt(r.notice),
    confidential: Boolean(r.confidential),
    showRatings: Boolean(r.show_ratings),
    goods: Boolean(r.goods),
    active: Boolean(r.active),
    feeModel: text(r.fee_model) as 'percent' | 'flat',
    rateBp: Number(r.rate_bp),
    flatAmount: text(r.flat_amount),
    feeVersion: Number(r.version),
  }));
}

/** An operator's change to a category; a new fee is a new version of its terms, so orders keep the fee they were placed with. */
export async function saveCategory(c: Omit<Category, 'feeVersion'>, by: string): Promise<void> {
  const [now] = (await categories()).filter((x) => x.code === c.code);
  if (!now) throw new Error('Choose a category.');
  if (c.name.trim().length < 3 || c.summary.trim().length < 3) throw new Error('Name the category and say what it covers.');
  await sqlp().begin(async (tx) => {
    await tx`
      UPDATE service_categories SET name = ${c.name.trim().slice(0, 80)}, summary = ${c.summary.trim().slice(0, 240)}, required_documents = ${c.requiredDocuments}, notice = ${c.notice?.trim().slice(0, 500) || null},
             confidential = ${c.confidential}, show_ratings = ${c.showRatings}, goods = ${c.goods}, active = ${c.active}, updated_at = now(), updated_by = ${by} WHERE code = ${c.code}`;
    if (c.feeModel !== now.feeModel || c.rateBp !== now.rateBp || Number(c.flatAmount) !== Number(now.flatAmount)) {
      await tx`
        INSERT INTO service_category_terms (category, version, fee_model, rate_bp, flat_amount, effective_from, created_by)
        SELECT ${c.code}, max(version) + 1, ${c.feeModel}, ${c.feeModel === 'percent' ? c.rateBp : 0}, ${c.feeModel === 'flat' ? c.flatAmount : '0'}::numeric, public.colombo_today(), ${by}
          FROM service_category_terms WHERE category = ${c.code}`;
    }
  });
}

// ---------- A provider's set-up ----------

export type Gateway = { id: string; merchantId: string; secretTail: string; sandbox: boolean; status: string; note: string | null; createdAt: string };
export type ProviderSetup = {
  partnerId: string;
  name: string;
  live: boolean;
  ownCompany: { id: string; name: string; vat: boolean } | null;
  /** Companies the signed-in person owns, to choose from. */
  companies: { value: string; label: string }[];
  bankVerified: boolean;
  gateway: Gateway | null;
  gatewayWaiting: Gateway | null;
  about: string;
  logo: string | null;
  membership: string;
  autoInvoice: boolean;
  incomeAccount: string;
  bankAccount: string;
  gatewayAccount: string;
  unpaidFees: string;
  overLimit: boolean;
};

const gatewayRow = (r: Record<string, unknown> | undefined): Gateway | null =>
  r ? { id: text(r.id), merchantId: text(r.merchant_id), secretTail: maskTail(text(r.secret_last4)), sandbox: Boolean(r.sandbox), status: text(r.status), note: opt(r.review_note), createdAt: iso(r.created_at)! } : null;

export async function providerSetup(partnerId: string, authUserId: string): Promise<ProviderSetup> {
  const [[p], companies, gateways] = await Promise.all([
    sqlp()`
      SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name, public.is_service_provider(o.id) AS live, o.own_tenant_id, t.name AS own_name, public.company_vat_bp(o.own_tenant_id) AS vat_bp,
             EXISTS (SELECT 1 FROM partner_payout_accounts a WHERE a.partner_id = o.id AND a.status = 'verified') AS bank,
             s.about, s.logo_key, s.membership, coalesce(s.auto_invoice, false) AS auto_invoice, coalesce(s.income_account, '4000') AS income_account, coalesce(s.bank_account, '1100') AS bank_account,
             coalesce(s.gateway_account, '1200') AS gateway_account, public.service_fee_debt(o.id)::text AS debt, public.service_over_limit(o.id) AS over_limit
        FROM partner_orgs o LEFT JOIN tenants t ON t.id = o.own_tenant_id LEFT JOIN service_provider_settings s ON s.partner_id = o.id WHERE o.id = ${partnerId}`,
    sqlp()`
      SELECT DISTINCT t.id, t.name FROM auth_users a JOIN users u ON lower(u.email) = lower(a.email) JOIN tenant_memberships m ON m.user_id = u.id JOIN tenants t ON t.id = m.tenant_id
       WHERE a.id::text = ${authUserId} AND public.partner_owns_company(${partnerId}::uuid, t.id) ORDER BY t.name`,
    sqlp()`SELECT * FROM partner_gateway_accounts WHERE partner_id = ${partnerId} AND status IN ('verified', 'pending', 'rejected') ORDER BY created_at DESC`,
  ]);
  if (!p) throw new Error('That partner was not found.');
  const own = p.own_tenant_id ? { id: text(p.own_tenant_id), name: text(p.own_name), vat: Number(p.vat_bp) > 0 } : null;
  const list = companies.map((c) => ({ value: text(c.id), label: text(c.name) }));
  if (own && !list.some((c) => c.value === own.id)) list.unshift({ value: own.id, label: own.name });
  return {
    partnerId,
    name: text(p.name),
    live: Boolean(p.live),
    ownCompany: own,
    companies: list,
    bankVerified: Boolean(p.bank),
    gateway: gatewayRow(gateways.find((g) => g.status === 'verified')),
    gatewayWaiting: gatewayRow(gateways[0]?.status === 'verified' ? undefined : gateways[0]),
    about: text(p.about),
    logo: logoUrl(partnerId, p.logo_key),
    membership: text(p.membership),
    autoInvoice: Boolean(p.auto_invoice),
    incomeAccount: text(p.income_account),
    bankAccount: text(p.bank_account),
    gatewayAccount: text(p.gateway_account),
    unpaidFees: text(p.debt),
    overLimit: Boolean(p.over_limit),
  };
}

export async function saveProviderSetup(
  partnerId: string,
  by: string,
  s: { ownCompanyId: string; about: string; membership: string; autoInvoice: boolean; incomeAccount: string; bankAccount: string; gatewayAccount: string },
): Promise<void> {
  const own = isId(s.ownCompanyId) ? s.ownCompanyId : null;
  for (const [code, group, what] of [
    [s.incomeAccount, '4', 'income'],
    [s.bankAccount, '1', 'bank'],
    [s.gatewayAccount, '1', 'card payments'],
  ] as const) {
    if (!/^\d{4,10}$/.test(code) || !code.startsWith(group)) throw new Error(`Enter the account code for ${what}, for example ${group === '4' ? '4000' : '1100'}.`);
    if (own) {
      const [a] = await sqlp()`SELECT 1 FROM accounts WHERE tenant_id = ${own} AND code = ${code}`;
      if (!a) throw new Error(`Your company has no account ${code} (Accounting → Chart of accounts).`);
    }
  }
  await sqlp().begin(async (tx) => {
    if (own) {
      const [busy] = await tx`
        SELECT 1 FROM partner_orgs o WHERE o.id = ${partnerId} AND o.own_tenant_id IS DISTINCT FROM ${own}::uuid AND o.own_tenant_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM service_orders x WHERE x.partner_id = o.id AND x.status NOT IN ('accepted', 'cancelled', 'refunded'))`;
      if (busy) throw new Error('Finish your open orders before you change the company that issues your invoices.');
      await tx`UPDATE partner_orgs SET own_tenant_id = ${own} WHERE id = ${partnerId} AND own_tenant_id IS DISTINCT FROM ${own}::uuid`;
    }
    await tx`
      INSERT INTO service_provider_settings (partner_id, about, membership, auto_invoice, income_account, bank_account, gateway_account, updated_by)
      VALUES (${partnerId}, ${s.about.trim().slice(0, 1000) || null}, ${s.membership.trim().slice(0, 120) || null}, ${s.autoInvoice}, ${s.incomeAccount}, ${s.bankAccount}, ${s.gatewayAccount}, ${by})
      ON CONFLICT (partner_id) DO UPDATE SET about = excluded.about, membership = excluded.membership, auto_invoice = excluded.auto_invoice, income_account = excluded.income_account,
        bank_account = excluded.bank_account, gateway_account = excluded.gateway_account, updated_by = excluded.updated_by, updated_at = now()`;
  });
}

/** Where a provider's logo is read. A new logo has a new address, so a browser never shows the old one. */
const logoUrl = (partnerId: string, key: unknown): string | null => (key ? `/api/services/logo/${partnerId}?v=${text(key).slice(-41, -33)}` : null);

/** The logo companies see on the provider's services. BookOne re-makes the picture, so nothing else in the file is kept. */
export async function saveProviderLogo(partnerId: string, by: string, bytes: Buffer | null): Promise<void> {
  let key: string | null = null;
  if (bytes) {
    const picture = await processProviderLogo(bytes).catch(() => null);
    if (!picture) throw new Error('That file is not a picture BookOne can read. Use PNG, JPG or WebP.');
    key = `partners/${partnerId}/logo/${randomUUID()}.webp`;
    await storePrivateFile(key, picture, 'image/webp');
  }
  await sqlp()`
    INSERT INTO service_provider_settings (partner_id, logo_key, updated_by) VALUES (${partnerId}, ${key}, ${by})
    ON CONFLICT (partner_id) DO UPDATE SET logo_key = excluded.logo_key, updated_by = excluded.updated_by, updated_at = now()`;
}

export async function providerLogo(partnerId: string): Promise<Buffer | null> {
  const [r] = await sqlp()`SELECT logo_key FROM service_provider_settings WHERE partner_id = ${partnerId}`;
  return r?.logo_key ? readPrivateFile(text(r.logo_key)) : null;
}

export async function applyAsProvider(partnerId: string): Promise<void> {
  await sqlp()`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'provider') ON CONFLICT (partner_id, role) DO NOTHING`;
}

/** The provider's own PayHere merchant account. The secret is encrypted here and never shown again. */
export async function connectGateway(partnerId: string, by: string, g: { merchantId: string; secret: string; sandbox: boolean }): Promise<void> {
  const secret = g.secret.trim();
  if (!/^[0-9A-Za-z_-]{3,40}$/.test(g.merchantId.trim())) throw new Error('Enter the Merchant ID as PayHere shows it.');
  if (secret.length < 8 || secret.length > 400) throw new Error('Enter the Merchant Secret as PayHere shows it.');
  await sqlp()`
    INSERT INTO partner_gateway_accounts (partner_id, merchant_id, secret_enc, secret_last4, sandbox, created_by)
    VALUES (${partnerId}, ${g.merchantId.trim()}, ${encryptField(secret, 'gateway_secret', partnerId, partnerDataKeys().encryption)}, ${secret.slice(-4)}, ${g.sandbox}, ${by})`;
  await tellOperators('A payment gateway waits for review', 'Control Room → Marketplace → Providers.', `gateway:${partnerId}:${Date.now()}`);
}

export async function closeGateway(partnerId: string, id: string): Promise<void> {
  const rows = await sqlp()`UPDATE partner_gateway_accounts SET status = 'closed' WHERE id = ${id} AND partner_id = ${partnerId} AND status IN ('pending', 'verified') RETURNING id`;
  if (!rows[0]) throw new Error('That payment gateway was not found.');
}

export async function reviewGateway(id: string, by: string, ok: boolean, note: string): Promise<string> {
  if (!ok && !note.trim()) throw new Error('Say why it is refused.');
  const [g] = await sqlp()`UPDATE partner_gateway_accounts SET status = ${ok ? 'verified' : 'rejected'}, reviewed_by = ${by}, review_note = ${note.trim().slice(0, 500) || null} WHERE id = ${id} RETURNING partner_id`;
  if (!g) throw new Error('That payment gateway was not found.');
  await tellPartnerSide(text(g.partner_id), ok ? 'Your payment gateway is connected' : 'Your payment gateway was not accepted', ok ? 'Customers can pay your orders by card now.' : note, `gateway_review:${id}`, '/hub/services#setup');
  return text(g.partner_id);
}

export type ProviderRow = {
  partnerId: string;
  name: string;
  logo: string | null;
  status: string;
  company: string | null;
  live: number;
  open: number;
  finished: number;
  onTimePct: number | null;
  replyHours: number | null;
  rating: number | null;
  reviews: number;
  disputes: number;
  cancelledPct: number | null;
  unpaidFees: string;
  overLimit: boolean;
};

/** Control Room: every provider, how it works, and what it owes. */
export async function providers(): Promise<{ rows: ProviderRow[]; gateways: (Gateway & { partnerName: string })[] }> {
  const [rows, gateways] = await Promise.all([
    sqlp()`
      SELECT o.id, coalesce(o.trading_name, o.legal_name) AS name, r.status, t.name AS company, s.logo_key, f.*, public.service_fee_debt(o.id)::text AS debt, public.service_over_limit(o.id) AS over_limit,
             (SELECT count(*)::int FROM service_listings l WHERE l.partner_id = o.id AND l.status = 'live') AS live,
             (SELECT count(*)::int FROM service_orders x WHERE x.partner_id = o.id AND x.status NOT IN ('accepted', 'cancelled', 'refunded')) AS open,
             (SELECT round(100.0 * count(*) FILTER (WHERE x.status = 'cancelled') / nullif(count(*), 0))::int FROM service_orders x WHERE x.partner_id = o.id AND x.placed_at > now() - interval '180 days') AS cancelled_pct
        FROM partner_roles r JOIN partner_orgs o ON o.id = r.partner_id LEFT JOIN tenants t ON t.id = o.own_tenant_id LEFT JOIN service_provider_settings s ON s.partner_id = o.id CROSS JOIN LATERAL public.service_provider_figures(o.id) f
       WHERE r.role = 'provider' ORDER BY name`,
    sqlp()`SELECT g.*, coalesce(o.trading_name, o.legal_name) AS name FROM partner_gateway_accounts g JOIN partner_orgs o ON o.id = g.partner_id WHERE g.status = 'pending' ORDER BY g.created_at`,
  ]);
  return {
    rows: rows.map((r) => ({
      partnerId: text(r.id),
      name: text(r.name),
      logo: logoUrl(text(r.id), r.logo_key),
      status: text(r.status),
      company: opt(r.company),
      live: Number(r.live),
      open: Number(r.open),
      finished: Number(r.completed),
      onTimePct: r.on_time_pct == null ? null : Number(r.on_time_pct),
      replyHours: r.reply_hours == null ? null : Number(r.reply_hours),
      rating: r.rating == null ? null : Number(r.rating),
      reviews: Number(r.reviews),
      disputes: Number(r.disputes),
      cancelledPct: r.cancelled_pct == null ? null : Number(r.cancelled_pct),
      unpaidFees: text(r.debt),
      overLimit: Boolean(r.over_limit),
    })),
    gateways: gateways.map((g) => ({ ...gatewayRow(g)!, partnerName: text(g.name) })),
  };
}

// ---------- Listings ----------

export type Question = { ask: string; required: boolean };
export type Version = {
  id: string;
  version: number;
  status: string;
  kind: string;
  title: string;
  summary: string;
  description: string;
  included: string;
  excluded: string;
  price: string | null;
  vatRateBp: number;
  deliveryDays: number;
  revisions: number;
  unpaidDays: number;
  cancellation: string;
  cancellationText: string | null;
  warranty: string | null;
  accessJob: string | null;
  accessReason: string | null;
  questions: Question[];
  districts: string[];
  languages: string[];
  reviewNote: string | null;
  submittedAt: string | null;
};

export function toVersion(r: Record<string, unknown>): Version {
  return {
    id: text(r.id),
    version: Number(r.version),
    status: text(r.status),
    kind: text(r.kind),
    title: text(r.title),
    summary: text(r.summary),
    description: text(r.description),
    included: text(r.included),
    excluded: text(r.excluded),
    price: opt(r.price),
    vatRateBp: Number(r.vat_rate_bp),
    deliveryDays: Number(r.delivery_days),
    revisions: Number(r.revisions),
    unpaidDays: Number(r.unpaid_days),
    cancellation: text(r.cancellation),
    cancellationText: opt(r.cancellation_text),
    warranty: opt(r.warranty),
    accessJob: opt(r.access_job),
    accessReason: opt(r.access_reason),
    questions: (r.questions ?? []) as Question[],
    districts: (r.districts ?? []) as string[],
    languages: (r.languages ?? []) as string[],
    reviewNote: opt(r.review_note),
    submittedAt: iso(r.submitted_at),
  };
}

export type ListingRow = {
  id: string;
  partnerId: string;
  partnerName: string;
  category: string;
  categoryName: string;
  status: string;
  pausedBy: string | null;
  reason: string | null;
  title: string;
  kind: string;
  price: string | null;
  vatRateBp: number;
  /** A change that waits: draft, in_review or changes_requested. */
  change: string | null;
  views: number;
  orders: number;
};

const LISTINGS = () => sqlp()`
  SELECT l.*, coalesce(o.trading_name, o.legal_name) AS partner_name, k.name AS category_name, v.title, v.kind, v.price, v.vat_rate_bp, c.status AS change,
         (SELECT count(*)::int FROM service_orders x WHERE x.listing_id = l.id) AS orders
    FROM service_listings l JOIN partner_orgs o ON o.id = l.partner_id JOIN service_categories k ON k.code = l.category
    LEFT JOIN service_listing_versions c ON c.listing_id = l.id AND c.status <> 'approved'
    JOIN service_listing_versions v ON v.id = coalesce(l.current_version_id, c.id)`;

const toListing = (r: Record<string, unknown>): ListingRow => ({
  id: text(r.id),
  partnerId: text(r.partner_id),
  partnerName: text(r.partner_name),
  category: text(r.category),
  categoryName: text(r.category_name),
  status: text(r.status),
  pausedBy: opt(r.paused_by),
  reason: opt(r.status_reason),
  title: text(r.title),
  kind: text(r.kind),
  price: opt(r.price),
  vatRateBp: Number(r.vat_rate_bp),
  change: opt(r.change),
  views: Number(r.views),
  orders: Number(r.orders),
});

/** A provider's listings, or every listing for Control Room: those that wait for a review first. */
export async function listings(partnerId?: string): Promise<ListingRow[]> {
  const rows = await sqlp()`${LISTINGS()} WHERE l.status <> 'removed' ${partnerId ? sqlp()`AND l.partner_id = ${partnerId}` : sqlp()``}
    ORDER BY (c.status IS DISTINCT FROM 'in_review'), (l.status <> 'live'), v.title LIMIT 1000`;
  return rows.map(toListing);
}

export type ListingDetail = ListingRow & { versions: Version[]; membership: string | null };

export async function listing(id: string, partnerId?: string): Promise<ListingDetail | null> {
  if (!isId(id)) return null;
  const [r] = await sqlp()`${LISTINGS()} WHERE l.id = ${id} ${partnerId ? sqlp()`AND l.partner_id = ${partnerId}` : sqlp()``}`;
  if (!r) return null;
  const [versions, [s]] = await Promise.all([
    sqlp()`SELECT * FROM service_listing_versions WHERE listing_id = ${id} ORDER BY version DESC`,
    sqlp()`SELECT membership FROM service_provider_settings WHERE partner_id = ${text(r.partner_id)}`,
  ]);
  return { ...toListing(r), versions: versions.map(toVersion), membership: opt(s?.membership) };
}

export type ListingInput = Omit<Version, 'id' | 'version' | 'status' | 'vatRateBp' | 'reviewNote' | 'submittedAt'>;

function checked(v: ListingInput): ListingInput {
  const cut = (s: string, n: number) => s.trim().slice(0, n);
  if (v.title.trim().length < 5) throw new Error('Give the service a clear name.');
  if (v.summary.trim().length < 10) throw new Error('Say in one sentence what the customer gets.');
  if (v.description.trim().length < 30) throw new Error('Describe the service in at least a few sentences.');
  const price = v.kind === 'quote' ? null : (v.price ?? '').replace(/,/g, '').trim();
  if (price !== null && (!/^\d{1,10}(\.\d{1,2})?$/.test(price) || Number(price) <= 0)) throw new Error('Enter the price before VAT.');
  if (v.cancellation === 'custom' && !v.cancellationText?.trim()) throw new Error('Write your cancellation policy.');
  if (v.accessJob && (v.accessReason ?? '').trim().length < 10) throw new Error('Say why the service needs access to the customer’s books.');
  return {
    ...v,
    price,
    title: cut(v.title, 120),
    summary: cut(v.summary, 240),
    description: cut(v.description, 6000),
    included: cut(v.included, 2000),
    excluded: cut(v.excluded, 2000),
    cancellationText: v.cancellation === 'custom' ? cut(v.cancellationText!, 1000) : null,
    warranty: v.warranty?.trim().slice(0, 1000) || null,
    accessJob: v.accessJob || null,
    accessReason: v.accessJob ? cut(v.accessReason!, 500) : null,
    questions: v.questions.map((q) => ({ ask: cut(q.ask, 300), required: q.required })).filter((q) => q.ask).slice(0, 15),
    districts: v.districts.map((d) => cut(d, 60)).filter(Boolean).slice(0, 25),
    languages: v.languages.slice(0, 5),
  };
}

/** Saves the open change of a listing, or starts one; a new listing gets its first version. Returns the listing. */
export async function saveListing(partnerId: string, by: string, listingId: string | null, category: string, input: ListingInput): Promise<string> {
  const v = checked(input);
  return sqlp().begin(async (tx) => {
    let id = listingId;
    if (!id) {
      const [l] = await tx`INSERT INTO service_listings (partner_id, category, created_by) VALUES (${partnerId}, ${category}, ${by}) RETURNING id`;
      id = text(l!.id);
    }
    const [own] = await tx`SELECT l.id, public.company_vat_bp(o.own_tenant_id) AS vat FROM service_listings l JOIN partner_orgs o ON o.id = l.partner_id WHERE l.id = ${id} AND l.partner_id = ${partnerId} FOR UPDATE OF l`;
    if (!own) throw new Error('That listing was not found.');
    let [open] = await tx`SELECT id, status FROM service_listing_versions WHERE listing_id = ${id} AND status <> 'approved'`;
    if (open?.status === 'in_review') throw new Error('BookOne is reviewing this listing. You can change it after that.');
    if (!open) {
      [open] = await tx`
        INSERT INTO service_listing_versions (listing_id, version, kind, title, summary, description, price, delivery_days, cancellation, cancellation_text, created_by)
        SELECT ${id}, coalesce(max(version), 0) + 1, ${v.kind}, ${v.title}, ${v.summary}, ${v.description}, ${v.price}::numeric, ${v.deliveryDays}, ${v.cancellation}, ${v.cancellationText}, ${by}
          FROM service_listing_versions WHERE listing_id = ${id} RETURNING id, status`;
    }
    await tx`
      UPDATE service_listing_versions SET kind = ${v.kind}, title = ${v.title}, summary = ${v.summary}, description = ${v.description}, included = ${v.included}, excluded = ${v.excluded},
             price = ${v.price}::numeric, vat_rate_bp = ${Number(own.vat)}, delivery_days = ${v.deliveryDays}, revisions = ${v.revisions}, unpaid_days = ${v.unpaidDays}, cancellation = ${v.cancellation},
             cancellation_text = ${v.cancellationText}, warranty = ${v.warranty}, access_job = ${v.accessJob}, access_reason = ${v.accessReason}, questions = ${JSON.stringify(v.questions)}::text::jsonb,
             districts = ${v.districts}, languages = ${v.languages}
       WHERE id = ${text(open!.id)}`;
    return id;
  });
}

export async function submitListing(partnerId: string, by: string, listingId: string): Promise<void> {
  const [v] = await sqlp()`
    UPDATE service_listing_versions v SET status = 'in_review', submitted_by = ${by}, vat_rate_bp = public.company_vat_bp(o.own_tenant_id) FROM service_listings l JOIN partner_orgs o ON o.id = l.partner_id
     WHERE v.listing_id = l.id AND l.id = ${listingId} AND l.partner_id = ${partnerId} AND v.status IN ('draft', 'changes_requested') RETURNING v.id, v.title`;
  if (!v) throw new Error('There is no change to send for review.');
  await tellOperators('A listing waits for review', `${text(v.title)}\n\nControl Room → Marketplace → Listing review.`, `listing_review:${text(v.id)}:${Date.now()}`);
}

export async function reviewListing(listingId: string, by: string, ok: boolean, note: string): Promise<string> {
  const [v] = await sqlp()`
    UPDATE service_listing_versions v SET status = ${ok ? 'approved' : 'changes_requested'}, reviewed_by = ${by}, review_note = ${note.trim().slice(0, 1000) || null} FROM service_listings l
     WHERE v.listing_id = l.id AND l.id = ${listingId} AND v.status = 'in_review' RETURNING v.id, v.title, l.partner_id`;
  if (!v) throw new Error('This listing does not wait for a review.');
  await tellPartnerSide(
    text(v.partner_id),
    ok ? `Your listing is approved: ${text(v.title)}` : `Change your listing: ${text(v.title)}`,
    ok ? 'Companies can see and order it now.' : note,
    `listing_reviewed:${text(v.id)}:${Date.now()}`,
    `/hub/services/listings/${listingId}`,
  );
  return text(v.title);
}

export async function setListingStatus(listingId: string, status: 'live' | 'paused' | 'removed', who: 'provider' | 'bookone', reason: string, partnerId?: string): Promise<string> {
  const now = await listing(listingId, partnerId);
  if (!now) throw new Error('That listing was not found.');
  if (who === 'provider' && now.status === 'paused' && now.pausedBy !== 'provider' && status === 'live') {
    throw new Error(now.pausedBy === 'fees' ? 'BookOne’s fees are overdue. The listing is live again when they are paid (Payouts → Fee statements).' : 'BookOne paused this listing. Contact BookOne to make it live again.');
  }
  await sqlp()`UPDATE service_listings SET status = ${status}, paused_by = ${status === 'live' ? null : who}, status_reason = ${reason.trim().slice(0, 500) || null} WHERE id = ${listingId}`;
  if (who === 'bookone') {
    const said = { live: 'live again', paused: 'paused', removed: 'removed' }[status];
    await tellPartnerSide(now.partnerId, `BookOne: your listing is ${said}`, `${now.title}${reason.trim() ? `\n\n${reason.trim()}` : ''}`, `listing_status:${listingId}:${Date.now()}`, `/hub/services/listings/${listingId}`);
  }
  return now.title;
}

// ---------- What companies see ----------

export type Offer = {
  id: string;
  providerId: string;
  versionId: string;
  category: string;
  categoryName: string;
  title: string;
  summary: string;
  kind: string;
  price: string | null;
  vatRateBp: number;
  deliveryDays: number;
  districts: string[];
  languages: string[];
  providerName: string;
  logo: string | null;
  liveSince: string | null;
  /** Null while there are too few reviews to show, or in a category without them. */
  rating: number | null;
  reviews: number;
  finished: number;
};

export async function offers(): Promise<Offer[]> {
  const rows = await sqlp()`
    SELECT l.id, l.partner_id, l.first_live_at, l.category, k.name AS category_name, p.logo_key, k.show_ratings, v.id AS version_id, v.title, v.summary, v.kind, v.price, v.vat_rate_bp, v.delivery_days, v.districts, v.languages,
           coalesce(o.trading_name, o.legal_name) AS provider_name, f.completed, f.rating, f.reviews, s.reviews_shown_from
      FROM service_listings l JOIN service_listing_versions v ON v.id = l.current_version_id JOIN service_categories k ON k.code = l.category AND k.active
      JOIN partner_orgs o ON o.id = l.partner_id LEFT JOIN service_provider_settings p ON p.partner_id = o.id CROSS JOIN LATERAL public.service_provider_figures(o.id) f CROSS JOIN marketplace_settings s
     WHERE l.status = 'live' AND s.is_open ORDER BY k.sort_order, f.rating DESC NULLS LAST, f.completed DESC, v.title LIMIT 1000`;
  return rows.map((r) => ({
    id: text(r.id),
    providerId: text(r.partner_id),
    versionId: text(r.version_id),
    category: text(r.category),
    categoryName: text(r.category_name),
    title: text(r.title),
    summary: text(r.summary),
    kind: text(r.kind),
    price: opt(r.price),
    vatRateBp: Number(r.vat_rate_bp),
    deliveryDays: Number(r.delivery_days),
    districts: r.districts as string[],
    languages: r.languages as string[],
    providerName: text(r.provider_name),
    logo: logoUrl(text(r.partner_id), r.logo_key),
    liveSince: iso(r.first_live_at),
    rating: r.show_ratings && Number(r.reviews) >= Number(r.reviews_shown_from) ? Number(r.rating) : null,
    reviews: r.show_ratings ? Number(r.reviews) : 0,
    finished: Number(r.completed),
  }));
}

export type Review = { id: string; orderId: string; rating: number; body: string; again: boolean | null; at: string; reply: string | null; status: string; title: string; company: string; partnerName: string };

export async function reviews(f: { partnerId?: string; all?: boolean } = {}): Promise<Review[]> {
  const rows = await sqlp()`
    SELECT r.*, v.title, t.name AS company, coalesce(o.trading_name, o.legal_name) AS partner_name
      FROM service_reviews r JOIN service_orders x ON x.id = r.order_id JOIN service_listing_versions v ON v.id = x.version_id JOIN tenants t ON t.id = r.tenant_id JOIN partner_orgs o ON o.id = r.partner_id
     WHERE ${f.partnerId ? sqlp()`r.partner_id = ${f.partnerId}` : sqlp()`true`} AND ${f.all ? sqlp()`true` : sqlp()`r.status = 'shown'`} ORDER BY r.created_at DESC LIMIT 500`;
  return rows.map((r) => ({
    id: text(r.id),
    orderId: text(r.order_id),
    rating: Number(r.rating),
    body: text(r.body),
    again: r.again == null ? null : Boolean(r.again),
    at: iso(r.created_at)!,
    reply: opt(r.reply),
    status: text(r.status),
    title: text(r.title),
    company: text(r.company),
    partnerName: text(r.partner_name),
  }));
}

export type OfferDetail = {
  offer: Offer;
  version: Version;
  about: string | null;
  membership: string | null;
  district: string | null;
  notice: string | null;
  goods: boolean;
  showRatings: boolean;
  onTimePct: number | null;
  replyHours: number | null;
  /** Reviews without the reviewer's company: only the words. */
  reviews: { rating: number; body: string; at: string; reply: string | null }[];
  terms: { id: string; title: string; version: number; body: string } | null;
  openOrder: string | null;
  /** Other services of the same provider. */
  more: Offer[];
};

export async function offerDetail(id: string, tenantId: string): Promise<OfferDetail | null> {
  const all = await offers();
  const offer = all.find((o) => o.id === id);
  if (!offer) return null;
  const [[r], [terms], [same]] = await Promise.all([
    sqlp()`
      UPDATE service_listings l SET views = views + 1 FROM service_listing_versions v, partner_orgs o, service_categories k
       WHERE l.id = ${id} AND v.id = l.current_version_id AND o.id = l.partner_id AND k.code = l.category
      RETURNING to_jsonb(v) AS v, o.id AS partner_id, o.district, k.notice, k.goods, k.show_ratings`,
    sqlp()`SELECT id, title, version, body FROM programme_terms WHERE role = 'marketplace' AND effective_from <= public.colombo_today() ORDER BY version DESC LIMIT 1`,
    sqlp()`SELECT id FROM service_orders WHERE listing_id = ${id} AND tenant_id = ${tenantId} AND kind = 'subscription' AND status IN ('awaiting_payment', 'paid', 'in_progress') LIMIT 1`,
  ]);
  const partnerId = text(r!.partner_id);
  const [[s], [f], words] = await Promise.all([
    sqlp()`SELECT about, membership FROM service_provider_settings WHERE partner_id = ${partnerId}`,
    sqlp()`SELECT * FROM public.service_provider_figures(${partnerId}::uuid)`,
    offer.rating !== null ? reviews({ partnerId }) : Promise.resolve([]),
  ]);
  return {
    offer,
    version: toVersion(r!.v as Record<string, unknown>),
    about: opt(s?.about),
    membership: opt(s?.membership),
    district: opt(r!.district),
    notice: opt(r!.notice),
    goods: Boolean(r!.goods),
    showRatings: Boolean(r!.show_ratings),
    onTimePct: f?.on_time_pct == null ? null : Number(f.on_time_pct),
    replyHours: f?.reply_hours == null ? null : Number(f.reply_hours),
    reviews: words.slice(0, 50).map((w) => ({ rating: w.rating, body: w.body, at: w.at, reply: w.reply })),
    terms: terms ? { id: text(terms.id), title: text(terms.title), version: Number(terms.version), body: text(terms.body) } : null,
    openOrder: same ? text(same.id) : null,
    more: all.filter((o) => o.providerId === offer.providerId && o.id !== id).slice(0, 3),
  };
}

/** Why a category may suit this company, from its own settings only. */
export async function suggestions(tenantId: string): Promise<Record<string, string>> {
  const [r] = await sqlp()`SELECT public.company_vat_bp(${tenantId}::uuid) AS vat, EXISTS (SELECT 1 FROM business_documents WHERE tenant_id = ${tenantId}::uuid AND document_type = 'import_purchase' AND created_at > now() - interval '365 days') AS imports`;
  return { ...(Number(r?.vat) > 0 ? { accounting: 'You are VAT-registered: a firm can file your returns.' } : {}), ...(r?.imports ? { import: 'You import goods: an agent can clear your shipments.' } : {}) };
}

// ---------- Reviews ----------

export async function replyReview(partnerId: string, by: string, id: string, reply: string): Promise<void> {
  if (reply.trim().length < 2) throw new Error('Write your reply.');
  const rows = await sqlp()`UPDATE service_reviews SET reply = ${reply.trim().slice(0, 2000)}, replied_by = ${by} WHERE id = ${id} AND partner_id = ${partnerId} RETURNING id`;
  if (!rows[0]) throw new Error('That review was not found.');
}

export async function removeReview(id: string, by: string, reason: string): Promise<void> {
  if (reason.trim().length < 5) throw new Error('Say why the review is removed.');
  const rows = await sqlp()`UPDATE service_reviews SET status = 'removed', removed_by = ${by}, removed_reason = ${reason.trim().slice(0, 500)} WHERE id = ${id} RETURNING id`;
  if (!rows[0]) throw new Error('That review was not found.');
}
