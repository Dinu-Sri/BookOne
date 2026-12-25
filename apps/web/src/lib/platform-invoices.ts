import 'server-only';

import { randomUUID } from 'node:crypto';
import { centsToNumber, centsToString, toCents } from '@bookone/accounting';
import { platformSql, withTenantContext } from '@bookone/db';
import { longDate, PAYMENT_METHODS, type PaymentMethod } from '@/lib/billing-words';

/**
 * BookOne bills its customers in BookOne (P0c, docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.4, 6.12; migration 097,
 * guard G26 part 1). The platform billing company is an ordinary BookOne company an operator chooses. A BookOne invoice
 * is posted there through the ordinary sales path (numbers, VAT and posting are that company's), then recorded in
 * `platform_invoices` with its lines; a payment is an ordinary receipt there allocated to that invoice. The billing
 * job issues renewals and runs dunning. Money is handled in cents (toCents), never in floating point.
 */

const sqlp = () => platformSql();
const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const dateText = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return text(value).slice(0, 10);
};
const missingTable = (error: unknown) =>
  error instanceof Error && /platform_invoices|billing_tenant_id|platform_due_renewals|platform_run_dunning/.test(error.message) && /does not exist/.test(error.message);

// ---------- Settings ----------

export type InvoiceSettings = {
  billingTenantId: string | null;
  billingTenantName: string | null;
  paymentTermsDays: number;
  reminderDays: number[];
  pastDueAfterDays: number;
  readOnlyAfterDays: number;
  suspendedAfterDays: number;
  incomeAccountCode: string;
  bankAccountCode: string;
  /** Liability for AI credits sold and not yet used (design 6.7; the accountant confirms, Q11). */
  aiCreditAccountCode: string;
  howToPay: string;
};

/** Resellers (design 11.9): days to pay a wholesale invoice, when their clients may leave at once and are moved, and the days
 * a moved client has before its first BookOne invoice. */
export type ResellerSettings = { paymentDays: number; directAfterDays: number; moveAfterDays: number; graceDays: number };

export async function resellerSettings(): Promise<ResellerSettings> {
  const [r] = await sqlp()`
    SELECT reseller_payment_days, reseller_direct_after_days, reseller_move_after_days, reseller_grace_days FROM platform_billing_settings WHERE id = 1`;
  return {
    paymentDays: Number(r?.reseller_payment_days ?? 14),
    directAfterDays: Number(r?.reseller_direct_after_days ?? 30),
    moveAfterDays: Number(r?.reseller_move_after_days ?? 60),
    graceDays: Number(r?.reseller_grace_days ?? 30),
  };
}

export async function saveResellerSettings(s: ResellerSettings, actorUserId: string): Promise<void> {
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (!whole(s.paymentDays, 0, 60)) throw new Error('Days to pay are 0 to 60.');
  if (!whole(s.directAfterDays, 1, 365) || !whole(s.moveAfterDays, s.directAfterDays, 365)) throw new Error('Clients may leave first, and are moved on the same day or later (at most 365 days).');
  if (!whole(s.graceDays, 0, 90)) throw new Error('The days before the first BookOne invoice are 0 to 90.');
  await sqlp()`
    UPDATE platform_billing_settings
       SET reseller_payment_days = ${s.paymentDays}, reseller_direct_after_days = ${s.directAfterDays}, reseller_move_after_days = ${s.moveAfterDays},
           reseller_grace_days = ${s.graceDays}, updated_at = now(), updated_by = ${actorUserId}::uuid
     WHERE id = 1`;
}

export async function invoiceSettings(): Promise<InvoiceSettings> {
  const [row] = await sqlp()`
    SELECT b.billing_tenant_id, t.name AS billing_name, b.payment_terms_days, b.reminder_days, b.past_due_after_days,
           b.read_only_after_days, b.suspended_after_days, b.income_account_code, b.bank_account_code, b.ai_credit_account_code, b.how_to_pay
      FROM platform_billing_settings b LEFT JOIN tenants t ON t.id = b.billing_tenant_id
     WHERE b.id = 1`;
  const days = (value: unknown, fallback: number) => (value === null || value === undefined ? fallback : Number(value));
  return {
    billingTenantId: row?.billing_tenant_id ? String(row.billing_tenant_id) : null,
    billingTenantName: row?.billing_name ? String(row.billing_name) : null,
    paymentTermsDays: days(row?.payment_terms_days, 7),
    reminderDays: Array.isArray(row?.reminder_days) ? (row.reminder_days as unknown[]).map((d) => days(d, 0)) : [3, 7, 14],
    pastDueAfterDays: days(row?.past_due_after_days, 14),
    readOnlyAfterDays: days(row?.read_only_after_days, 30),
    suspendedAfterDays: days(row?.suspended_after_days, 60),
    incomeAccountCode: text(row?.income_account_code) || '4000',
    bankAccountCode: text(row?.bank_account_code) || '1100',
    aiCreditAccountCode: text(row?.ai_credit_account_code) || '2420',
    howToPay: text(row?.how_to_pay),
  };
}

export type BillingCompanyOption = { id: string; name: string };

/** Companies that can be the platform billing company: active, not archived. */
export async function billingCompanyOptions(): Promise<BillingCompanyOption[]> {
  const rows = await sqlp()`
    SELECT id, name FROM tenants
     WHERE voided_at IS NULL AND coalesce(status, 'active') = 'active'
     ORDER BY name LIMIT 500`;
  return rows.map((r) => ({ id: String(r.id), name: String(r.name) }));
}

export async function saveInvoiceSettings(input: {
  billingTenantId: string | null;
  paymentTermsDays: number;
  reminderDays: number[];
  pastDueAfterDays: number;
  readOnlyAfterDays: number;
  suspendedAfterDays: number;
  incomeAccountCode: string;
  bankAccountCode: string;
  aiCreditAccountCode: string;
  howToPay: string;
  actorUserId: string;
}): Promise<void> {
  const whole = (n: number) => Number.isInteger(n);
  if (![input.paymentTermsDays, input.pastDueAfterDays, input.readOnlyAfterDays, input.suspendedAfterDays].every(whole)) {
    throw new Error('Days are whole numbers.');
  }
  if (input.paymentTermsDays < 0 || input.paymentTermsDays > 60) throw new Error('Days to pay are 0 to 60.');
  if (!(input.pastDueAfterDays >= 1 && input.readOnlyAfterDays >= input.pastDueAfterDays && input.suspendedAfterDays >= input.readOnlyAfterDays && input.suspendedAfterDays <= 730)) {
    throw new Error('The steps go in order: past due, then read-only, then suspended (at most 730 days).');
  }
  const reminders = [...new Set(input.reminderDays)].filter((d) => whole(d) && d >= 1 && d <= 365).sort((a, b) => a - b);
  if (reminders.length > 6) throw new Error('At most six reminders.');
  const income = input.incomeAccountCode.trim();
  const bank = input.bankAccountCode.trim();
  const aiCredit = input.aiCreditAccountCode.trim() || '2420';
  if (input.billingTenantId) {
    const [company] = await sqlp()`
      SELECT id, public.tenant_access_state(id) AS state FROM tenants WHERE id = ${input.billingTenantId}::uuid AND voided_at IS NULL`;
    if (!company) throw new Error('That company was not found.');
    if (String(company.state) !== 'full') throw new Error('The billing company must be active.');
    const accounts = await sqlp()`
      SELECT code, type FROM accounts WHERE tenant_id = ${input.billingTenantId}::uuid AND code IN (${income}, ${bank}, ${aiCredit})`;
    const kind = (code: string) => accounts.find((a) => String(a.code) === code)?.type;
    if (kind(income) !== 'revenue') throw new Error(`The billing company has no income account ${income}.`);
    if (kind(bank) !== 'asset') throw new Error(`The billing company has no bank account ${bank}.`);
    if (kind(aiCredit) !== 'liability')
      throw new Error(`The billing company has no liability account ${aiCredit} for AI credits not yet used. Add it to its chart of accounts, or enter another.`);
  }
  await sqlp()`
    UPDATE platform_billing_settings
       SET billing_tenant_id = ${input.billingTenantId}::uuid, payment_terms_days = ${input.paymentTermsDays},
           reminder_days = ${reminders}::integer[], past_due_after_days = ${input.pastDueAfterDays},
           read_only_after_days = ${input.readOnlyAfterDays}, suspended_after_days = ${input.suspendedAfterDays},
           income_account_code = ${income || '4000'}, bank_account_code = ${bank || '1100'}, ai_credit_account_code = ${aiCredit},
           how_to_pay = ${input.howToPay.trim().slice(0, 1000) || null},
           updated_at = now(), updated_by = ${input.actorUserId}::uuid
     WHERE id = 1`;
}

// ---------- Invoices ----------

export type PlatformInvoiceLine = { description: string; quantity: number; unitPrice: string; amount: string; productCode: string; discount: string | null };

export type PlatformInvoiceRow = {
  id: string;
  subscriptionId: string;
  tenantId: string;
  tenantName: string;
  billingTenantId: string;
  billingTenantName: string;
  documentId: string;
  documentNumber: string;
  kind: string;
  billingPeriod: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  issueDate: string;
  dueDate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  paidAmount: string;
  balance: string;
  status: string;
  voidReason: string | null;
  /** Days past the due date while open (0 when not yet due). */
  daysOverdue: number;
  /** The latest reminder or step taken by dunning, if any. */
  lastStep: string | null;
};

function invoiceRow(r: Record<string, unknown>): PlatformInvoiceRow {
  const total = toCents(text(r.total) || '0');
  const paid = toCents(text(r.paid_amount) || '0');
  return {
    id: String(r.id),
    subscriptionId: String(r.subscription_id),
    tenantId: String(r.tenant_id),
    tenantName: text(r.tenant_name),
    billingTenantId: String(r.billing_tenant_id),
    billingTenantName: text(r.billing_name),
    documentId: String(r.document_id),
    documentNumber: String(r.document_number),
    kind: String(r.kind),
    billingPeriod: r.billing_period ? String(r.billing_period) : null,
    periodStart: r.period_start ? dateText(r.period_start) : null,
    periodEnd: r.period_end ? dateText(r.period_end) : null,
    issueDate: dateText(r.issue_date),
    dueDate: dateText(r.due_date),
    subtotal: text(r.subtotal),
    taxTotal: text(r.tax_total),
    total: text(r.total),
    paidAmount: text(r.paid_amount),
    balance: String(r.status) === 'void' ? '0.00' : centsToString(total - paid),
    status: String(r.status),
    voidReason: r.void_reason ? String(r.void_reason) : null,
    daysOverdue: r.days_overdue === null || r.days_overdue === undefined ? 0 : Math.max(0, Number(r.days_overdue)),
    lastStep: r.last_step ? String(r.last_step) : null,
  };
}

const INVOICE_COLUMNS = (sql: ReturnType<typeof sqlp>) => sql`
  i.*, t.name AS tenant_name, bt.name AS billing_name,
  CASE WHEN i.status = 'open' THEN public.colombo_today() - i.due_date END AS days_overdue,
  (SELECT e.step FROM platform_dunning_events e WHERE e.invoice_id = i.id ORDER BY e.created_at DESC, e.days_overdue DESC LIMIT 1) AS last_step`;

export async function listPlatformInvoices(filter: { tenantId?: string } = {}): Promise<PlatformInvoiceRow[]> {
  try {
    const sql = sqlp();
    const rows = await sql`
      SELECT ${INVOICE_COLUMNS(sql)}
        FROM platform_invoices i JOIN tenants t ON t.id = i.tenant_id JOIN tenants bt ON bt.id = i.billing_tenant_id
       WHERE ${filter.tenantId ? sql`i.tenant_id = ${filter.tenantId}::uuid` : sql`true`}
       ORDER BY i.issue_date DESC, i.created_at DESC
       LIMIT 2000`;
    return rows.map((r) => invoiceRow(r));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

export async function platformInvoice(id: string): Promise<(PlatformInvoiceRow & { lines: PlatformInvoiceLine[]; payments: PlatformPaymentRow[] }) | null> {
  const sql = sqlp();
  const [row] = await sql`
    SELECT ${INVOICE_COLUMNS(sql)}
      FROM platform_invoices i JOIN tenants t ON t.id = i.tenant_id JOIN tenants bt ON bt.id = i.billing_tenant_id
     WHERE i.id = ${id}::uuid`;
  if (!row) return null;
  const lines = await sql`
    SELECT description, quantity, unit_price, amount, product_code, discount FROM platform_invoice_lines
     WHERE invoice_id = ${id}::uuid ORDER BY sort_order, created_at`;
  return {
    ...invoiceRow(row),
    lines: lines.map((l) => ({
      description: String(l.description),
      quantity: Number(l.quantity),
      unitPrice: text(l.unit_price),
      amount: text(l.amount),
      productCode: String(l.product_code),
      discount: Number(l.discount ?? 0) > 0 ? text(l.discount) : null,
    })),
    payments: await listPlatformPayments({ invoiceId: id }),
  };
}

/** The seller on a BookOne invoice: the billing company's name, address and tax number, for the printed copy. */
export async function billingCompanyProfile(tenantId: string): Promise<{ name: string; address: string; tin: string; vatNumber: string }> {
  const [row] = await sqlp()`
    SELECT t.name,
           (SELECT cp.legal_name FROM company_profiles cp WHERE cp.tenant_id = t.id AND cp.voided_at IS NULL ORDER BY cp.created_at LIMIT 1) AS legal_name,
           (SELECT concat_ws(', ', nullif(cp.address_line_1, ''), nullif(cp.address_line_2, ''), nullif(cp.city, ''))
              FROM company_profiles cp WHERE cp.tenant_id = t.id AND cp.voided_at IS NULL ORDER BY cp.created_at LIMIT 1) AS address,
           (SELECT tp.tin FROM tax_profiles tp WHERE tp.tenant_id = t.id ORDER BY tp.id LIMIT 1) AS tin,
           (SELECT tp.vat_number FROM tax_profiles tp WHERE tp.tenant_id = t.id ORDER BY tp.id LIMIT 1) AS vat_number
      FROM tenants t
     WHERE t.id = ${tenantId}::uuid`;
  return {
    name: text(row?.legal_name) || text(row?.name),
    address: text(row?.address),
    tin: text(row?.tin),
    vatNumber: text(row?.vat_number),
  };
}

/** A line's gross is cents; a welcome discount (migration 105) comes off it: the line's amount is cents − discount. */
type Line = {
  productCode: string;
  priceId: string | null;
  relatedTenantId: string | null;
  description: string;
  cents: bigint;
  discount?: { cents: bigint; months: number; attributionId: string };
};

/** half_up_share (coreguard): a × b ÷ c, half a cent up. */
const halfUp = (a: bigint, b: bigint, c: bigint): bigint => (2n * a * b + c) / (2n * c);

/**
 * The welcome discount a referred company is due on its next invoice (docs/PARTNER_PROGRAMME_DESIGN.md 9.2; migration
 * 105): the live attribution's terms give the rate and the months; a monthly invoice uses one month, a yearly invoice what
 * is left (up to 12). Null when nothing is due, or before migration 105.
 */
async function welcomeDiscountFor(tenantId: string, period: 'month' | 'year', licenceCents: bigint): Promise<{ cents: bigint; months: number; attributionId: string; partner: string; ratePct: string } | null> {
  try {
    const [a] = await sqlp()`
      SELECT a.id, coalesce(o.trading_name, o.legal_name) AS partner,
             coalesce((t.rates->>'welcome_discount_bp')::int, 0) AS rate, coalesce((t.rates->>'welcome_discount_months')::int, 0) AS months,
             public.welcome_months_used(a.tenant_id) AS used
        FROM referral_attributions a JOIN programme_terms t ON t.id = a.terms_id JOIN partner_orgs o ON o.id = a.partner_id
       WHERE a.tenant_id = ${tenantId}::uuid AND a.status IN ('pending', 'active') LIMIT 1`;
    if (!a) return null;
    const periodMonths = period === 'year' ? 12 : 1;
    const left = Math.min(periodMonths, Number(a.months) - Number(a.used));
    const rate = Number(a.rate);
    if (rate <= 0 || left <= 0 || licenceCents <= 0n) return null;
    const cents = halfUp(licenceCents, BigInt(rate * left), BigInt(10000 * periodMonths));
    if (cents <= 0n) return null;
    return { cents, months: left, attributionId: String(a.id), partner: String(a.partner), ratePct: String(rate / 100) };
  } catch (error) {
    if (error instanceof Error && /welcome_months_used|does not exist/.test(error.message)) return null;
    throw error;
  }
}

export const PRODUCT_LINE: Record<string, string> = {
  licence: 'BookOne licence',
  extra_company: 'Extra company',
  extra_website: 'Extra brand website',
};

/** The person BookOne posts as in the billing company when no operator is acting (the billing job): its first owner. */
export async function billingActor(billingTenantId: string, actorUserId: string | null): Promise<{ id: string; platformRole: 'super_admin' | 'user' }> {
  if (actorUserId) return { id: actorUserId, platformRole: 'super_admin' };
  const [owner] = await sqlp()`
    SELECT user_id FROM tenant_memberships
     WHERE tenant_id = ${billingTenantId}::uuid AND role = 'owner' AND kind = 'member' AND status = 'active' AND voided_at IS NULL
     ORDER BY created_at LIMIT 1`;
  if (!owner) throw new Error('The billing company has no owner to post as.');
  return { id: String(owner.user_id), platformRole: 'user' };
}

/**
 * Issues the subscription invoice for one period (default: the next period not yet invoiced, never before today): the licence and every open add-on at the
 * public price in force on the first day, posted as a sales invoice of the billing company. Idempotent per period.
 */
export async function issueSubscriptionInvoice(input: {
  subscriptionId: string;
  periodStart?: string | null;
  actorUserId: string | null;
}): Promise<{ invoiceId: string; documentNumber: string; tenantId: string }> {
  const settings = await invoiceSettings();
  const billing = settings.billingTenantId;
  if (!billing) throw new Error('Choose the billing company first (Control Room → Billing → Settings).');
  const sql = sqlp();
  const [sub] = await sql`
    SELECT s.id, s.tenant_id, s.status, s.billing_period, s.billing_owner, t.name AS tenant_name, public.colombo_today()::text AS today,
           GREATEST(public.colombo_today(), (SELECT max(i.period_end) FROM platform_invoices i
                                    WHERE i.subscription_id = s.id AND i.kind = 'subscription' AND i.status <> 'void'))::text AS next_start
      FROM platform_subscriptions s JOIN tenants t ON t.id = s.tenant_id
     WHERE s.id = ${input.subscriptionId}::uuid`;
  if (!sub) throw new Error('Subscription not found.');
  const tenantId = String(sub.tenant_id);
  if (['complimentary', 'cancelled'].includes(String(sub.status))) throw new Error('A complimentary or cancelled subscription is not invoiced.');
  if (tenantId === billing) throw new Error('The billing company does not invoice itself.');
  // Refused before anything is posted (the database refuses it too, guard G26).
  if (String(sub.billing_owner) === 'reseller') throw new Error('This company is billed through its reseller, not by BookOne.');
  const period = String(sub.billing_period) === 'year' ? 'year' : 'month';
  const today = String(sub.today);
  const start = input.periodStart && /^\d{4}-\d{2}-\d{2}$/.test(input.periodStart) ? input.periodStart : String(sub.next_start);
  const [{ end, last }] = (await sql`
    SELECT (${start}::date + ${period === 'year' ? sql`interval '1 year'` : sql`interval '1 month'`})::date::text AS end,
           (${start}::date + ${period === 'year' ? sql`interval '1 year'` : sql`interval '1 month'`} - interval '1 day')::date::text AS last`) as unknown as Array<{ end: string; last: string }>;

  const existing = await sql`
    SELECT id, document_number FROM platform_invoices
     WHERE subscription_id = ${input.subscriptionId}::uuid AND kind = 'subscription' AND period_start = ${start}::date AND status <> 'void'`;
  if (existing[0]) return { invoiceId: String(existing[0].id), documentNumber: String(existing[0].document_number), tenantId };

  const priceFor = async (product: string) => {
    const [p] = await sql`
      SELECT id, amount::text AS amount FROM platform_prices
       WHERE product_code = ${product} AND audience = 'public' AND period = ${period} AND effective_from <= ${start}::date
       ORDER BY effective_from DESC LIMIT 1`;
    if (!p) throw new Error(`There is no ${period === 'year' ? 'yearly' : 'monthly'} price for ${PRODUCT_LINE[product] ?? product}.`);
    return { id: String(p.id), cents: toCents(String(p.amount)) };
  };
  const span = `${longDate(start)} to ${longDate(last)}`;
  const licence = await priceFor('licence');
  const lines: Line[] = [
    { productCode: 'licence', priceId: licence.id, relatedTenantId: tenantId, description: `${PRODUCT_LINE.licence}: ${String(sub.tenant_name)}, ${span}`, cents: licence.cents },
  ];
  const items = await sql`
    SELECT i.product_code, i.related_tenant_id, rt.name AS related_name
      FROM platform_subscription_items i LEFT JOIN tenants rt ON rt.id = i.related_tenant_id
     WHERE i.subscription_id = ${input.subscriptionId}::uuid AND i.product_code IN ('extra_company', 'extra_website')
       AND i.starts_at < (${start}::date + 1) AND (i.ends_at IS NULL OR i.ends_at > ${start}::date)
     ORDER BY i.product_code, i.starts_at`;
  for (const item of items) {
    const code = String(item.product_code);
    const price = await priceFor(code);
    const who = item.related_name ? `: ${String(item.related_name)}` : '';
    lines.push({
      productCode: code,
      priceId: price.id,
      relatedTenantId: item.related_tenant_id ? String(item.related_tenant_id) : null,
      description: `${PRODUCT_LINE[code] ?? code}${who}, ${span}`,
      cents: price.cents,
    });
  }

  const welcome = await welcomeDiscountFor(tenantId, period, licence.cents);
  if (welcome) {
    lines[0] = {
      ...lines[0]!,
      description: `${lines[0]!.description} (welcome discount ${welcome.ratePct} % from ${welcome.partner}'s referral)`,
      discount: { cents: welcome.cents, months: welcome.months, attributionId: welcome.attributionId },
    };
  }

  const [vat] = await sql`SELECT vat_registered FROM sales_settings WHERE tenant_id = ${billing}::uuid LIMIT 1`;
  const [voided] = await sql`
    SELECT count(*)::int AS n FROM platform_invoices
     WHERE subscription_id = ${input.subscriptionId}::uuid AND period_start = ${start}::date AND status = 'void'`;
  // One tag per subscription, period and attempt, written into the document's notes: when the sales invoice was posted
  // but linking it failed (a guard said no, the connection dropped), the next attempt finds that document and links it
  // instead of posting a second one.
  const tag = `BookOne ref ${input.subscriptionId.slice(0, 8)}-${start}-${Number(voided?.n ?? 0)}`;
  const [orphan] = await sql`
    SELECT d.id FROM business_documents d
     WHERE d.tenant_id = ${billing}::uuid AND d.document_type = 'sales_invoice' AND d.posted_at IS NOT NULL
       AND d.status <> 'void' AND d.notes LIKE ${'%' + tag}
       AND NOT EXISTS (SELECT 1 FROM platform_invoices i WHERE i.document_id = d.id)
     ORDER BY d.created_at LIMIT 1`;

  let documentId: string;
  if (orphan) {
    documentId = String(orphan.id);
  } else {
    const [due] = await sql`SELECT (public.colombo_today() + ${settings.paymentTermsDays}::int)::text AS d`;
    const actor = await billingActor(billing, input.actorUserId);
    const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
    const posted = await withTenantContext(billing, () =>
      createCommercialDocumentWithUser(
        {
          id: actor.id,
          email: 'billing@bookone.local',
          name: 'BookOne billing',
          tenantId: billing,
          homeTenantId: billing,
          role: 'owner',
          platformRole: actor.platformRole,
          jobSlug: 'owner',
          jobId: null,
        },
        {
          documentType: 'sales_invoice',
          partyName: String(sub.tenant_name),
          issueDate: today,
          dueDate: String(due?.d ?? today),
          notes: `BookOne subscription, ${period === 'year' ? 'yearly' : 'monthly'}: ${span} · ${tag}`,
          invoiceKind: text(vat?.vat_registered) === '1' ? 'tax_invoice' : 'commercial',
          intent: 'post',
          idempotencyKey: `bo-inv-${input.subscriptionId}-${start}-${Number(voided?.n ?? 0)}-${today}`,
          lines: lines.map((line) => ({
            description: line.description,
            quantity: 1,
            unitPrice: centsToNumber(line.cents),
            discountAmount: line.discount ? centsToNumber(line.discount.cents) : 0,
            accountCode: settings.incomeAccountCode,
          })),
        },
        { alreadyAuthorized: true },
      ),
    );
    if (!posted.ok || !posted.id) throw new Error(posted.error ?? 'The billing company could not post the invoice.');
    documentId = posted.id;
  }
  const [doc] = await sql`
    SELECT document_number, issue_date::text AS issue_date, due_date::text AS due_date,
           subtotal::text AS subtotal, tax_total::text AS tax_total, total::text AS total
      FROM business_documents WHERE id = ${documentId}::uuid`;
  if (!doc) throw new Error('The posted invoice was not found.');
  const linesCents = lines.reduce((sum, line) => sum + line.cents - (line.discount?.cents ?? 0n), 0n);
  if (toCents(String(doc.subtotal)) !== linesCents) {
    throw new Error(
      `Sales invoice ${String(doc.document_number)} in the billing company does not match today's prices: credit it there (a sales return), then issue again.`,
    );
  }

  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO platform_invoices (id, subscription_id, tenant_id, billing_tenant_id, document_id, document_number, kind,
                                     billing_period, period_start, period_end, issue_date, due_date, subtotal, tax_total, total, created_by)
      VALUES (${id}::uuid, ${input.subscriptionId}::uuid, ${tenantId}::uuid, ${billing}::uuid, ${documentId}::uuid, ${String(doc.document_number)},
              'subscription', ${period}, ${start}::date, ${end}::date, ${String(doc.issue_date)}::date, ${String(doc.due_date ?? doc.issue_date)}::date,
              ${String(doc.subtotal)}::numeric, ${String(doc.tax_total)}::numeric, ${String(doc.total)}::numeric, ${input.actorUserId}::uuid)`;
    let order = 0;
    for (const line of lines) {
      if (line.discount) {
        await tx`
          INSERT INTO platform_invoice_lines (invoice_id, product_code, price_id, related_tenant_id, description, quantity, unit_price, amount, sort_order,
                                              discount, discount_kind, discount_months, discount_attribution_id)
          VALUES (${id}::uuid, ${line.productCode}, ${line.priceId}::uuid, ${line.relatedTenantId}::uuid, ${line.description.slice(0, 300)}, 1,
                  ${centsToString(line.cents)}::numeric, ${centsToString(line.cents - line.discount.cents)}::numeric, ${order++},
                  ${centsToString(line.discount.cents)}::numeric, 'referral_welcome', ${line.discount.months}, ${line.discount.attributionId}::uuid)`;
        continue;
      }
      await tx`
        INSERT INTO platform_invoice_lines (invoice_id, product_code, price_id, related_tenant_id, description, quantity, unit_price, amount, sort_order)
        VALUES (${id}::uuid, ${line.productCode}, ${line.priceId}::uuid, ${line.relatedTenantId}::uuid, ${line.description.slice(0, 300)}, 1,
                ${centsToString(line.cents)}::numeric, ${centsToString(line.cents)}::numeric, ${order++})`;
    }
  });
  return { invoiceId: id, documentNumber: String(doc.document_number), tenantId };
}

/**
 * The customer (or an operator) chooses monthly or yearly: the first invoice is issued now, for a period that starts
 * today, or when a running trial ends. Paying it makes the subscription active (the database does that, migration 097).
 */
export async function choosePlan(input: { tenantId: string; period: 'month' | 'year'; actorUserId: string | null }): Promise<{ invoiceId: string; documentNumber: string }> {
  const sql = sqlp();
  const [sub] = await sql`
    SELECT s.id, s.status, s.status_reason, s.billing_owner, s.trial_ends_at, (s.trial_ends_at AT TIME ZONE 'Asia/Colombo')::date::text AS trial_end_day,
           public.colombo_today()::text AS today
      FROM platform_subscriptions s WHERE s.id = public.tenant_subscription_id(${input.tenantId}::uuid)`;
  if (!sub) throw new Error('This company has no subscription.');
  const status = String(sub.status);
  const reason = text(sub.status_reason);
  const allowed = status === 'trial' || status === 'active' || (status === 'read_only' && reason === 'trial_ended');
  if (String(sub.billing_owner) === 'reseller') throw new Error('Your reseller bills you for BookOne. Contact it, or move to direct billing first.');
  if (!allowed) throw new Error('Contact BookOne to change this subscription.');
  const [open] = await sql`
    SELECT document_number FROM platform_invoices WHERE subscription_id = ${String(sub.id)}::uuid AND kind = 'subscription' AND status = 'open' LIMIT 1`;
  if (open) throw new Error(`Invoice ${String(open.document_number)} is waiting to be paid.`);
  const [paid] = await sql`SELECT 1 FROM platform_invoices WHERE subscription_id = ${String(sub.id)}::uuid AND kind = 'subscription' AND status = 'paid' LIMIT 1`;
  if (paid && status === 'active') throw new Error('Your plan renews by itself; BookOne sends the next invoice when this period ends.');
  await sql`UPDATE platform_subscriptions SET billing_period = ${input.period} WHERE id = ${String(sub.id)}::uuid`;
  const trialEnd = text(sub.trial_end_day);
  const start = status === 'trial' && trialEnd > String(sub.today) ? trialEnd : String(sub.today);
  const issued = await issueSubscriptionInvoice({ subscriptionId: String(sub.id), periodStart: start, actorUserId: input.actorUserId });
  return { invoiceId: issued.invoiceId, documentNumber: issued.documentNumber };
}

// ---------- AI credits ----------

export type AiPackOption = { code: string; name: string; credits: number; price: string; priceId: string };

/** The AI credit packs on sale today (public, one-off prices; design 6.7), smallest first. */
export async function aiPackOptions(): Promise<AiPackOption[]> {
  const rows = await sqlp()`
    SELECT p.code, p.name, p.credits, pr.id AS price_id, pr.amount::text AS amount
      FROM platform_products p
      JOIN LATERAL (
        SELECT id, amount FROM platform_prices
         WHERE product_code = p.code AND audience = 'public' AND period = 'once' AND effective_from <= public.colombo_today()
         ORDER BY effective_from DESC LIMIT 1
      ) pr ON true
     WHERE p.kind = 'ai_pack' AND coalesce(p.credits, 0) > 0
     ORDER BY p.credits`;
  return rows.map((r) => ({ code: String(r.code), name: String(r.name), credits: Number(r.credits), price: String(r.amount), priceId: String(r.price_id) }));
}

/**
 * Sells AI credit packs to a company (design 6.7): a BookOne invoice of kind ai_credits, posted in the billing company to the
 * AI credits liability account. The credits are added when it is paid (the database does that, migration 098); unpaid, it is
 * never chased. One open AI credits invoice at a time. Retry-safe like subscription invoices (tag, idempotency key).
 */
export async function issueAiCreditInvoice(input: {
  tenantId: string;
  packCode: string;
  quantity: number;
  actorUserId: string | null;
  /** An operator posts as themselves in the billing company; a customer's order is posted as its owner. */
  asOperator: boolean;
}): Promise<{ invoiceId: string; documentNumber: string }> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 20) throw new Error('Choose 1 to 20 packs.');
  const settings = await invoiceSettings();
  const billing = settings.billingTenantId;
  if (!billing) throw new Error('BookOne cannot take AI credit orders yet. Try again later, or contact BookOne.');
  if (input.tenantId === billing) throw new Error('The billing company does not invoice itself.');
  const sql = sqlp();
  const [sub] = await sql`
    SELECT s.id, s.status, t.name AS tenant_name, public.colombo_today()::text AS today
      FROM platform_subscriptions s, tenants t
     WHERE s.id = public.tenant_subscription_id(${input.tenantId}::uuid) AND t.id = ${input.tenantId}::uuid`;
  if (!sub) throw new Error('This company has no BookOne subscription. Contact BookOne.');
  if (String(sub.status) === 'cancelled') throw new Error('This subscription is cancelled.');
  const [open] = await sql`
    SELECT document_number FROM platform_invoices WHERE tenant_id = ${input.tenantId}::uuid AND kind = 'ai_credits' AND status = 'open' LIMIT 1`;
  if (open) throw new Error(`Invoice ${String(open.document_number)} for AI credits is waiting to be paid.`);
  const pack = (await aiPackOptions()).find((p) => p.code === input.packCode);
  if (!pack) throw new Error('Choose a pack from the list.');
  const [account] = await sql`
    SELECT type FROM accounts WHERE tenant_id = ${billing}::uuid AND code = ${settings.aiCreditAccountCode} LIMIT 1`;
  if (!account || String(account.type) !== 'liability') {
    console.error(`[billing] AI credits account ${settings.aiCreditAccountCode} is missing in the billing company`);
    throw new Error('BookOne cannot take AI credit orders right now. Try again later, or contact BookOne.');
  }

  const today = String(sub.today);
  const unitCents = toCents(pack.price);
  const lineCents = unitCents * BigInt(input.quantity);
  const credits = pack.credits * input.quantity;
  const description = `${pack.name}: ${credits.toLocaleString('en-LK')} AI credits for ${String(sub.tenant_name)}, valid 12 months from payment`;
  const [count] = await sql`SELECT count(*)::int AS n FROM platform_invoices WHERE tenant_id = ${input.tenantId}::uuid AND kind = 'ai_credits'`;
  const n = Number(count?.n ?? 0);
  const tag = `BookOne ref ${input.tenantId.slice(0, 8)}-ai-${n}`;
  const [orphan] = await sql`
    SELECT d.id FROM business_documents d
     WHERE d.tenant_id = ${billing}::uuid AND d.document_type = 'sales_invoice' AND d.posted_at IS NOT NULL
       AND d.status <> 'void' AND d.notes LIKE ${'%' + tag}
       AND NOT EXISTS (SELECT 1 FROM platform_invoices i WHERE i.document_id = d.id)
     ORDER BY d.created_at LIMIT 1`;

  let documentId: string;
  if (orphan) {
    documentId = String(orphan.id);
  } else {
    const [vat] = await sql`SELECT vat_registered FROM sales_settings WHERE tenant_id = ${billing}::uuid LIMIT 1`;
    const [due] = await sql`SELECT (public.colombo_today() + ${settings.paymentTermsDays}::int)::text AS d`;
    const actor = await billingActor(billing, input.asOperator ? input.actorUserId : null);
    const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
    const posted = await withTenantContext(billing, () =>
      createCommercialDocumentWithUser(
        {
          id: actor.id,
          email: 'billing@bookone.local',
          name: 'BookOne billing',
          tenantId: billing,
          homeTenantId: billing,
          role: 'owner',
          platformRole: actor.platformRole,
          jobSlug: 'owner',
          jobId: null,
        },
        {
          documentType: 'sales_invoice',
          partyName: String(sub.tenant_name),
          issueDate: today,
          dueDate: String(due?.d ?? today),
          notes: `BookOne AI credits: ${credits.toLocaleString('en-LK')} credits · ${tag}`,
          invoiceKind: text(vat?.vat_registered) === '1' ? 'tax_invoice' : 'commercial',
          intent: 'post',
          idempotencyKey: `bo-ai-${input.tenantId}-${n}-${today}`,
          lines: [
            {
              description,
              quantity: input.quantity,
              unitPrice: centsToNumber(unitCents),
              discountAmount: 0,
              accountCode: settings.aiCreditAccountCode,
            },
          ],
        },
        { alreadyAuthorized: true },
      ),
    );
    if (!posted.ok || !posted.id) throw new Error(posted.error ?? 'The billing company could not post the invoice.');
    documentId = posted.id;
  }
  const [doc] = await sql`
    SELECT document_number, issue_date::text AS issue_date, due_date::text AS due_date,
           subtotal::text AS subtotal, tax_total::text AS tax_total, total::text AS total
      FROM business_documents WHERE id = ${documentId}::uuid`;
  if (!doc) throw new Error('The posted invoice was not found.');
  if (toCents(String(doc.subtotal)) !== lineCents) {
    throw new Error(`Sales invoice ${String(doc.document_number)} in the billing company does not match today's price: credit it there, then try again.`);
  }
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO platform_invoices (id, subscription_id, tenant_id, billing_tenant_id, document_id, document_number, kind,
                                     issue_date, due_date, subtotal, tax_total, total, created_by)
      VALUES (${id}::uuid, ${String(sub.id)}::uuid, ${input.tenantId}::uuid, ${billing}::uuid, ${documentId}::uuid, ${String(doc.document_number)},
              'ai_credits', ${String(doc.issue_date)}::date, ${String(doc.due_date ?? doc.issue_date)}::date,
              ${String(doc.subtotal)}::numeric, ${String(doc.tax_total)}::numeric, ${String(doc.total)}::numeric, ${input.actorUserId}::uuid)`;
    await tx`
      INSERT INTO platform_invoice_lines (invoice_id, product_code, price_id, related_tenant_id, description, quantity, unit_price, amount, sort_order)
      VALUES (${id}::uuid, ${pack.code}, ${pack.priceId}::uuid, ${input.tenantId}::uuid, ${description.slice(0, 300)}, ${input.quantity},
              ${centsToString(unitCents)}::numeric, ${centsToString(lineCents)}::numeric, 0)`;
  });
  return { invoiceId: id, documentNumber: String(doc.document_number) };
}

export type AiCreditLotRow = {
  id: string;
  source: 'allowance' | 'trial' | 'purchase' | 'adjustment';
  credits: number;
  used: number;
  validFrom: string;
  /** The last day the credits can be used (Sri Lanka time). */
  expiresAt: string;
  note: string;
  documentNumber: string;
};

/** A company's AI credits, newest first (Control Room reads any company; the company reads its own through its own page). */
export async function listAiCreditLots(tenantId: string): Promise<AiCreditLotRow[]> {
  const rows = await sqlp()`
    SELECT l.id, l.source, l.credits, l.used, l.valid_from,
           ((l.expires_at AT TIME ZONE 'Asia/Colombo') - interval '1 second')::date::text AS last_day,
           coalesce(l.note, '') AS note, coalesce(i.document_number, '') AS doc
      FROM ai_credit_lots l LEFT JOIN platform_invoices i ON i.id = l.invoice_id
     WHERE l.tenant_id = ${tenantId}::uuid
     ORDER BY l.created_at DESC LIMIT 50`.catch(() => []);
  return rows.map((r) => ({
    id: String(r.id),
    source: String(r.source) as AiCreditLotRow['source'],
    credits: Number(r.credits),
    used: Number(r.used),
    validFrom: dateText(r.valid_from),
    expiresAt: text(r.last_day),
    note: text(r.note),
    documentNumber: text(r.doc),
  }));
}

/** Voids an unpaid BookOne invoice (guard G26: with a reason, final). The billing company's sales invoice is credited. */
export async function voidPlatformInvoice(input: { invoiceId: string; reason: string; actorUserId: string }): Promise<{ tenantId: string }> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say why the invoice is voided.');
  const inv = await platformInvoice(input.invoiceId);
  if (!inv) throw new Error('Invoice not found.');
  if (inv.status !== 'open') throw new Error('Only an unpaid invoice can be voided.');
  if (toCents(inv.paidAmount) !== 0n) throw new Error('This invoice has payments: refund them first.');
  const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
  const [today] = await sqlp()`SELECT public.colombo_today()::text AS d`;
  const credited = await withTenantContext(inv.billingTenantId, () =>
    createCommercialDocumentWithUser(
      {
        id: input.actorUserId,
        email: 'billing@bookone.local',
        name: 'BookOne billing',
        tenantId: inv.billingTenantId,
        homeTenantId: inv.billingTenantId,
        role: 'owner',
        platformRole: 'super_admin',
        jobSlug: 'owner',
        jobId: null,
      },
      {
        documentType: 'sales_return',
        partyName: inv.tenantName,
        issueDate: String(today?.d),
        sourceDocumentId: inv.documentId,
        notes: `BookOne invoice ${inv.documentNumber} voided: ${reason}`.slice(0, 1000),
        intent: 'post',
        idempotencyKey: `bo-void-${inv.id}`,
        lines: inv.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: centsToNumber(toCents(line.unitPrice)),
          discountAmount: 0,
        })),
      },
      { alreadyAuthorized: true },
    ),
  );
  if (!credited.ok) throw new Error(credited.error ?? 'The billing company could not credit the invoice.');
  await sqlp()`UPDATE platform_invoices SET status = 'void', void_reason = ${reason.slice(0, 300)} WHERE id = ${input.invoiceId}::uuid`;
  return { tenantId: inv.tenantId };
}

// ---------- Payments ----------

export type PlatformPaymentRow = {
  id: string;
  invoiceId: string;
  documentNumber: string;
  tenantId: string;
  tenantName: string;
  kind: string;
  method: string;
  amount: string;
  receivedOn: string;
  clearedOn: string | null;
  reference: string | null;
  createdAt: string;
};

export async function listPlatformPayments(filter: { tenantId?: string; invoiceId?: string } = {}): Promise<PlatformPaymentRow[]> {
  try {
    const sql = sqlp();
    const rows = await sql`
      SELECT p.*, i.document_number, t.name AS tenant_name
        FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id JOIN tenants t ON t.id = p.tenant_id
       WHERE ${filter.tenantId ? sql`p.tenant_id = ${filter.tenantId}::uuid` : sql`true`}
         AND ${filter.invoiceId ? sql`p.invoice_id = ${filter.invoiceId}::uuid` : sql`true`}
       ORDER BY p.received_on DESC, p.created_at DESC
       LIMIT 2000`;
    return rows.map((r) => ({
      id: String(r.id),
      invoiceId: String(r.invoice_id),
      documentNumber: String(r.document_number),
      tenantId: String(r.tenant_id),
      tenantName: text(r.tenant_name),
      kind: String(r.kind),
      method: String(r.method),
      amount: text(r.amount),
      receivedOn: dateText(r.received_on),
      clearedOn: r.cleared_on ? dateText(r.cleared_on) : null,
      reference: r.reference ? String(r.reference) : null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : text(r.created_at),
    }));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

/** What an operator typed for a payment to BookOne, checked: the method and the amount in cents. */
export function paymentInput(input: { method: string; receivedOn: string; amount: string }): { method: PaymentMethod; cents: bigint } {
  if (!(PAYMENT_METHODS as readonly string[]).includes(input.method)) throw new Error('Choose how it was paid.');
  const method = input.method as PaymentMethod;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn)) throw new Error('Choose the day it was received.');
  if (!/^\d+(\.\d{1,2})?$/.test(input.amount.replace(/,/g, '').trim())) throw new Error('Enter the amount received.');
  const cents = toCents(input.amount.replace(/,/g, '').trim());
  if (cents <= 0n) throw new Error('Enter the amount received.');
  return { method, cents };
}

/** Posts a receipt in the billing company, allocated to a sales invoice BookOne sent, and returns its transaction. */
export async function receiveInBillingCompany(
  inv: { documentId: string; billingTenantId: string },
  input: { method: PaymentMethod; cents: bigint; receivedOn: string; operationKey: string; actorUserId: string },
): Promise<string> {
  const settings = await invoiceSettings();
  const account = input.method === 'card' ? '1200' : input.method === 'cash' ? '1000' : settings.bankAccountCode;
  const operationKey = /^[\w-]{8,80}$/.test(input.operationKey) ? input.operationKey : randomUUID();

  // A receipt posted and allocated in the billing company whose BookOne payment was never written (the write failed after
  // posting) is linked now instead of posting a second one, when its amount is the amount entered.
  const [orphan] = await sqlp()`
    SELECT s.payment_transaction_id AS tx
      FROM settlement_allocations s JOIN business_documents d ON d.transaction_id = s.invoice_transaction_id
     WHERE d.id = ${inv.documentId}::uuid AND s.tenant_id = ${inv.billingTenantId}::uuid AND s.allocated_amount = ${centsToString(input.cents)}::numeric
       AND s.voided_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM platform_payments p WHERE p.transaction_id = s.payment_transaction_id)
       AND NOT EXISTS (SELECT 1 FROM reseller_payments p WHERE p.transaction_id = s.payment_transaction_id)
       AND NOT EXISTS (SELECT 1 FROM platform_fee_payments p WHERE p.transaction_id = s.payment_transaction_id)
       AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_transaction_id = s.payment_transaction_id)
     ORDER BY s.created_at LIMIT 1`;
  let transactionId: string;
  if (orphan) {
    transactionId = String(orphan.tx);
  } else {
    const { receivePaymentForPlatformInvoice } = await import('@/app/actions/documents');
    transactionId = await receivePaymentForPlatformInvoice(
      { id: input.actorUserId, tenantId: inv.billingTenantId },
      { documentId: inv.documentId, paymentDate: input.receivedOn, paymentAccountCode: account, amount: centsToNumber(input.cents), operationKey },
    );
  }
  return transactionId;
}

/**
 * Records a payment to BookOne: an ordinary receipt in the billing company, allocated to the invoice's sales invoice,
 * then the platform payment that names it. A bank transfer or cash clears on the day received; a cheque or card when
 * an operator marks it cleared.
 */
export async function recordPlatformPayment(input: {
  invoiceId: string;
  amount: string;
  method: string;
  receivedOn: string;
  reference: string;
  operationKey: string;
  actorUserId: string;
}): Promise<{ tenantId: string; documentNumber: string }> {
  const { method, cents } = paymentInput(input);
  const inv = await platformInvoice(input.invoiceId);
  if (!inv) throw new Error('Invoice not found.');
  if (inv.status !== 'open') throw new Error('This invoice is not waiting for payment.');
  if (cents > toCents(inv.balance)) throw new Error(`That is more than is due (${inv.balance}).`);
  const transactionId = await receiveInBillingCompany(inv, { method, cents, receivedOn: input.receivedOn, operationKey: input.operationKey, actorUserId: input.actorUserId });
  const cleared = method === 'bank_transfer' || method === 'cash' ? input.receivedOn : null;
  await sqlp()`
    INSERT INTO platform_payments (invoice_id, tenant_id, billing_tenant_id, kind, method, amount, received_on, cleared_on, reference, transaction_id, created_by)
    SELECT ${inv.id}::uuid, ${inv.tenantId}::uuid, ${inv.billingTenantId}::uuid, 'payment', ${method}, ${centsToString(cents)}::numeric,
           ${input.receivedOn}::date, ${cleared}::date, ${input.reference.trim().slice(0, 120) || null}, ${transactionId}::uuid, ${input.actorUserId}::uuid
     WHERE NOT EXISTS (SELECT 1 FROM platform_payments WHERE transaction_id = ${transactionId}::uuid)`;
  return { tenantId: inv.tenantId, documentNumber: inv.documentNumber };
}

export async function markPaymentCleared(input: { paymentId: string; clearedOn: string }): Promise<{ tenantId: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.clearedOn)) throw new Error('Choose the day it cleared.');
  const rows = await sqlp()`
    UPDATE platform_payments SET cleared_on = ${input.clearedOn}::date
     WHERE id = ${input.paymentId}::uuid AND cleared_on IS NULL RETURNING tenant_id`;
  if (!rows[0]) throw new Error('That payment was not found, or has cleared already.');
  return { tenantId: String(rows[0].tenant_id) };
}

// ---------- The billing job ----------

/** Issues every renewal that is due and runs dunning. Returns what it did. Never throws for one bad subscription. */
export async function runInvoicingOnce(): Promise<{ renewals: number; dunning: number; failures: string[] }> {
  const failures: string[] = [];
  let renewals = 0;
  try {
    const settings = await invoiceSettings();
    if (settings.billingTenantId) {
      const due = await sqlp()`SELECT subscription_id, period_start::text AS period_start FROM public.platform_due_renewals(public.colombo_today(), 0)`;
      for (const row of due) {
        try {
          await issueSubscriptionInvoice({ subscriptionId: String(row.subscription_id), periodStart: String(row.period_start), actorUserId: null });
          renewals += 1;
        } catch (error) {
          failures.push(`${String(row.subscription_id)}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    const [d] = await sqlp()`SELECT public.platform_run_dunning(public.colombo_today()) AS n`;
    return { renewals, dunning: Number(d?.n ?? 0), failures };
  } catch (error) {
    if (missingTable(error)) return { renewals, dunning: 0, failures };
    throw error;
  }
}
