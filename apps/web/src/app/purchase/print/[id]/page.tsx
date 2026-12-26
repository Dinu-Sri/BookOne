import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getPurchasePrintData } from '@/app/actions/commercial-docs';
import { creditPrintTitle, displayedLineNetSubtotal } from '@bookone/accounting';
import { formatLKR } from '@/components/module/list-page';
import { foreignLine, foreignSubtotal, foreignMoney as money } from '@/lib/document-currency';
import { requireTenantContext } from '@bookone/auth';
import { withTenantContext } from '@bookone/db';
import { DesignPrintSheet } from '@/components/print/design-print-sheet';
import { assetUrls, companyTin, designForDocument } from '@/lib/print-designs';
import { companyFromProfile, printDataFromPurchase } from '@/lib/print-data';

const TITLE: Record<string, string> = {
  purchase_order: 'PURCHASE ORDER',
  purchase: 'PURCHASE BILL',
  import_purchase: 'IMPORT PURCHASE',
  cash_purchase: 'CASH PURCHASE',
  goods_receipt: 'GOODS RECEIVED NOTE',
  vendor_bill: 'VENDOR BILL',
};

export default async function PurchasePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let data;
  try {
    data = await getPurchasePrintData(id);
  } catch {
    redirect('/login');
  }
  if (!data) redirect('/purchase/purchases');

  const { doc, company } = data;
  const { fx } = doc;
  const title = creditPrintTitle(doc.documentType) ?? TITLE[doc.documentType] ?? 'PURCHASE DOCUMENT';
  const companyName = company?.legalName ?? company?.tradingName ?? 'Company';
  const companyAddress = [company?.addressLine1, company?.addressLine2, company?.city, company?.postalCode]
    .filter(Boolean)
    .join(', ');
  const back =
    doc.documentType === 'purchase_order'
      ? `/purchase/orders/${doc.id}`
      : doc.documentType === 'cash_purchase'
        ? `/purchase/expenses/${doc.id}`
        : doc.documentType === 'import_purchase'
          ? `/purchase/import/${doc.id}`
          : doc.documentType === 'goods_receipt'
            ? `/purchase/receipts/${doc.id}`
            : doc.documentType === 'purchase_return'
              ? `/purchase/returns/${doc.id}`
              : `/purchase/purchases/${doc.id}`;

  // Purchase orders and cash purchases print with an approved design when one is in use.
  const pkind =
    doc.documentType === 'purchase_order' ? 'purchase_order' : doc.documentType === 'cash_purchase' ? 'payment_voucher' : null;
  if (pkind) {
    const user = await requireTenantContext();
    const view = await withTenantContext(user.tenantId, async () => {
      const chosen = await designForDocument(user.tenantId, { id: doc.id }, pkind);
      if (!chosen) return null;
      const [assets, tin] = await Promise.all([assetUrls(user.tenantId), companyTin(user.tenantId)]);
      return {
        design: chosen.design,
        data: printDataFromPurchase(
          pkind,
          doc,
          companyFromProfile(company, tin),
          assets,
          displayedLineNetSubtotal(doc.subtotal, doc.discountTotal),
        ),
      };
    });
    if (view) return <DesignPrintSheet design={view.design} data={view.data} backHref={back} backLabel="Back" />;
  }

  return (
    <div className="tax-invoice-print-root">
      <div className="tax-invoice-toolbar no-print">
        <Link href={back}>← Back</Link>
        <button type="button" id="purchase-print-btn">
          Print
        </button>
        <script
          dangerouslySetInnerHTML={{
            __html: `document.getElementById('purchase-print-btn')?.addEventListener('click',function(){window.print();});`,
          }}
        />
      </div>

      <article className="tax-invoice-sheet">
        <h1>{title}</h1>

        <div className="tax-invoice-meta" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div>
            <strong>{companyName}</strong>
            <div style={{ fontSize: 13 }}>{companyAddress || '—'}</div>
            {company?.phone ? <div style={{ fontSize: 13 }}>Tel: {company.phone}</div> : null}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div>
              <strong>No.:</strong> {doc.documentNumber}
            </div>
            <div>
              <strong>Date:</strong> {doc.issueDate}
            </div>
            {doc.dueDate ? (
              <div>
                <strong>Due:</strong> {doc.dueDate}
              </div>
            ) : null}
            {doc.deliveryDate ? (
              <div>
                <strong>Delivery:</strong> {doc.deliveryDate}
              </div>
            ) : null}
            {doc.supplierInvoiceNumber ? (
              <div>
                <strong>Supplier inv:</strong> {doc.supplierInvoiceNumber}
              </div>
            ) : null}
            {doc.paymentMode ? (
              <div>
                <strong>Terms:</strong> {doc.paymentMode}
              </div>
            ) : null}
          </div>
        </div>

        <div style={{ marginTop: 20 }}>
          <strong>Vendor</strong>
          <div>{doc.partyName}</div>
        </div>

        <table className="table" style={{ marginTop: 20, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Description</th>
              <th style={{ textAlign: 'right' }}>Qty</th>
              <th style={{ textAlign: 'right' }}>Unit price</th>
              <th style={{ textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l) => {
              const own = fx ? foreignLine(fx.rate, l) : null;
              return (
                <tr key={l.id}>
                  <td>{l.description}</td>
                  <td style={{ textAlign: 'right' }}>{l.quantity}</td>
                  <td style={{ textAlign: 'right' }}>{own ? money(doc.currency, own.unitPrice) : formatLKR(l.unitPrice)}</td>
                  <td style={{ textAlign: 'right' }}>{own ? money(doc.currency, own.amount) : formatLKR(l.lineTotal)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <div>Subtotal: {fx ? money(doc.currency, foreignSubtotal(fx)) : formatLKR(displayedLineNetSubtotal(doc.subtotal, doc.discountTotal))}</div>
          {doc.discountTotal > 0 ? <div>Discount: {fx ? money(doc.currency, fx.discount) : formatLKR(doc.discountTotal)}</div> : null}
          {fx && fx.charges > 0 ? <div>Freight and other charges: {money(doc.currency, fx.charges)}</div> : null}
          {doc.taxTotal > 0.004 ? <div>VAT: {fx ? money(doc.currency, fx.tax) : formatLKR(doc.taxTotal)}</div> : null}
          <div style={{ fontWeight: 800, fontSize: 16, marginTop: 6 }}>Total: {fx ? money(doc.currency, fx.total) : formatLKR(doc.total)}</div>
          {fx ? (
            <div style={{ marginTop: 4 }}>
              In LKR at {fx.rate}: {formatLKR(doc.total)}
            </div>
          ) : null}
          {doc.balanceDue > 0.005 ? (
            <div style={{ marginTop: 4 }}>Balance due: {formatLKR(doc.balanceDue)}</div>
          ) : null}
        </div>

        {doc.notes ? (
          <p style={{ marginTop: 24, fontSize: 13 }}>
            <strong>Notes:</strong> {doc.notes}
          </p>
        ) : null}
      </article>
    </div>
  );
}
