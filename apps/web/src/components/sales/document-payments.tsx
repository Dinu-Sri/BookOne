import type { DocumentPayment } from '@/app/actions/third-party-payments';
import { formatLKR2 } from '@/components/module/list-page';

/** Payments matched to an invoice, or refunds of a return. Says who paid when it was not the customer. */
export function DocumentPayments({ payments, partyName }: { payments: DocumentPayment[]; partyName: string }) {
  if (!payments.length) return null;
  return (
    <section className="ux-card" aria-labelledby="document-payments">
      <header className="ux-card-head">
        <h2 id="document-payments">{payments[0]!.isRefund ? 'Refunds' : 'Payments'}</h2>
        <span>{payments.length}</span>
      </header>
      <div className="ux-rows">
        {payments.map((p, i) => (
          <div className="ux-row" key={`${p.transactionId}-${i}`}>
            <div className="ux-row-text">
              <strong>
                {!p.thirdParty
                  ? `${p.isRefund ? 'Refunded to' : 'Received from'} ${p.payerName}`
                  : p.isRefund
                    ? `Refunded to ${p.payerName}, who paid the invoice`
                    : `Payment received from ${p.payerName} on behalf of ${partyName} — ref ${p.reference}`}
              </strong>
              <span>{[p.date, p.thirdParty ? p.reason : null].filter(Boolean).join(' · ')}</span>
            </div>
            <strong className="ux-row-side">{formatLKR2(p.amount)}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}
