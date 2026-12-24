import 'server-only';
import { randomUUID } from 'node:crypto';
import { centsToNumber, centsToString, toCents } from '@bookone/accounting';
import { platformSql, withTenantContext } from '@bookone/db';
import { longDate, periodSpan } from '@/lib/billing-words';
import { notifyInApp, queueEmail } from '@/lib/notify';
import {
  billingActor,
  invoiceSettings,
  paymentInput,
  PRODUCT_LINE,
  receiveInBillingCompany,
  resellerSettings,
  type PlatformInvoiceLine,
  type PlatformInvoiceRow,
  type PlatformPaymentRow,
} from '@/lib/platform-invoices';
import { tellClientEvents } from '@/lib/reseller-work';
import { tellResellerChanges } from '@/lib/resellers';
import { tellCompanySide } from '@/lib/support-links';

/**
 * What BookOne sells to resellers (docs/PARTNER_PROGRAMME_DESIGN.md 11.4, 11.6, 11.9; migration 109, guard G26 part 6; CoreGuard
 * CG-R13). On the 1st, one invoice per reseller for the month ahead, a line per client and product: the database works out the
 * lines (`reseller_charges`), the billing company posts an ordinary sales invoice, and `reseller_invoices` names it. A payment is
 * an ordinary receipt there; the unused days of a client that was moved are an ordinary sales return. Every step can be run
 * again: it finds what was done.
 */
const sqlp = () => platformSql();
const text = (v: unknown): string => (v == null ? '' : String(v));
const missing = (error: unknown) => error instanceof Error && /reseller_/.test(error.message) && /does not exist/.test(error.message);
const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

export type ResellerInvoice = Omit<PlatformInvoiceRow, 'subscriptionId' | 'tenantId'> & { partnerId: string; month: string };
/** In the shape of any BookOne invoice, for the same printed copy. */
export type ResellerInvoiceDetail = ResellerInvoice & { lines: PlatformInvoiceLine[]; payments: PlatformPaymentRow[] };

// ---------- Reading ----------

function toInvoice(r: Record<string, unknown>): ResellerInvoice {
  const balance = toCents(text(r.total)) - toCents(text(r.settled));
  const month = text(r.month);
  return {
    id: text(r.id),
    partnerId: text(r.partner_id),
    tenantName: text(r.partner_name),
    billingTenantId: text(r.billing_tenant_id),
    billingTenantName: text(r.billing_name),
    documentId: text(r.document_id),
    documentNumber: text(r.document_number),
    kind: 'reseller',
    billingPeriod: 'month',
    month,
    periodStart: month,
    periodEnd: nextMonth(month),
    issueDate: text(r.issue_date),
    dueDate: text(r.due_date),
    subtotal: text(r.subtotal),
    taxTotal: text(r.tax_total),
    total: text(r.total),
    paidAmount: text(r.settled),
    balance: r.status === 'void' || balance < 0n ? '0.00' : centsToString(balance),
    status: text(r.status),
    voidReason: r.void_reason ? text(r.void_reason) : null,
    daysOverdue: Math.max(0, Number(r.days_overdue ?? 0)),
    lastStep: r.last_step ? text(r.last_step) : null,
  };
}

export async function resellerInvoices(filter: { partnerId?: string; id?: string } = {}): Promise<ResellerInvoice[]> {
  try {
    const sql = sqlp();
    const rows = await sql`
      SELECT i.id, i.partner_id, i.billing_tenant_id, i.document_id, i.document_number, i.month::text AS month, i.issue_date::text AS issue_date,
             i.due_date::text AS due_date, i.subtotal, i.tax_total, i.total, i.settled, i.status, i.void_reason, o.legal_name AS partner_name, t.name AS billing_name,
             CASE WHEN i.status = 'open' THEN public.colombo_today() - i.due_date END AS days_overdue,
             (SELECT e.step FROM reseller_overdue_events e WHERE e.invoice_id = i.id ORDER BY e.created_at DESC, e.days_overdue DESC, length(e.step) DESC LIMIT 1) AS last_step
        FROM reseller_invoices i JOIN partner_orgs o ON o.id = i.partner_id JOIN tenants t ON t.id = i.billing_tenant_id
       WHERE ${filter.partnerId ? sql`i.partner_id = ${filter.partnerId}::uuid` : sql`true`} AND ${filter.id ? sql`i.id = ${filter.id}::uuid` : sql`true`}
       ORDER BY i.month DESC, i.created_at DESC LIMIT 1000`;
    return rows.map(toInvoice);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function resellerInvoice(id: string): Promise<ResellerInvoiceDetail | null> {
  const [invoice] = await resellerInvoices({ id });
  if (!invoice) return null;
  const lines = await sqlp()`SELECT description, amount, product_code FROM reseller_invoice_lines WHERE invoice_id = ${id} ORDER BY sort_order`;
  const paid = await sqlp()`
    SELECT id, kind, method, amount, received_on::text AS on, reference, created_at FROM reseller_payments WHERE invoice_id = ${id}
    UNION ALL
    SELECT c.id, 'credit', '', c.total, (c.created_at AT TIME ZONE 'Asia/Colombo')::date::text, d.document_number, c.created_at
      FROM reseller_credits c JOIN business_documents d ON d.id = c.document_id WHERE c.invoice_id = ${id}
    ORDER BY created_at`;
  return {
    ...invoice,
    lines: lines.map((l) => ({ description: text(l.description), quantity: 1, unitPrice: text(l.amount), amount: text(l.amount), productCode: text(l.product_code), discount: null })),
    payments: paid.map((p) => ({
      id: text(p.id),
      invoiceId: id,
      documentNumber: invoice.documentNumber,
      tenantId: '',
      tenantName: invoice.tenantName,
      kind: text(p.kind),
      method: text(p.method),
      amount: text(p.amount),
      receivedOn: text(p.on),
      clearedOn: text(p.on),
      reference: p.reference ? text(p.reference) : null,
      createdAt: text(p.created_at),
    })),
  };
}

export type Charge = {
  linkId: string;
  tenantId: string;
  itemId: string | null;
  productCode: string;
  priceId: string;
  from: string;
  to: string;
  days: number;
  monthDays: number;
  unitPrice: string;
  amount: string;
  description: string;
};

async function charges(partnerId: string, month: string): Promise<Charge[]> {
  const rows = await sqlp()`
    SELECT c.link_id, c.tenant_id, c.item_id, c.product_code, c.price_id, c.covers_from::text AS f, c.covers_to::text AS u, c.days, c.month_days,
           c.unit_price::text AS unit_price, c.amount::numeric(14, 2)::text AS amount, t.name AS client, rt.name AS related
      FROM public.reseller_charges(${partnerId}::uuid, ${month}::date) c JOIN tenants t ON t.id = c.tenant_id
      LEFT JOIN platform_subscription_items i ON i.id = c.item_id LEFT JOIN tenants rt ON rt.id = i.related_tenant_id
     ORDER BY t.name, c.tenant_id, c.covers_from, (c.product_code <> 'licence'), c.product_code, c.item_id`;
  return rows.map((r) => {
    const product = PRODUCT_LINE[text(r.product_code)] ?? text(r.product_code);
    if (!r.price_id) throw new Error(`There is no monthly wholesale price for ${product} on ${longDate(text(r.f))} (Control Room → Billing → Prices).`);
    const part = Number(r.days) < Number(r.month_days) ? ` (${Number(r.days)} of ${Number(r.month_days)} days)` : '';
    const extra = r.related ? `, ${text(r.related)}` : '';
    return {
      linkId: text(r.link_id),
      tenantId: text(r.tenant_id),
      itemId: r.item_id ? text(r.item_id) : null,
      productCode: text(r.product_code),
      priceId: text(r.price_id),
      from: text(r.f),
      to: text(r.u),
      days: Number(r.days),
      monthDays: Number(r.month_days),
      unitPrice: text(r.unit_price),
      amount: text(r.amount),
      description: `${text(r.client)}: ${product}${extra}, ${longDate(text(r.f))} to ${longDate(text(r.u))}${part}`.slice(0, 300),
    };
  });
}

/** What the reseller's next invoice comes to today, before VAT, and its day (the 1st of next month). */
export async function nextResellerInvoice(partnerId: string): Promise<{ on: string; amount: string; clients: number }> {
  const [d] = await sqlp()`SELECT (date_trunc('month', public.colombo_today()::timestamp) + interval '1 month')::date::text AS next`;
  const rows = await charges(partnerId, text(d!.next));
  return { on: text(d!.next), amount: centsToString(rows.reduce((sum, c) => sum + toCents(c.amount), 0n)), clients: new Set(rows.map((c) => c.tenantId)).size };
}

// ---------- Posting in the billing company ----------

type DocumentInput = Parameters<(typeof import('@/app/actions/commercial-docs'))['createCommercialDocumentWithUser']>[1];
type Posted = { id: string; number: string; issueDate: string; dueDate: string; subtotal: string; tax: string; total: string };

/**
 * Posts a document in the billing company, or finds the one an earlier attempt posted but could not link (its tag ends the
 * document's notes), and gives its amounts. The amount before VAT must be the one worked out.
 */
async function postOnce(billing: string, actorUserId: string | null, tag: string, expected: bigint, input: DocumentInput): Promise<Posted> {
  const sql = sqlp();
  const [found] = await sql`
    SELECT d.id FROM business_documents d
     WHERE d.tenant_id = ${billing}::uuid AND d.document_type = ${input.documentType} AND d.posted_at IS NOT NULL AND d.status <> 'void' AND d.notes LIKE ${`%${tag}`}
       AND NOT EXISTS (SELECT 1 FROM reseller_invoices i WHERE i.document_id = d.id) AND NOT EXISTS (SELECT 1 FROM reseller_credits c WHERE c.document_id = d.id)
     ORDER BY d.created_at LIMIT 1`;
  let id = found ? text(found.id) : '';
  if (!id) {
    const actor = await billingActor(billing, actorUserId);
    const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
    const posted = await withTenantContext(billing, () =>
      createCommercialDocumentWithUser(
        { id: actor.id, email: 'billing@bookone.local', name: 'BookOne billing', tenantId: billing, homeTenantId: billing, role: 'owner', platformRole: actor.platformRole, jobSlug: 'owner', jobId: null },
        { ...input, notes: `${input.notes ?? ''} · ${tag}` },
        { alreadyAuthorized: true },
      ),
    );
    if (!posted.ok || !posted.id) throw new Error(posted.error ?? 'The billing company could not post the document.');
    id = posted.id;
  }
  const [d] = await sql`
    SELECT document_number, issue_date::text AS issued, due_date::text AS due, subtotal::text AS subtotal, tax_total::text AS tax, total::text AS total
      FROM business_documents WHERE id = ${id}::uuid`;
  if (toCents(text(d!.subtotal)) !== expected) {
    throw new Error(`${text(d!.document_number)} in the billing company does not match what the reseller is charged now: credit it there, then try again.`);
  }
  return { id, number: text(d!.document_number), issueDate: text(d!.issued), dueDate: text(d!.due ?? d!.issued), subtotal: text(d!.subtotal), tax: text(d!.tax), total: text(d!.total) };
}

async function billingCompany(): Promise<{ id: string; income: string; vat: boolean }> {
  const settings = await invoiceSettings();
  if (!settings.billingTenantId) throw new Error('Choose the billing company first (Control Room → Billing → Settings).');
  const [vat] = await sqlp()`SELECT vat_registered FROM sales_settings WHERE tenant_id = ${settings.billingTenantId}::uuid LIMIT 1`;
  return { id: settings.billingTenantId, income: settings.incomeAccountCode, vat: text(vat?.vat_registered) === '1' };
}

/** Issues a reseller's invoice for a month that has begun: everything it is charged up to that month's end. */
export async function issueResellerInvoice(partnerId: string, month: string, actorUserId: string | null): Promise<{ id: string; documentNumber: string }> {
  const sql = sqlp();
  const [existing] = await sql`SELECT id, document_number FROM reseller_invoices WHERE partner_id = ${partnerId} AND month = ${month}::date AND status <> 'void'`;
  if (existing) return { id: text(existing.id), documentNumber: text(existing.document_number) };
  const billing = await billingCompany();
  const { paymentDays } = await resellerSettings();
  const lines = await charges(partnerId, month);
  if (lines.length === 0) throw new Error('This reseller is charged nothing for that month.');
  const [p] = await sql`
    SELECT o.legal_name, public.colombo_today()::text AS today, (public.colombo_today() + ${paymentDays}::int)::text AS due,
           (SELECT count(*)::int FROM reseller_invoices i WHERE i.partner_id = o.id AND i.month = ${month}::date) AS n
      FROM partner_orgs o WHERE o.id = ${partnerId}`;
  const attempt = `${partnerId.slice(0, 8)}-${month}-${Number(p!.n)}`;
  const doc = await postOnce(billing.id, actorUserId, `BookOne reseller ref ${attempt}`, lines.reduce((sum, l) => sum + toCents(l.amount), 0n), {
    documentType: 'sales_invoice',
    partyName: text(p!.legal_name),
    issueDate: text(p!.today),
    dueDate: text(p!.due),
    notes: `BookOne wholesale, ${periodSpan(month, nextMonth(month))}`,
    invoiceKind: billing.vat ? 'tax_invoice' : 'commercial',
    intent: 'post',
    idempotencyKey: `bo-rs-${attempt}-${text(p!.today)}`,
    lines: lines.map((l) => ({ description: l.description, quantity: 1, unitPrice: centsToNumber(toCents(l.amount)), discountAmount: 0, accountCode: billing.income })),
  });
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO reseller_invoices (id, partner_id, billing_tenant_id, document_id, document_number, month, issue_date, due_date, subtotal, tax_total, total, created_by)
      VALUES (${id}, ${partnerId}, ${billing.id}, ${doc.id}, ${doc.number}, ${month}::date, ${doc.issueDate}::date, ${doc.dueDate}::date,
              ${doc.subtotal}::numeric, ${doc.tax}::numeric, ${doc.total}::numeric, ${actorUserId ?? 'job'})`;
    for (const [i, l] of lines.entries()) {
      await tx`
        INSERT INTO reseller_invoice_lines (invoice_id, link_id, tenant_id, item_id, product_code, price_id, covers_from, covers_to, days, month_days, unit_price, amount, description, sort_order)
        VALUES (${id}, ${l.linkId}, ${l.tenantId}, ${l.itemId}, ${l.productCode}, ${l.priceId}, ${l.from}::date, ${l.to}::date, ${l.days}, ${l.monthDays},
                ${l.unitPrice}::numeric, ${l.amount}::numeric, ${l.description}, ${i})`;
    }
  });
  await tellMoney(partnerId, `BookOne invoice ${doc.number}`, `Your wholesale invoice for ${periodSpan(month, nextMonth(month))} is LKR ${doc.total}, due ${longDate(doc.dueDate)}. See Payouts → Wholesale invoices in the Partner Hub.`, `reseller_invoice:${id}`, id);
  return { id, documentNumber: doc.number };
}

/** Credits the unused days of a client that was moved during a month it was invoiced for. */
async function creditMovedClient(invoiceId: string, linkId: string): Promise<void> {
  const inv = await resellerInvoice(invoiceId);
  const [l] = await sqlp()`
    SELECT t.name, k.ended_on::text AS ended, public.colombo_today()::text AS today, public.reseller_credit_due(${invoiceId}, ${linkId})::numeric(14, 2)::text AS amount
      FROM reseller_links k JOIN tenants t ON t.id = k.tenant_id WHERE k.id = ${linkId}`;
  if (!inv || !l) return;
  const { income } = await billingCompany();
  const attempt = `${invoiceId.slice(0, 8)}-${linkId.slice(0, 8)}`;
  const doc = await postOnce(inv.billingTenantId, null, `BookOne reseller credit ${attempt}`, toCents(text(l.amount)), {
    documentType: 'sales_return',
    partyName: inv.tenantName,
    issueDate: text(l.today),
    sourceDocumentId: inv.documentId,
    notes: `BookOne wholesale invoice ${inv.documentNumber}: ${text(l.name)} moved to direct billing on ${longDate(text(l.ended))}`,
    intent: 'post',
    idempotencyKey: `bo-rc-${attempt}`,
    // An amount line (it names an account): a return of goods would give back whole months at the invoice's price.
    lines: [{ description: `${text(l.name)}: unused days from ${longDate(text(l.ended))}`, quantity: 1, unitPrice: centsToNumber(toCents(text(l.amount))), discountAmount: 0, accountCode: income }],
  });
  await sqlp()`
    INSERT INTO reseller_credits (invoice_id, link_id, document_id, subtotal, tax_total, total, created_by)
    VALUES (${invoiceId}, ${linkId}, ${doc.id}, ${doc.subtotal}::numeric, ${doc.tax}::numeric, ${doc.total}::numeric, 'job')`;
  await tellMoney(inv.partnerId, `BookOne credit note ${doc.number}`, `LKR ${doc.total} on invoice ${inv.documentNumber}, for the unused days of ${text(l.name)}.`, `reseller_credit:${doc.id}`, invoiceId);
}

/** Voids an unpaid wholesale invoice; the billing company credits it. The next run issues the month again if it is still due. */
export async function voidResellerInvoice(input: { invoiceId: string; reason: string; actorUserId: string }): Promise<{ documentNumber: string }> {
  const reason = input.reason.trim();
  if (!reason) throw new Error('Say why the invoice is voided.');
  const inv = await resellerInvoice(input.invoiceId);
  if (!inv) throw new Error('Invoice not found.');
  if (inv.status !== 'open' || toCents(inv.paidAmount) !== 0n) throw new Error('Only an invoice with nothing paid or credited can be voided.');
  const [today] = await sqlp()`SELECT public.colombo_today()::text AS d`;
  await postOnce(inv.billingTenantId, input.actorUserId, `BookOne reseller void ${inv.id.slice(0, 13)}`, toCents(inv.subtotal), {
    documentType: 'sales_return',
    partyName: inv.tenantName,
    issueDate: text(today!.d),
    sourceDocumentId: inv.documentId,
    notes: `BookOne wholesale invoice ${inv.documentNumber} voided: ${reason}`.slice(0, 800),
    intent: 'post',
    idempotencyKey: `bo-rv-${inv.id}`,
    lines: inv.lines.map((l) => ({ description: l.description, quantity: 1, unitPrice: centsToNumber(toCents(l.amount)), discountAmount: 0 })),
  });
  await sqlp()`UPDATE reseller_invoices SET status = 'void', void_reason = ${reason.slice(0, 300)} WHERE id = ${inv.id}`;
  await tellMoney(inv.partnerId, `BookOne invoice ${inv.documentNumber} was voided`, reason, `reseller_void:${inv.id}`, inv.id);
  return { documentNumber: inv.documentNumber };
}

export async function recordResellerPayment(input: {
  invoiceId: string;
  amount: string;
  method: string;
  receivedOn: string;
  reference: string;
  operationKey: string;
  actorUserId: string;
}): Promise<{ documentNumber: string }> {
  const { method, cents } = paymentInput(input);
  const inv = await resellerInvoice(input.invoiceId);
  if (!inv) throw new Error('Invoice not found.');
  if (inv.status !== 'open') throw new Error('This invoice is not waiting for payment.');
  if (cents > toCents(inv.balance)) throw new Error(`That is more than is due (${inv.balance}).`);
  const transactionId = await receiveInBillingCompany(inv, { method, cents, receivedOn: input.receivedOn, operationKey: input.operationKey, actorUserId: input.actorUserId });
  await sqlp()`
    INSERT INTO reseller_payments (invoice_id, kind, method, amount, received_on, reference, transaction_id, created_by)
    SELECT ${inv.id}, 'payment', ${method}, ${centsToString(cents)}::numeric, ${input.receivedOn}::date, ${input.reference.trim().slice(0, 120) || null}, ${transactionId}::uuid, ${input.actorUserId}
     WHERE NOT EXISTS (SELECT 1 FROM reseller_payments WHERE transaction_id = ${transactionId}::uuid)`;
  return { documentNumber: inv.documentNumber };
}

// ---------- Telling ----------

/** The reseller's people who can see money: owner, admin, finance. */
async function tellMoney(partnerId: string, title: string, body: string, dedupe: string, invoiceId: string): Promise<void> {
  const rows = await sqlp()`
    SELECT DISTINCT m.user_id, coalesce(u.email, m.email) AS email FROM partner_members m LEFT JOIN auth_users u ON u.id = m.user_id
     WHERE m.partner_id = ${partnerId} AND m.status = 'active' AND m.hub_role IN ('owner', 'admin', 'finance')`;
  for (const r of rows) {
    await notifyInApp({ userId: text(r.user_id), partnerId, title, body, link: `/hub/payouts/wholesale/${invoiceId}` });
    await queueEmail({ to: text(r.email), userId: text(r.user_id), template: 'reseller_invoice', subject: title, body, dedupeKey: `${dedupe}:${text(r.user_id)}` });
  }
}

/** Each step for an unpaid wholesale invoice is told once: reminders to the reseller, and to its clients when they may leave. */
async function tellOverdue(): Promise<void> {
  const rows = await sqlp()`
    UPDATE reseller_overdue_events e SET told_at = now() FROM reseller_invoices i, partner_orgs o
     WHERE e.told_at IS NULL AND i.id = e.invoice_id AND o.id = e.partner_id
    RETURNING e.id, e.step, e.days_overdue, e.invoice_id, e.partner_id, i.document_number, (i.total - i.settled)::text AS balance, coalesce(o.trading_name, o.legal_name) AS name`;
  for (const e of rows) {
    const step = text(e.step);
    const due = `Invoice ${text(e.document_number)} is ${Number(e.days_overdue)} days overdue: LKR ${text(e.balance)} is left to pay.`;
    const after =
      step === 'direct_open'
        ? ' Your clients were told that they may move to direct billing at once.'
        : step === 'moved'
          ? ' Your clients have moved to direct billing with BookOne.'
          : '';
    await tellMoney(text(e.partner_id), step.startsWith('reminder') ? `Reminder: BookOne invoice ${text(e.document_number)}` : `BookOne invoice ${text(e.document_number)} is long overdue`, due + after, `reseller_overdue:${text(e.id)}`, text(e.invoice_id));
    if (step !== 'direct_open') continue;
    const clients = await sqlp()`SELECT tenant_id FROM reseller_links WHERE partner_id = ${e.partner_id} AND status = 'active'`;
    for (const c of clients) {
      await tellCompanySide(
        text(c.tenant_id),
        `Your BookOne provider's account is overdue`,
        `${text(e.name)} has not paid BookOne. Your company is safe and keeps working. To go on without interruption you can pay BookOne directly, at its public price: Company → Subscription → Move to direct billing.`,
        `reseller_direct:${text(e.id)}:${text(c.tenant_id)}`,
      );
    }
  }
}

// ---------- The billing job ----------

/** Planned changes, overdue steps, the month's invoices and credits. Never throws for one bad reseller. */
export async function runResellersOnce(): Promise<{ invoices: number; failures: string[] }> {
  const failures: string[] = [];
  let invoices = 0;
  try {
    await sqlp()`SELECT public.reseller_sweep()`;
    await tellResellerChanges();
    // Tickets of a reseller that no longer answers go to BookOne; changes it made are told (migration 114).
    await sqlp()`SELECT public.reseller_tickets_home()`;
    await tellClientEvents();
    await tellOverdue();
    if (!(await invoiceSettings()).billingTenantId) return { invoices, failures };
    const attempt = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        return 1;
      } catch (error) {
        failures.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
        return 0;
      }
    };
    for (const d of await sqlp()`SELECT partner_id, month::text AS month FROM public.reseller_invoices_due()`) {
      invoices += await attempt(text(d.partner_id), () => issueResellerInvoice(text(d.partner_id), text(d.month), null));
    }
    for (const c of await sqlp()`SELECT invoice_id, link_id FROM public.reseller_credits_due()`) {
      await attempt(`credit ${text(c.invoice_id)}`, () => creditMovedClient(text(c.invoice_id), text(c.link_id)));
    }
    return { invoices, failures };
  } catch (error) {
    if (missing(error)) return { invoices, failures };
    throw error;
  }
}
