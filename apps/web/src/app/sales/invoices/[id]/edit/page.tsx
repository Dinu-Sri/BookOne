import { redirect } from 'next/navigation';
import Link from 'next/link';
import {
  getCommercialDocument,
  listCommercialDocuments,
  updateCommercialDocumentHeaderFromForm,
} from '@/app/actions/commercial-docs';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { loadSalesFormData } from '@/lib/module-page-helpers';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { PermissionDeniedCard } from '@/components/layout/permission-denied-card';
import { formatLKR, StatusBadge } from '@/components/module/list-page';
import { InvoiceDocumentForm } from '@/components/sales/invoice-document-form';
import { Button } from '@/components/ui/bookone-ui';
import { PrintPreviewButton } from '@/components/print/print-preview-button';
import { jobCanWrite } from '@/lib/access';

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let doc;
  let settings;
  try {
    [tenant, doc, settings] = await Promise.all([
      getTenantInfo(),
      getCommercialDocument(id),
      getSalesSettings(),
    ]);
  } catch {
    redirect('/login');
  }
  if (!doc || !['sales_invoice', 'customer_invoice'].includes(doc.documentType)) {
    redirect('/sales/invoices');
  }
  if (!jobCanWrite(tenant, 'Sales Invoices')) {
    return (
      <BookOneShell active="Sales Invoices" tenant={tenant}>
        <PermissionDeniedCard
          title="Cannot edit invoices"
          body="Your job can view sales invoices but cannot change them."
          backHref="/sales/invoices"
          backLabel="Back to invoices"
        />
      </BookOneShell>
    );
  }
  if (doc.status === 'void' || doc.status === 'paid') redirect(`/sales/invoices/${doc.id}`);
  if (doc.status !== 'draft' && settings.editLockDays > 0) {
    const issued = new Date(`${doc.issueDate}T00:00:00`);
    const age = Math.floor((Date.now() - issued.getTime()) / 86400000);
    if (age > settings.editLockDays) redirect(`/sales/invoices/${doc.id}`);
  }

  if (doc.status === 'draft') {
    let form;
    let openOrders;
    try {
      [form, openOrders] = await Promise.all([
        loadSalesFormData('customer'),
        listCommercialDocuments(['sales_order']),
      ]);
    } catch {
      redirect('/login');
    }
    const orders = openOrders
      .filter((o) => o.status !== 'fully_invoiced' && o.status !== 'converted')
      .map((o) => ({
        id: o.id,
        documentNumber: o.documentNumber,
        partyName: o.partyName,
        total: o.total,
        status: o.status,
      }));
    return (
      <BookOneShell active="Sales Invoices" tenant={tenant}>
        <div className="workspace party-workspace">
          <InvoiceDocumentForm
            products={form.products}
            fx={form.fx}
            partyOptions={form.partyOptions}
            settings={settings}
            openOrders={orders}
            brands={form.brands}
            locations={form.locations}
            discounts={form.discounts}
            draft={{
              id: doc.id,
              documentNumber: doc.documentNumber,
              partyName: doc.partyName,
              issueDate: doc.issueDate,
              dueDate: doc.dueDate,
              deliveryDate: doc.deliveryDate,
              saleChannel: doc.saleChannel,
              invoiceKind: doc.invoiceKind,
              paymentMode: doc.paymentMode,
              originalNumber: doc.originalNumber,
              notes: doc.notes,
              brandId: doc.brandId,
              locationId: doc.locationId,
              headerDiscount: doc.fx ? doc.fx.discount : doc.discountTotal,
              fx: doc.fx ? { currency: doc.currency, rate: doc.fx.rate } : null,
              lines: doc.fx ? doc.lines.map((l) => ({ ...l, unitPrice: l.fxUnitPrice ?? l.unitPrice, discountAmount: l.fxDiscount ?? l.discountAmount })) : doc.lines,
            }}
          />
        </div>
      </BookOneShell>
    );
  }

  return (
    <BookOneShell active="Sales Invoices" tenant={tenant}>
      <div className="workspace party-workspace">
        <form action={updateCommercialDocumentHeaderFromForm} className="doc-form-shell">
          <input type="hidden" name="id" value={doc.id} />
          <input type="hidden" name="documentType" value="sales_invoice" />
          <div className="party-form-top">
            <Link href="/sales/invoices" className="party-back-btn">
              <span className="party-back-arrow">←</span>
              <span>
                <strong>Back to list</strong>
                <small>Invoices</small>
              </span>
            </Link>
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
              <PrintPreviewButton documentId={doc.id} />
              <strong style={{ fontSize: 14 }}>{doc.documentNumber}</strong>
              <StatusBadge status={doc.status} />
            </div>
          </div>
          <div className="doc-form-scroll">
            <div className="doc-form-header">
              <div className="field field-span-2">
                <label>Customer</label>
                <input className="input" value={doc.partyName} disabled />
              </div>
              <div className="field">
                <label>Invoice date</label>
                <input className="input" name="issueDate" type="date" defaultValue={doc.issueDate} required />
              </div>
              <div className="field">
                <label>Due date</label>
                <input className="input" name="dueDate" type="date" defaultValue={doc.dueDate ?? ''} />
              </div>
              <div className="field field-span-2">
                <label>Notes</label>
                <input className="input" name="notes" defaultValue={doc.notes ?? ''} />
              </div>
            </div>
            <div className="doc-lines-card">
              <div className="doc-lines-head">
                <span>Lines</span>
                <span style={{ fontWeight: 700 }}>{formatLKR(doc.total)}</span>
              </div>
              <div className="doc-lines-scroll">
                <table className="doc-lines-table">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th className="col-qty">Qty</th>
                      <th className="col-price">Price</th>
                      <th className="col-amt">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {doc.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.description}</td>
                        <td className="num">{l.quantity}</td>
                        <td className="num">{l.unitPrice.toFixed(2)}</td>
                        <td className="num">{l.lineTotal.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <p className="muted-line">Line items are not rewritten here. Create a credit note or new invoice if products must change.</p>
          </div>
          <div className="doc-form-footer">
            <Link href="/sales/invoices">
              <Button variant="secondary" type="button">
                Cancel
              </Button>
            </Link>
            <Button variant="primary" type="submit">
              Save changes
            </Button>
          </div>
        </form>
      </div>
    </BookOneShell>
  );
}
