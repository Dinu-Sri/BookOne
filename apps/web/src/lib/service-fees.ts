import 'server-only';
import { randomUUID } from 'node:crypto';
import { centsToNumber, centsToString, toCents } from '@bookone/accounting';
import { platformSql } from '@bookone/db';
import { isId, marketSettings, opt, text } from '@/lib/marketplace';
import { invoiceSettings, paymentInput, receiveInBillingCompany } from '@/lib/platform-invoices';
import { bookOrder, ordersToBook, postTagged } from '@/lib/service-books';
import { tellOrderEvents, tellProvider } from '@/lib/service-tell';

/**
 * BookOne's fees on marketplace orders (docs/PARTNER_PROGRAMME_DESIGN.md 12.8; guard G28, CoreGuard CG-R07): once a month one
 * statement per provider, an ordinary sales invoice of the billing company, with the fees of what was paid less the fees of what
 * was refunded. The daily work of the marketplace starts here too.
 */
const sqlp = () => platformSql();
const missing = (error: unknown) => error instanceof Error && /marketplace_|service_|platform_fee_/.test(error.message) && /does not exist/.test(error.message);

export type FeeStatement = {
  id: string;
  partnerId: string;
  partnerName: string;
  month: string;
  documentNumber: string;
  billingTenantId: string;
  documentId: string;
  issueDate: string;
  dueDate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  paid: string;
  balance: string;
  status: string;
  daysOverdue: number;
};

export async function feeStatements(f: { partnerId?: string; id?: string } = {}): Promise<FeeStatement[]> {
  if (f.id && !isId(f.id)) return [];
  const rows = await sqlp()`
    SELECT s.*, s.month::text AS m, s.issue_date::text AS issued, s.due_date::text AS due, coalesce(o.trading_name, o.legal_name) AS name,
           CASE WHEN s.status = 'open' THEN greatest(0, public.colombo_today() - s.due_date) ELSE 0 END AS late
      FROM platform_fee_statements s JOIN partner_orgs o ON o.id = s.partner_id
     WHERE ${f.partnerId ? sqlp()`s.partner_id = ${f.partnerId}` : sqlp()`true`} AND ${f.id ? sqlp()`s.id = ${f.id}` : sqlp()`true`} ORDER BY s.month DESC, name LIMIT 1000`;
  return rows.map((r) => ({
    id: text(r.id),
    partnerId: text(r.partner_id),
    partnerName: text(r.name),
    month: text(r.m),
    documentNumber: text(r.document_number),
    billingTenantId: text(r.billing_tenant_id),
    documentId: text(r.document_id),
    issueDate: text(r.issued),
    dueDate: text(r.due),
    subtotal: text(r.subtotal),
    taxTotal: text(r.tax_total),
    total: text(r.total),
    paid: text(r.paid),
    balance: centsToString(toCents(text(r.total)) - toCents(text(r.paid))),
    status: text(r.status),
    daysOverdue: Number(r.late),
  }));
}

export type FeeStatementDetail = FeeStatement & {
  lines: { id: string; kind: string; description: string; amount: string }[];
  payments: { id: string; method: string; amount: string; on: string; reference: string | null }[];
  howToPay: string | null;
};

export async function feeStatement(id: string, partnerId?: string): Promise<FeeStatementDetail | null> {
  const [s] = await feeStatements({ id, partnerId });
  if (!s) return null;
  const [lines, payments, settings] = await Promise.all([
    sqlp()`SELECT * FROM platform_fee_lines WHERE statement_id = ${id} ORDER BY (kind = 'credit'), description`,
    sqlp()`SELECT *, received_on::text AS on FROM platform_fee_payments WHERE statement_id = ${id} ORDER BY created_at`,
    invoiceSettings(),
  ]);
  return {
    ...s,
    lines: lines.map((l) => ({ id: text(l.id), kind: text(l.kind), description: text(l.description), amount: text(l.amount) })),
    payments: payments.map((p) => ({ id: text(p.id), method: text(p.method), amount: text(p.amount), on: text(p.on), reference: opt(p.reference) })),
    howToPay: opt(settings.howToPay),
  };
}

/** A statement in the shape of any BookOne invoice, for the same printed copy. */
export function feeInvoice(s: FeeStatementDetail) {
  const [y, m] = s.month.split('-').map(Number) as [number, number];
  return {
    id: s.id,
    tenantName: s.partnerName,
    billingTenantId: s.billingTenantId,
    billingTenantName: '',
    documentId: s.documentId,
    documentNumber: s.documentNumber,
    kind: 'marketplace',
    billingPeriod: 'month',
    periodStart: s.month,
    periodEnd: m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`,
    issueDate: s.issueDate,
    dueDate: s.dueDate,
    subtotal: s.subtotal,
    taxTotal: s.taxTotal,
    total: s.total,
    paidAmount: s.paid,
    balance: s.balance,
    status: s.status,
    voidReason: null,
    daysOverdue: s.daysOverdue,
    lastStep: null,
    lines: s.lines.map((l) => ({ description: l.description, quantity: 1, unitPrice: l.amount, amount: l.amount, productCode: l.kind, discount: null })),
    payments: s.payments.map((p) => ({ id: p.id, invoiceId: s.id, documentNumber: s.documentNumber, tenantId: '', tenantName: s.partnerName, kind: 'payment', method: p.method, amount: p.amount, receivedOn: p.on, clearedOn: p.on, reference: p.reference, createdAt: p.on })),
  };
}

/** Fees that no statement has yet, for the Hub: what the next one comes to. */
export async function feesSoFar(partnerId: string): Promise<string> {
  const [r] = await sqlp()`SELECT coalesce(sum(amount), 0)::text AS n FROM public.service_fees_due(${partnerId}::uuid, date_trunc('month', public.colombo_today()::timestamp)::date)`;
  return text(r!.n);
}

/** Issues a provider's statement for a month that ended. The month once: a second call returns the first one. */
export async function issueFeeStatement(partnerId: string, month: string, by: string | null): Promise<string> {
  const sql = sqlp();
  const [existing] = await sql`SELECT id FROM platform_fee_statements WHERE partner_id = ${partnerId} AND month = ${month}::date`;
  if (existing) return text(existing.id);
  const settings = await invoiceSettings();
  if (!settings.billingTenantId) throw new Error('Choose the billing company first (Control Room → Billing → Settings).');
  const billing = settings.billingTenantId;
  const [due, [p], [vat], market] = await Promise.all([
    sql`
      SELECT f.kind, f.charge_id, f.refund_id, f.listing_id, f.month::text AS month, f.amount::text AS amount, o.number, c.seq, v.title, lv.title AS listing_title
        FROM public.service_fees_due(${partnerId}::uuid, ${month}::date) f LEFT JOIN service_refunds r ON r.id = f.refund_id LEFT JOIN service_charges c ON c.id = coalesce(f.charge_id, r.charge_id)
        LEFT JOIN service_orders o ON o.id = c.order_id LEFT JOIN service_listing_versions v ON v.id = o.version_id
        LEFT JOIN service_listings l ON l.id = f.listing_id LEFT JOIN service_listing_versions lv ON lv.id = l.current_version_id ORDER BY (f.kind = 'credit'), o.number, c.seq, f.listing_id`,
    sql`SELECT legal_name, public.colombo_today()::text AS today FROM partner_orgs WHERE id = ${partnerId}`,
    sql`SELECT vat_registered FROM sales_settings WHERE tenant_id = ${billing} LIMIT 1`,
    marketSettings(),
  ]);
  const lines = due.map((d) => ({
    kind: text(d.kind),
    chargeId: opt(d.charge_id),
    refundId: opt(d.refund_id),
    listingId: opt(d.listing_id),
    month: text(d.month),
    cents: toCents(text(d.amount)),
    description: (d.kind === 'listing' ? `Listing for the month: ${text(d.listing_title)}` : `${d.kind === 'fee' ? 'Fee' : 'Fee given back, refund'}: order S-${text(d.number)}/${text(d.seq)}, ${text(d.title)}`).slice(0, 300),
  }));
  const net = lines.reduce((n, l) => n + l.cents, 0n);
  if (net <= 0n) throw new Error('There is nothing to charge for that month.');
  // An invoice has no negative lines: what is given back is a discount on the lines above it, named in their words.
  let back = -lines.filter((l) => l.cents < 0n).reduce((n, l) => n + l.cents, 0n);
  const invoiceLines = lines
    .filter((l) => l.cents > 0n)
    .map((l) => {
      const off = back < l.cents ? back : l.cents;
      back -= off;
      return { description: l.description, quantity: 1, unitPrice: centsToNumber(l.cents), discountAmount: centsToNumber(off), accountCode: settings.incomeAccountCode };
    });
  const given = lines.filter((l) => l.cents < 0n).map((l) => l.description);
  const [on] = await sql`SELECT (${text(p!.today)}::date + ${market.feeDueDays}::int)::text AS due`;
  const doc = await postTagged(billing, by, `BookOne marketplace ${partnerId.slice(0, 8)} ${month}`, net, {
    documentType: 'sales_invoice',
    partyName: text(p!.legal_name),
    issueDate: text(p!.today),
    dueDate: text(on!.due),
    notes: `BookOne marketplace fees, ${month.slice(0, 7)}${given.length ? `. Discounts: ${given.join('; ')}` : ''}`.slice(0, 900),
    invoiceKind: text(vat?.vat_registered) === '1' ? 'tax_invoice' : 'commercial',
    lines: invoiceLines,
  });
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO platform_fee_statements (id, partner_id, billing_tenant_id, month, document_id, document_number, issue_date, due_date, subtotal, tax_total, total, created_by)
      VALUES (${id}, ${partnerId}, ${billing}, ${month}::date, ${doc.id}, ${doc.number}, ${doc.issueDate}::date, ${doc.dueDate}::date, ${doc.subtotal}::numeric, ${doc.tax}::numeric, ${doc.total}::numeric, ${by ?? 'job'})`;
    for (const l of lines) {
      await tx`
        INSERT INTO platform_fee_lines (statement_id, kind, charge_id, refund_id, listing_id, month, amount, description)
        VALUES (${id}, ${l.kind}, ${l.chargeId}, ${l.refundId}, ${l.listingId}, ${l.month}::date, ${centsToString(l.cents)}::numeric, ${l.description})`;
    }
  });
  await tellProvider(partnerId, 'money', `BookOne marketplace fees ${doc.number}`, `LKR ${doc.total} for ${month.slice(0, 7)}, due ${doc.dueDate}.`, `fee_statement:${id}`, `/hub/payouts/fees/${id}`);
  return id;
}

export async function recordFeePayment(i: { statementId: string; amount: string; method: string; receivedOn: string; reference: string; operationKey: string; actorUserId: string }): Promise<string> {
  const { method, cents } = paymentInput(i);
  const [s] = await feeStatements({ id: i.statementId });
  if (!s) throw new Error('That statement was not found.');
  if (s.status !== 'open') throw new Error('This statement is paid.');
  if (cents > toCents(s.balance)) throw new Error(`That is more than is due (${s.balance}).`);
  const tx = await receiveInBillingCompany(s, { method, cents, receivedOn: i.receivedOn, operationKey: i.operationKey, actorUserId: i.actorUserId });
  await sqlp()`
    INSERT INTO platform_fee_payments (statement_id, method, amount, received_on, reference, transaction_id, created_by)
    SELECT ${s.id}, ${method}, ${centsToString(cents)}::numeric, ${i.receivedOn}::date, ${i.reference.trim().slice(0, 120) || null}, ${tx}::uuid, ${i.actorUserId}
     WHERE NOT EXISTS (SELECT 1 FROM platform_fee_payments WHERE transaction_id = ${tx}::uuid)`;
  return s.documentNumber;
}

async function tellOverdue(): Promise<void> {
  const rows = await sqlp()`
    UPDATE platform_fee_events e SET told_at = now() FROM platform_fee_statements s WHERE e.told_at IS NULL AND s.id = e.statement_id
    RETURNING e.id, e.step, e.days_overdue, s.id AS statement, s.partner_id, s.document_number, (s.total - s.paid)::text AS balance`;
  for (const e of rows) {
    const step = text(e.step);
    const after = step === 'paused' ? ' Your listings are paused until it is paid.' : step === 'suspended' ? ' Your provider role is suspended. Contact BookOne.' : '';
    await tellProvider(
      text(e.partner_id),
      'money',
      step.startsWith('reminder') ? `Reminder: marketplace fees ${text(e.document_number)}` : `Marketplace fees ${text(e.document_number)} are long overdue`,
      `LKR ${text(e.balance)} is ${Number(e.days_overdue)} days late.${after}`,
      `fee_overdue:${text(e.id)}`,
      `/hub/payouts/fees/${text(e.statement)}`,
    );
  }
}

/** The marketplace part of the billing job. Never throws for one bad order or provider. */
export async function runMarketplaceOnce(): Promise<{ statements: number; failures: string[] }> {
  const failures: string[] = [];
  let statements = 0;
  const attempt = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return 1;
    } catch (error) {
      failures.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  };
  try {
    await sqlp()`SELECT public.service_sweep()`;
    await tellOrderEvents();
    await tellOverdue();
    for (const id of await ordersToBook()) await attempt(`order ${id}`, () => bookOrder(id));
    if (!(await invoiceSettings()).billingTenantId) return { statements, failures };
    for (const d of await sqlp()`SELECT partner_id, month::text AS month FROM public.service_statements_due()`) {
      statements += await attempt(`fees ${text(d.partner_id)}`, () => issueFeeStatement(text(d.partner_id), text(d.month), null));
    }
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return { statements, failures };
}

