'use client';

import { IdempotencyField } from '@/components/ui/form-busy';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import {
  approvePurchaseDocumentAction,
  archiveCommercialDocument,
  convertDocumentAction,
  deleteCommercialDocument,
  rejectPurchaseDocumentAction,
  type CommercialDocDetail,
} from '@/app/actions/commercial-docs';
import {
  conversionTargetNeedsSupplierInvoice,
  displayedLineNetSubtotal,
  persistedDocumentBreakdown,
  purchaseReturnFromBillPath,
  salesDocumentPresentation,
} from '@bookone/accounting';
import { formatLKR } from '@/components/module/list-page';
import { StatusBadge } from '@/components/ui/status-help';
import { foreignLine, foreignMoney, foreignSubtotal } from '@/lib/document-currency';
import { statusFamilyFromDocType } from '@/lib/status-guide';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button, Card } from '@/components/ui/bookone-ui';
import { PrintPreviewButton } from '@/components/print/print-preview-button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { sourceDocumentHref, sourceDocumentLabel } from '@/lib/source-document';
import { PurchaseVatFields } from '@/components/purchase/purchase-vat-fields';

const TYPE_LABEL: Record<string, string> = {
  purchase_order: 'Purchase order',
  purchase: 'Purchase',
  import_purchase: 'Import purchase',
  cash_purchase: 'Cash purchase',
  goods_receipt: 'Goods received note',
  purchase_return: 'Purchase return',
  vendor_bill: 'Vendor bill',
  sales_invoice: 'Invoice',
  customer_invoice: 'Invoice',
  quotation: 'Quotation',
  sales_order: 'Sales order',
  sales_return: 'Sales return',
  pos_sale: 'POS sale',
};

/** Income earned over time (Sales → Deferred revenue). */
function EarnedOver({ earn, posted }: { earn: { first: string; months: string }; posted: boolean }) {
  const text = `Earned over ${earn.months} months from ${new Date(`${earn.first}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  return <div className="pay-sub">{posted ? <Link href="/sales/deferred-revenue#schedules">{text}</Link> : text}</div>;
}

export function CommercialDocumentDetail({
  doc,
  listHref,
  listLabel,
  payHref,
  payLabel = 'Pay',
  printHref,
  extraPrints = [],
  editHref,
  convertTo,
  convertLabel,
  returnFromBill,
  convertPanel,
  extraPanel,
  requireSupplierInvoiceNo = false,
  vatRegistered = false,
  vatRatePercent = 18,
  canWrite = false,
}: {
  doc: CommercialDocDetail;
  listHref: string;
  listLabel: string;
  payHref?: string | null;
  payLabel?: string;
  printHref?: string | null;
  /** More print items for this document (e.g. dispatch note, proforma invoice). */
  extraPrints?: Array<{ label: string; href: string }>;
  editHref?: string | null;
  convertTo?: 'sales_order' | 'sales_invoice' | 'purchase' | 'vendor_bill';
  convertLabel?: string;
  /** Show "Create return" for purchase bills */
  returnFromBill?: boolean;
  /** Extra panel (e.g. partial PO convert) */
  convertPanel?: ReactNode;
  extraPanel?: ReactNode;
  requireSupplierInvoiceNo?: boolean;
  vatRegistered?: boolean;
  vatRatePercent?: number;
  canWrite?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<null | 'archive' | 'delete'>(null);
  const [busy, setBusy] = useState(false);

  const title = TYPE_LABEL[doc.documentType] ?? doc.documentType;
  const isSalesDoc = [
    'sales_invoice',
    'customer_invoice',
    'quotation',
    'sales_order',
    'sales_return',
    'pos_sale',
  ].includes(doc.documentType);
  const isPurchaseDoc = [
    'purchase_order',
    'purchase',
    'import_purchase',
    'cash_purchase',
    'goods_receipt',
    'purchase_return',
    'vendor_bill',
  ].includes(doc.documentType);
  const canPay = Boolean(payHref) && doc.balanceDue > 0.005 && Boolean(doc.transactionId);
  const canConvert =
    Boolean(convertTo) &&
    doc.status !== 'converted' &&
    doc.status !== 'void' &&
    doc.status !== 'fully_invoiced' &&
    doc.status !== 'paid';
  const isReturn = doc.documentType === 'sales_return' || doc.documentType === 'purchase_return';
  // A credit note is worked out in LKR from its invoice, so its lines stay in LKR and only its worth is shown in the other currency.
  const fx = isReturn ? null : doc.fx;
  const own = (v: number) => foreignMoney(doc.currency, v);
  const breakdown = isReturn
    ? persistedDocumentBreakdown(doc.lines, doc.subtotal, doc.discountTotal, doc.taxTotal, doc.total)
    : null;
  const convertNeedsSupplierNo = Boolean(convertTo && conversionTargetNeedsSupplierInvoice(convertTo));
  const canReturn =
    returnFromBill &&
    ['purchase', 'import_purchase', 'vendor_bill', 'cash_purchase'].includes(doc.documentType) &&
    doc.status !== 'void' &&
    doc.status !== 'pending_approval' &&
    doc.status !== 'rejected';
  const canApprove =
    doc.status === 'pending_approval' &&
    ['purchase', 'import_purchase', 'vendor_bill'].includes(doc.documentType);
  const sourceHref = sourceDocumentHref(doc.sourceDocumentType, doc.sourceDocumentId);
  const sourceLabel = sourceDocumentLabel(doc.sourceDocumentType);
  const salesPresentation = isSalesDoc
    ? salesDocumentPresentation({
        documentType: doc.documentType,
        invoiceKind: doc.invoiceKind || 'commercial',
        documentNumber: doc.documentNumber,
        taxInvoiceNumber: doc.taxInvoiceNumber,
        posted: Boolean(doc.transactionId),
      })
    : null;

  async function runConfirm() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === 'archive') {
        const res = await archiveCommercialDocument(doc.id);
        if (!res.ok) throw new Error(res.error);
        pushStatusToast({ kind: 'success', message: 'Archived' });
      } else {
        const res = await deleteCommercialDocument(doc.id);
        if (!res.ok) throw new Error(res.error);
        pushStatusToast({ kind: 'success', message: 'Deleted' });
        router.push(listHref);
        return;
      }
      setConfirm(null);
      startTransition(() => router.refresh());
    } catch (e) {
      pushStatusToast({ kind: 'error', message: e instanceof Error ? e.message : 'Action failed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workspace party-workspace">
      <div className="party-form-top">
        <Link href={listHref} className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back to list</strong>
            <small>{listLabel}</small>
          </span>
        </Link>
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {canWrite && canApprove ? (
            <>
              <form action={approvePurchaseDocumentAction}>
                <IdempotencyField />
                <input type="hidden" name="documentId" value={doc.id} />
                <Button variant="primary" type="submit" disabled={pending}>
                  Approve &amp; post
                </Button>
              </form>
              <form action={rejectPurchaseDocumentAction}>
                <input type="hidden" name="documentId" value={doc.id} />
                <Button variant="ghost" type="submit" disabled={pending}>
                  Reject
                </Button>
              </form>
            </>
          ) : null}
          {canWrite && canPay && payHref && doc.status !== 'pending_approval' ? (
            <Link href={payHref}>
              <Button variant="primary" type="button">
                {payLabel}
              </Button>
            </Link>
          ) : null}
          {printHref ? <PrintPreviewButton documentId={doc.id} /> : null}
          {extraPrints.map((p) => (
            <Link key={p.href} href={p.href} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" type="button">
                {p.label}
              </Button>
            </Link>
          ))}
          {canWrite && editHref ? (
            <Link href={editHref}>
              <Button variant="secondary" type="button">
                Edit
              </Button>
            </Link>
          ) : null}
          {canWrite && canReturn ? (
            <Link href={purchaseReturnFromBillPath(doc.id)}>
              <Button variant="secondary" type="button">
                Create return
              </Button>
            </Link>
          ) : null}
          {canWrite && canConvert && convertTo && !convertPanel ? (
            <form action={convertDocumentAction} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <IdempotencyField />
              <input type="hidden" name="sourceId" value={doc.id} />
              <input type="hidden" name="targetType" value={convertTo} />
              {convertNeedsSupplierNo ? (
                <input
                  className="input"
                  name="supplierInvoiceNumber"
                  placeholder={
                    requireSupplierInvoiceNo ? 'Supplier invoice # (required)' : 'Supplier invoice # (optional)'
                  }
                  maxLength={80}
                  required={requireSupplierInvoiceNo}
                  style={{ minWidth: 180 }}
                />
              ) : null}
              {convertTo === 'sales_invoice' && vatRegistered ? (
                <>
                  <select
                    className="input"
                    name="saleChannel"
                    defaultValue={doc.saleChannel || 'local'}
                    aria-label="Sale channel"
                    style={{ minWidth: 140 }}
                  >
                    <option value="local">Local sales</option>
                    <option value="export">Export sales</option>
                  </select>
                  <select
                    className="input"
                    name="invoiceKind"
                    defaultValue={doc.invoiceKind || 'commercial'}
                    aria-label="Invoice kind"
                    style={{ minWidth: 180 }}
                  >
                    <option value="commercial">Commercial invoice</option>
                    <option value="tax_invoice">TAX INVOICE (VAT {vatRatePercent}% posted)</option>
                  </select>
                </>
              ) : null}
              {(convertTo === 'purchase' || convertTo === 'vendor_bill') && vatRegistered ? (
                <PurchaseVatFields
                  vatRegistered={vatRegistered}
                  vatRatePercent={vatRatePercent}
                  defaultInvoiceKind={doc.invoiceKind || 'commercial'}
                  compact
                />
              ) : null}
              <Button variant="secondary" type="submit" disabled={pending}>
                {convertLabel ?? 'Convert'}
              </Button>
            </form>
          ) : null}
          {canWrite && doc.status !== 'converted' && doc.status !== 'void' ? (
            <Button variant="ghost" type="button" onClick={() => setConfirm('archive')} disabled={busy}>
              Archive
            </Button>
          ) : null}
          {canWrite && !doc.transactionId ? (
            <Button variant="ghost" type="button" onClick={() => setConfirm('delete')} disabled={busy}>
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <div className="card-body" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)' }}>{title}</p>
              <h1 style={{ margin: '4px 0 8px', fontSize: 22 }}>{doc.documentNumber}</h1>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <StatusBadge status={doc.status} family={statusFamilyFromDocType(doc.documentType)} />
                <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{doc.partyName}</span>
                {doc.sourceDocumentId ? (
                  sourceHref ? (
                    <Link href={sourceHref} style={{ fontSize: 13, fontWeight: 700 }}>
                      {sourceLabel}
                      {doc.sourceDocumentNumber ? `: ${doc.sourceDocumentNumber}` : ''}
                    </Link>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>
                      {sourceLabel}
                      {doc.sourceDocumentNumber ? `: ${doc.sourceDocumentNumber}` : ''}
                    </span>
                  )
                ) : null}
              </div>
              {doc.status === 'pending_approval' ? (
                <p style={{ margin: '8px 0 0', fontSize: 12, fontWeight: 600, color: 'var(--warning, #b45309)' }}>
                  Awaiting approval — GL and stock will post when approved (Purchase settings).
                </p>
              ) : null}
            </div>
            <div className="doc-totals" style={{ minWidth: 200 }}>
              <div className="doc-totals-row">
                <span>Subtotal</span>
                <strong>{fx ? own(foreignSubtotal(fx)) : formatLKR(displayedLineNetSubtotal(doc.subtotal, doc.discountTotal))}</strong>
              </div>
              <div className="doc-totals-row">
                <span>Discount</span>
                <strong>{fx ? own(fx.discount) : formatLKR(doc.discountTotal)}</strong>
              </div>
              {fx && fx.charges > 0 ? (
                <div className="doc-totals-row">
                  <span>Freight and other charges</span>
                  <strong>{own(fx.charges)}</strong>
                </div>
              ) : null}
              {breakdown && breakdown.allocationAdjustment !== 0 ? (
                <div className="doc-totals-row">
                  <span>Allocation adjustment</span>
                  <strong>{formatLKR(breakdown.allocationAdjustment)}</strong>
                </div>
              ) : null}
              {doc.taxTotal > 0 ? (
                <div className="doc-totals-row">
                  <span>{isPurchaseDoc ? 'Input VAT' : 'VAT'}</span>
                  <strong>{fx ? own(fx.tax) : formatLKR(doc.taxTotal)}</strong>
                </div>
              ) : null}
              <div className="doc-totals-row is-total">
                <span>Total</span>
                <strong>{fx ? own(fx.total) : formatLKR(doc.total)}</strong>
              </div>
              {doc.fx ? (
                <div className="doc-totals-row">
                  <span>{isReturn ? `In ${doc.currency} at ${doc.fx.rate}` : `In LKR at ${doc.fx.rate}`}</span>
                  <strong>{isReturn ? own(doc.fx.total) : formatLKR(doc.total)}</strong>
                </div>
              ) : null}
              <div className="doc-totals-row">
                <span>Paid</span>
                <strong>{formatLKR(doc.paidAmount)}</strong>
              </div>
              <div className="doc-totals-row">
                <span>Balance due</span>
                <strong>{formatLKR(doc.balanceDue)}</strong>
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
              gap: 12,
              fontSize: 13,
            }}
          >
            <div>
              <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Date</span>
              <div>
                <strong>{doc.issueDate}</strong>
              </div>
            </div>
            {doc.dueDate ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Due</span>
                <div>
                  <strong>{doc.dueDate}</strong>
                </div>
              </div>
            ) : null}
            {doc.deliveryDate ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Delivery</span>
                <div>
                  <strong>{doc.deliveryDate}</strong>
                </div>
              </div>
            ) : null}
            {doc.originalNumber ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Paper invoice no.</span>
                <div>
                  <strong>{doc.originalNumber}</strong>
                </div>
              </div>
            ) : null}
            {isPurchaseDoc && doc.supplierInvoiceNumber ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Supplier inv #</span>
                <div>
                  <strong>{doc.supplierInvoiceNumber}</strong>
                </div>
              </div>
            ) : null}
            {salesPresentation ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Tax treatment</span>
                <div>
                  <strong>{salesPresentation.taxTreatmentLabel}</strong>
                </div>
              </div>
            ) : null}
            {salesPresentation?.taxNumberLabel ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>{salesPresentation.taxNumberLabel}</span>
                <div>
                  <strong>{salesPresentation.taxNumberValue || '—'}</strong>
                </div>
              </div>
            ) : null}
            {isPurchaseDoc && (vatRegistered || doc.invoiceKind === 'tax_invoice') ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Input VAT</span>
                <div>
                  <strong>{doc.invoiceKind === 'tax_invoice' ? 'Claim input VAT' : 'No input VAT'}</strong>
                </div>
              </div>
            ) : null}
            {isSalesDoc && doc.saleChannel === 'export' ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Export</span>
                <div>
                  <strong>
                    {doc.exportCountry || 'Export'}
                    {doc.exportRef ? ` · ${doc.exportRef}` : ''}
                  </strong>
                </div>
              </div>
            ) : null}
            {doc.paymentMode ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>{isPurchaseDoc ? 'Terms' : 'Payment'}</span>
                <div>
                  <strong>{doc.paymentMode}</strong>
                </div>
              </div>
            ) : null}
            <div>
              <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Currency</span>
              <div>
                <strong>{doc.currency}</strong>
              </div>
            </div>
            {doc.transactionId ? (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>Journal</span>
                <div>
                  <Link href={`/journal?q=${doc.documentNumber}`} style={{ fontWeight: 700 }}>
                    Posted
                  </Link>
                </div>
              </div>
            ) : (
              <div>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }}>GL</span>
                <div>
                  <strong>Not posted</strong>
                </div>
              </div>
            )}
          </div>

          {doc.notes ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-soft)' }}>
              <strong>Notes:</strong> {doc.notes}
            </p>
          ) : null}

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>Unit price</th>
                  {breakdown ? (
                    <>
                      <th>Gross</th>
                      <th>Discount</th>
                      <th>Net</th>
                    </>
                  ) : (
                    <th>Amount</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {breakdown
                  ? breakdown.lines.map((l, i) => (
                      <tr key={`${l.description}-${i}`}>
                        <td>
                          {l.description}
                          {l.allocationAdjustment !== 0
                            ? ` (adj ${formatLKR(l.allocationAdjustment)})`
                            : ''}
                        </td>
                        <td>{l.quantity}</td>
                        <td>{formatLKR(l.unitPrice)}</td>
                        <td>{formatLKR(l.gross)}</td>
                        <td>{formatLKR(l.discount)}</td>
                        <td>{formatLKR(l.net)}</td>
                      </tr>
                    ))
                  : doc.lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          {l.description}
                          {l.earn ? <EarnedOver earn={l.earn} posted={Boolean(doc.transactionId)} /> : null}
                        </td>
                        <td>{l.quantity}</td>
                        <td>{fx ? own(foreignLine(fx.rate, l).unitPrice) : formatLKR(l.unitPrice)}</td>
                        <td>{fx ? own(foreignLine(fx.rate, l).amount) : formatLKR(l.lineTotal)}</td>
                      </tr>
                    ))}
                {doc.lines.length === 0 ? (
                  <tr>
                    <td colSpan={breakdown ? 6 : 4} style={{ color: 'var(--ink-soft)' }}>
                      No lines
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {canWrite && convertPanel ? <div style={{ marginTop: 16 }}>{convertPanel}</div> : null}
      {extraPanel ? <div style={{ marginTop: 16 }}>{extraPanel}</div> : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm === 'delete' ? 'Delete document?' : 'Archive document?'}
        message={
          confirm === 'delete'
            ? `Soft-delete “${doc.documentNumber}”?`
            : `Archive “${doc.documentNumber}”?`
        }
        confirmLabel={confirm === 'delete' ? 'Delete' : 'Archive'}
        tone={confirm === 'delete' ? 'danger' : 'primary'}
        onCancel={() => setConfirm(null)}
        onConfirm={runConfirm}
        busy={busy}
      />
    </div>
  );
}
