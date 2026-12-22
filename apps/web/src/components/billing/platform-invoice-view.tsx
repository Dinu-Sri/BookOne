import { Fragment } from 'react';
import { Badge } from '@/components/ui/bookone-ui';
import {
  dunningStepLabel,
  formatPriceText,
  invoiceStatusLabel,
  invoiceStatusTone,
  longDate,
  paymentKindLabel,
  paymentMethodLabel,
  periodSpan,
} from '@/lib/billing-words';
import type { PlatformInvoiceLine, PlatformInvoiceRow, PlatformPaymentRow } from '@/lib/platform-invoices';

type Invoice = Omit<PlatformInvoiceRow, 'subscriptionId' | 'tenantId'> & { lines: PlatformInvoiceLine[]; payments: PlatformPaymentRow[] };
type Seller = { name: string; address: string; tin: string; vatNumber: string };

/**
 * A BookOne invoice as the customer receives it (P0c, docs/PARTNER_PROGRAMME_DESIGN.md 6.12): the seller is the
 * platform billing company, the amounts are those of its posted sales invoice. Printable (the browser's Save as PDF).
 */
export function PlatformInvoiceView({ invoice, seller, howToPay }: { invoice: Invoice; seller: Seller; howToPay: string }) {
  const taxInvoice = invoice.taxTotal !== '0.00' && invoice.taxTotal !== '0';
  return (
    <article className="ux-card billing-invoice" aria-labelledby="invoice-title">
      <div className="ux-card-body stack" style={{ gap: 20 }}>
        <header className="billing-invoice-head">
          <div>
            <h2 id="invoice-title">
              {taxInvoice ? 'Tax invoice' : 'Invoice'} {invoice.documentNumber}
            </h2>
            <p>
              <strong>{seller.name}</strong>
              {seller.address ? (
                <>
                  <br />
                  {seller.address}
                </>
              ) : null}
              {seller.vatNumber ? (
                <>
                  <br />
                  VAT {seller.vatNumber}
                </>
              ) : seller.tin ? (
                <>
                  <br />
                  TIN {seller.tin}
                </>
              ) : null}
            </p>
          </div>
          <dl className="billing-invoice-meta">
            <dt>Billed to</dt>
            <dd>{invoice.tenantName}</dd>
            <dt>Issued</dt>
            <dd>{longDate(invoice.issueDate)}</dd>
            <dt>Due</dt>
            <dd>{longDate(invoice.dueDate)}</dd>
            {invoice.periodStart ? (
              <>
                <dt>Period</dt>
                <dd>{periodSpan(invoice.periodStart, invoice.periodEnd)}</dd>
              </>
            ) : null}
            <dt>Status</dt>
            <dd>
              <Badge tone={invoiceStatusTone(invoice.status, invoice.daysOverdue)}>{invoiceStatusLabel(invoice.status, invoice.daysOverdue, invoice.paidAmount)}</Badge>
            </dd>
          </dl>
        </header>

        <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Description</th>
              <th className="th-num">Qty</th>
              <th className="th-num">Price</th>
              <th className="th-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, i) => (
              <Fragment key={i}>
                <tr>
                  <td className="asset-wrap">{line.description}</td>
                  <td className="td-num">{line.quantity}</td>
                  <td className="td-num">{formatPriceText(line.unitPrice)}</td>
                  <td className="td-num">{formatPriceText(line.discount ? (Number(line.amount) + Number(line.discount)).toFixed(2) : line.amount)}</td>
                </tr>
                {line.discount ? (
                  <tr className="billing-invoice-discount">
                    <td className="asset-wrap">Welcome discount</td>
                    <td className="td-num" />
                    <td className="td-num" />
                    <td className="td-num">−{formatPriceText(line.discount)}</td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
        </div>

        <dl className="billing-invoice-totals">
          <dt>Amount</dt>
          <dd>{formatPriceText(invoice.subtotal)}</dd>
          <dt>VAT</dt>
          <dd>{formatPriceText(invoice.taxTotal)}</dd>
          <dt className="is-total">Total</dt>
          <dd className="is-total">{formatPriceText(invoice.total)}</dd>
          {invoice.status !== 'void' ? (
            <>
              <dt>Paid</dt>
              <dd>{formatPriceText(invoice.paidAmount)}</dd>
              <dt className="is-total">To pay</dt>
              <dd className="is-total">{formatPriceText(invoice.balance)}</dd>
            </>
          ) : null}
        </dl>

        {invoice.status === 'void' ? (
          <p className="ux-muted">This invoice was voided{invoice.voidReason ? `: ${invoice.voidReason}` : ''}. Nothing is due on it.</p>
        ) : null}
        {invoice.status === 'open' && invoice.lastStep ? <p className="ux-muted">{dunningStepLabel(invoice.lastStep)}.</p> : null}

        {invoice.payments.length > 0 ? (
          <section>
            <h3 className="billing-invoice-subtitle">Payments</h3>
            <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>How</th>
                  <th className="th-num">Amount</th>
                  <th>Cleared</th>
                </tr>
              </thead>
              <tbody>
                {invoice.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{longDate(p.receivedOn)}</td>
                    <td className="asset-wrap">
                      {p.kind === 'payment' ? paymentMethodLabel(p.method) : paymentKindLabel(p.kind)}
                      {p.reference ? <small className="ux-muted"> · {p.reference}</small> : null}
                    </td>
                    <td className="td-num">
                      {p.kind === 'payment' || p.kind === 'credit' ? '' : '−'}
                      {formatPriceText(p.amount)}
                    </td>
                    <td>{p.clearedOn ? longDate(p.clearedOn) : 'Not yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
        ) : null}

        {invoice.status === 'open' && howToPay ? (
          <section>
            <h3 className="billing-invoice-subtitle">How to pay</h3>
            <p className="billing-how-to-pay">{howToPay}</p>
            <p className="ux-muted">Quote {invoice.documentNumber} as the reference.</p>
          </section>
        ) : null}
      </div>
    </article>
  );
}
