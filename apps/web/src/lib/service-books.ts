import 'server-only';
import { centsToNumber, toCents } from '@bookone/accounting';
import { platformSql, withTenantContext } from '@bookone/db';
import { isId, text } from '@/lib/marketplace';
import { billingActor } from '@/lib/platform-invoices';
import { simplePdf } from '@/lib/simple-pdf';

/**
 * Marketplace orders in the books of the two companies (docs/PARTNER_PROGRAMME_DESIGN.md 12.6; guard G28, CoreGuard CG-R07). In the
 * provider's own company: an ordinary sales invoice for each paid charge, its receipts, and a credit note for a refund. In the
 * customer's: a supplier bill that waits in its purchase inbox. Every step can be run again: it finds what was done.
 */
const sqlp = () => platformSql();
type DocumentInput = Parameters<(typeof import('@/app/actions/commercial-docs'))['createCommercialDocumentWithUser']>[1];
export type Posted = { id: string; number: string; issueDate: string; dueDate: string; subtotal: string; tax: string; total: string };

/**
 * Posts a document in a company, or finds the one an earlier attempt posted but could not link (its tag ends the document's
 * notes). The amount before VAT must be the one worked out.
 */
export async function postTagged(tenantId: string, actorUserId: string | null, tag: string, expected: bigint, input: Omit<DocumentInput, 'idempotencyKey' | 'intent'>): Promise<Posted> {
  const sql = sqlp();
  const [found] = await sql`
    SELECT d.id FROM business_documents d
     WHERE d.tenant_id = ${tenantId} AND d.document_type = ${input.documentType} AND d.posted_at IS NOT NULL AND d.voided_at IS NULL AND d.notes LIKE ${`%· ${tag}`}
       AND NOT EXISTS (SELECT 1 FROM service_charges c WHERE c.invoice_document_id = d.id) AND NOT EXISTS (SELECT 1 FROM service_refunds r WHERE r.credit_document_id = d.id)
       AND NOT EXISTS (SELECT 1 FROM platform_fee_statements f WHERE f.document_id = d.id)
     ORDER BY d.created_at LIMIT 1`;
  let id = found ? text(found.id) : '';
  if (!id) {
    const actor = await billingActor(tenantId, actorUserId);
    const [voided] = await sql`SELECT count(*)::int AS n FROM business_documents WHERE tenant_id = ${tenantId} AND voided_at IS NOT NULL AND notes LIKE ${`%· ${tag}`}`;
    const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
    const posted = await withTenantContext(tenantId, () =>
      createCommercialDocumentWithUser(
        { id: actor.id, email: 'services@bookone.local', name: 'BookOne services', tenantId, homeTenantId: tenantId, role: 'owner', platformRole: actor.platformRole, jobSlug: 'owner', jobId: null },
        { ...input, intent: 'post', notes: `${input.notes ?? ''} · ${tag}`, idempotencyKey: `bo-${tag.replace(/[^\w-]+/g, '-')}-${Number(voided!.n)}` },
        { alreadyAuthorized: true },
      ),
    );
    if (!posted.ok || !posted.id) throw new Error(posted.error ?? 'The document could not be posted.');
    id = posted.id;
  }
  const [d] = await sql`
    SELECT document_number, issue_date::text AS issued, due_date::text AS due, subtotal::text AS subtotal, tax_total::text AS tax, total::text AS total FROM business_documents WHERE id = ${id}`;
  if (toCents(text(d!.subtotal)) !== expected) throw new Error(`${text(d!.document_number)} has another amount than the order. Void it, then try again.`);
  return { id, number: text(d!.document_number), issueDate: text(d!.issued), dueDate: text(d!.due ?? d!.issued), subtotal: text(d!.subtotal), tax: text(d!.tax), total: text(d!.total) };
}

type Work = { invoices: number; receipts: number; credits: number };

/** Posts what is missing in the provider's own company for one order: invoices of paid charges, their receipts, credit notes of refunds. */
export async function bookOrder(orderId: string): Promise<Work> {
  if (!isId(orderId)) throw new Error('That order was not found.');
  const sql = sqlp();
  const [o] = await sql`
    SELECT o.number, o.provider_tenant_id, v.title, t.name AS company, coalesce(s.income_account, '4000') AS income
      FROM service_orders o JOIN service_listing_versions v ON v.id = o.version_id JOIN tenants t ON t.id = o.tenant_id LEFT JOIN service_provider_settings s ON s.partner_id = o.partner_id WHERE o.id = ${orderId}`;
  if (!o) throw new Error('That order was not found.');
  const tenantId = text(o.provider_tenant_id);
  const number = `S-${text(o.number)}`;
  const done: Work = { invoices: 0, receipts: 0, credits: 0 };
  const charges = await sql`
    SELECT c.id, c.seq, c.kind, c.subtotal::text AS subtotal, c.vat::text AS vat, c.paid_on::text AS paid_on, c.covers_from::text AS cf, c.covers_to::text AS ct, q.lines,
           CASE WHEN d.voided_at IS NULL THEN d.id END AS invoice
      FROM service_charges c LEFT JOIN service_quotes q ON q.id = c.quote_id LEFT JOIN business_documents d ON d.id = c.invoice_document_id
     WHERE c.order_id = ${orderId} AND c.status IN ('paid', 'refunded') ORDER BY c.seq`;
  const { receiveServicePayment } = await import('@/app/actions/documents');
  for (const c of charges) {
    let invoice = c.invoice ? text(c.invoice) : '';
    if (!invoice) {
      const what = c.kind === 'month' ? `${text(o.title)}, ${text(c.cf)} to ${text(c.ct)}` : ((c.lines ?? []) as { description: string }[]).map((l) => l.description).join('; ') || text(o.title);
      const posted = await postTagged(tenantId, null, `BookOne ${number}/${text(c.seq)}`, toCents(text(c.subtotal)), {
        documentType: 'sales_invoice',
        partyName: text(o.company),
        issueDate: text(c.paid_on),
        dueDate: text(c.paid_on),
        notes: `BookOne marketplace order ${number}`,
        invoiceKind: Number(c.vat) > 0 ? 'tax_invoice' : 'commercial',
        // One line, so its VAT is worked out once, as on the order.
        lines: [{ description: what.slice(0, 480), quantity: 1, unitPrice: centsToNumber(toCents(text(c.subtotal))), discountAmount: 0, accountCode: text(o.income) }],
      });
      await sql`UPDATE service_charges SET invoice_document_id = ${posted.id} WHERE id = ${text(c.id)}`;
      invoice = posted.id;
      done.invoices += 1;
    }
    for (const p of await sql`SELECT id FROM service_payments WHERE charge_id = ${text(c.id)} AND receipt_transaction_id IS NULL ORDER BY paid_on, created_at`) {
      if (await receiveServicePayment(text(p.id))) done.receipts += 1;
    }
    const refunds = await sql`
      SELECT r.id, r.subtotal::text AS subtotal, r.refunded_on::text AS on, r.reference, row_number() OVER (ORDER BY r.created_at) AS n, (d.id IS NOT NULL AND d.voided_at IS NULL) AS credited
        FROM service_refunds r LEFT JOIN business_documents d ON d.id = r.credit_document_id WHERE r.charge_id = ${text(c.id)} AND r.kind = 'refund' ORDER BY r.created_at`;
    for (const r of refunds.filter((x) => !x.credited)) {
      const posted = await postTagged(tenantId, null, `BookOne ${number}/${text(c.seq)} refund ${text(r.n)}`, toCents(text(r.subtotal)), {
        documentType: 'sales_return',
        partyName: text(o.company),
        issueDate: text(r.on),
        sourceDocumentId: invoice,
        notes: `BookOne marketplace order ${number}: refund ${text(r.reference)}`,
        lines: [{ description: `Refund: ${text(o.title)}`.slice(0, 480), quantity: 1, unitPrice: centsToNumber(toCents(text(r.subtotal))), discountAmount: 0, accountCode: text(o.income) }],
      });
      await sql`UPDATE service_refunds SET credit_document_id = ${posted.id} WHERE id = ${text(r.id)}`;
      done.credits += 1;
    }
  }
  return done;
}

/** After a payment or refund, when the provider asked for it (set-up: invoices by themselves). A failure is told, never thrown. */
export async function bookOrderIfAuto(orderId: string): Promise<string | null> {
  const [s] = await sqlp()`SELECT s.auto_invoice FROM service_orders o JOIN service_provider_settings s ON s.partner_id = o.partner_id WHERE o.id = ${orderId}`;
  if (!s?.auto_invoice) return null;
  try {
    await bookOrder(orderId);
    return null;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    console.error('[marketplace] not booked:', orderId, why);
    return why;
  }
}

/** What an order's paid charges still miss in the provider's books: the daily job does it for providers who asked. */
export async function ordersToBook(): Promise<string[]> {
  const rows = await sqlp()`
    SELECT DISTINCT o.id FROM service_orders o JOIN service_provider_settings s ON s.partner_id = o.partner_id AND s.auto_invoice JOIN service_charges c ON c.order_id = o.id AND c.status IN ('paid', 'refunded')
      LEFT JOIN business_documents d ON d.id = c.invoice_document_id
     WHERE d.id IS NULL OR d.voided_at IS NOT NULL OR (d.balance_due > 0 AND EXISTS (SELECT 1 FROM service_payments p WHERE p.charge_id = c.id AND p.receipt_transaction_id IS NULL))
        OR EXISTS (SELECT 1 FROM service_refunds r WHERE r.charge_id = c.id AND r.kind = 'refund' AND r.credit_document_id IS NULL)`;
  return rows.map((r) => text(r.id));
}

/**
 * The customer's side: a supplier bill for a charge, in its own purchase inbox, with the amounts filled in. A person of the company
 * checks and approves it there as any other bill; nothing is posted here. Returns the inbox document.
 */
export async function addBill(tenantId: string, orderId: string, chargeId: string): Promise<string> {
  const sql = sqlp();
  const [c] = await sql`
    SELECT c.*, c.paid_on::text AS paid, o.number, v.title, coalesce(p.legal_name, p.trading_name) AS provider, own.name AS own_name, d.document_number, d.issue_date::text AS issued, d.voided_at
      FROM service_charges c JOIN service_orders o ON o.id = c.order_id JOIN service_listing_versions v ON v.id = o.version_id JOIN partner_orgs p ON p.id = o.partner_id
      JOIN tenants own ON own.id = o.provider_tenant_id LEFT JOIN business_documents d ON d.id = c.invoice_document_id
     WHERE c.id = ${isId(chargeId) ? chargeId : null} AND o.id = ${orderId} AND o.tenant_id = ${tenantId}`;
  if (!c) throw new Error('That order was not found.');
  if (c.bill_draft_id) return text(c.bill_draft_id);
  if (c.status !== 'paid') throw new Error('Add the bill when it is paid.');
  const invoiced = c.document_number && !c.voided_at;
  if (!invoiced && Number(c.vat) > 0) throw new Error('The provider has not issued its VAT invoice yet. Add the bill after that, so you can claim the VAT.');
  const { getAgentBridgeService } = await import('@/lib/agent-bridge-runtime');
  const ref = invoiced ? text(c.document_number) : `S-${text(c.number)}/${text(c.seq)}`;
  const on = invoiced ? text(c.issued) : text(c.paid);
  const { service, actor } = await withTenantContext(tenantId, () => getAgentBridgeService());
  const page = simplePdf([
    { text: `Bill from ${text(c.own_name)}`, bold: true, size: 16 },
    { text: `Number ${ref}, dated ${on}` },
    { text: `BookOne marketplace order S-${text(c.number)}` },
    { text: text(c.title) },
    { text: `Before VAT: LKR ${text(c.subtotal)}` },
    { text: `VAT: LKR ${text(c.vat)}` },
    { text: `Total: LKR ${text(c.total)}`, bold: true },
    { text: `Paid on ${text(c.paid)}` },
    { text: invoiced ? 'The tax invoice itself is on the order page in BookOne: Services, Orders.' : 'The provider is not registered for VAT.' },
  ]);
  const doc = await withTenantContext(tenantId, () => service.submitDocument(actor, { filename: `S-${text(c.number)}-${text(c.seq)}.pdf`, mime: 'application/pdf', bytes: new Uint8Array(page), idempotencyKey: `svc-${chargeId}`, allowDuplicate: true }));
  if (!doc.ok || !doc.document) throw new Error('error' in doc ? doc.error : 'The bill could not be added.');
  const id = doc.document.id;
  const minor = (v: unknown) => Number(toCents(text(v)));
  const facts = await withTenantContext(tenantId, () =>
    service.submitExtractedFacts(actor, {
      documentId: id,
      contentHash: doc.document!.contentHash,
      expectedRevision: doc.document!.proposalRevision,
      idempotencyKey: `svc-${chargeId}`,
      supplierName: text(c.own_name),
      supplierInvoiceNumber: ref,
      issueDate: on,
      currency: 'LKR',
      paidStatus: 'unpaid',
      documentKind: 'service_expense',
      netMinor: minor(c.subtotal),
      taxMinor: minor(c.vat),
      grossMinor: minor(c.total),
      lineDescription: text(c.title),
      origin: 'manual',
    }),
  );
  if ('ok' in facts && facts.ok === false) throw new Error(facts.error);
  await sql`UPDATE service_charges SET bill_draft_id = ${id} WHERE id = ${chargeId} AND bill_draft_id IS NULL`;
  return id;
}
