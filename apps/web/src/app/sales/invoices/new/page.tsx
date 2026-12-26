import { redirect } from 'next/navigation';
import { getCommercialDocument, listCommercialDocuments } from '@/app/actions/commercial-docs';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { getTenantInfo } from '@/app/actions/workspace';
import { loadSalesFormData } from '@/lib/module-page-helpers';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { InvoiceDocumentForm } from '@/components/sales/invoice-document-form';
import { PermissionDeniedCard } from '@/components/layout/permission-denied-card';
import { jobCanWrite } from '@/lib/access';

const isDay = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

export default async function NewSalesInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ after?: string; date?: string; brand?: string; location?: string; kind?: string; mode?: string }>;
}) {
  const q = await searchParams;
  let tenant;
  let form;
  let settings;
  let openOrders;
  try {
    [tenant, form, settings, openOrders] = await Promise.all([
      getTenantInfo(),
      loadSalesFormData('customer'),
      getSalesSettings(),
      listCommercialDocuments(['sales_order']),
    ]);
  } catch {
    redirect('/login');
  }

  if (!jobCanWrite(tenant, 'Sales Invoices')) {
    return (
      <BookOneShell active="Sales Invoices" tenant={tenant}>
        <PermissionDeniedCard
          title="Cannot create invoices"
          body="Your job can view sales invoices but cannot save or post them."
          backHref="/sales/invoices"
          backLabel="Back to invoices"
        />
      </BookOneShell>
    );
  }

  // After “Post and add next”: the posted invoice names itself, and the next form starts with its date and place.
  const posted = q.after ? await getCommercialDocument(q.after).catch(() => null) : null;
  const next = posted
    ? {
        date: isDay(q.date),
        brandId: q.brand ?? '',
        locationId: q.location ?? '',
        invoiceKind: q.kind === 'tax_invoice' && settings.vatRegistered ? 'tax_invoice' : q.kind ? 'commercial' : '',
        paymentMode: q.mode ?? '',
        posted: posted.originalNumber ? `${posted.documentNumber} (paper ${posted.originalNumber})` : posted.documentNumber,
      }
    : undefined;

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
          key={q.after ?? 'first'}
          next={next}
          products={form.products}
          fx={form.fx}
          partyOptions={form.partyOptions}
          settings={settings}
          openOrders={orders}
          brands={form.brands}
          locations={form.locations}
          discounts={form.discounts}
        />
      </div>
    </BookOneShell>
  );
}
