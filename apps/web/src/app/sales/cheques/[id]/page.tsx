import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getChequeDetail, getChequeFormData } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { CancelChequeForm, DepositChequeForm, ReturnedChequeForm } from '@/components/sales/cheque-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { CHEQUE_STATUS } from '@/lib/cheque-words';

export const metadata = { title: 'Cheque · BookOne' };

export default async function ChequePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let detail;
  let data;
  try {
    [tenant, detail, data] = await Promise.all([getTenantInfo(), getChequeDetail(id), getChequeFormData()]);
  } catch {
    redirect(`/login?from=/sales/cheques/${id}`);
  }
  await assertScreenAccess('/sales/cheques', 'read');
  if (!detail) notFound();
  const { cheque: c, receipts } = detail;
  const canWrite = jobCanWrite(tenant, 'Receive Payments');
  const today = todayString();
  const status = c.due ? { word: 'Due', tone: 'warning' as const } : CHEQUE_STATUS[c.status];
  const sentence =
    c.status === 'pending'
      ? c.due
        ? 'Its date has come. Deposit it to record the receipt.'
        : `Post-dated: it can go to the bank on ${c.chequeDate}. Nothing is posted until then.`
      : c.status === 'deposited'
        ? `Deposited on ${c.depositedOn}. If the bank sends it back, mark it as returned.`
        : c.status === 'dishonoured'
          ? `Returned by the bank on ${c.dishonouredOn}: ${c.dishonourReason}. The customer owes it again.`
          : `Cancelled on ${c.cancelledOn}: ${c.cancelReason}.`;

  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/sales/cheques" parent="Cheques" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">
                Cheque {c.chequeNumber} <Badge tone={status.tone}>{status.word}</Badge>
              </h1>
              <p>{sentence}</p>
            </div>
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="Cheque">
              <div className="ux-card-head">
                <h2>{c.partyName}</h2>
                <span>{formatLKR2(c.amount)}</span>
              </div>
              <div className="ux-card-body">
                <dl className="cheque-facts">
                  <div>
                    <dt>Bank</dt>
                    <dd>
                      {c.bankName}
                      {c.branch ? `, ${c.branch}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Date on cheque</dt>
                    <dd>{c.chequeDate}</dd>
                  </div>
                  <div>
                    <dt>Received on</dt>
                    <dd>{c.receivedOn}</dd>
                  </div>
                  <div>
                    <dt>For</dt>
                    <dd>{c.forDocumentNumber && c.forDocumentId ? <Link href={`/sales/invoices/${c.forDocumentId}`}>{c.forDocumentNumber}</Link> : '—'}</dd>
                  </div>
                  {c.depositedOn ? (
                    <div>
                      <dt>Deposited</dt>
                      <dd>
                        {c.depositedOn} to {c.depositAccount}
                      </dd>
                    </div>
                  ) : null}
                  {receipts.length ? (
                    <div>
                      <dt>Receipt</dt>
                      <dd>
                        <Link href={`/sales/payments/receipt?${receipts.map((r) => `payment=${r.id}`).join('&')}`}>
                          {receipts.length === 1 ? 'Open the receipt' : `Open the ${receipts.length} receipts`}
                        </Link>
                      </dd>
                    </div>
                  ) : null}
                  {c.returnedDocumentId ? (
                    <div>
                      <dt>Returned cheque</dt>
                      <dd>
                        <Link href={`/sales/debit-notes/${c.returnedDocumentId}`}>{c.returnedDocumentNumber}</Link>
                        {c.returnedBalance !== null ? ` · ${c.returnedBalance > 0.005 ? `${formatLKR2(c.returnedBalance)} unpaid` : 'paid'}` : ''}
                      </dd>
                    </div>
                  ) : null}
                  {c.note ? (
                    <div>
                      <dt>Note</dt>
                      <dd>{c.note}</dd>
                    </div>
                  ) : null}
                  {c.recordedByAgent ? (
                    <div>
                      <dt>Recorded by</dt>
                      <dd>{c.recordedByAgent} (assistant)</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </section>
            {canWrite && c.status === 'pending' && c.due ? (
              <DepositChequeForm cheque={c} bankAccounts={data.bankAccounts} openItems={data.openItems} today={today} />
            ) : null}
            {canWrite && c.status === 'deposited' ? <ReturnedChequeForm cheque={c} incomeAccounts={data.incomeAccounts} today={today} /> : null}
            {canWrite && c.status === 'pending' ? <CancelChequeForm cheque={c} today={today} /> : null}
          </div>
          <aside className="ux-guide" aria-label="What happens">
            <h2>What it posts</h2>
            <p>
              <strong>Deposit:</strong> bank up, customer owes less (the receipt), on the deposit date.
            </p>
            <p>
              <strong>Returned:</strong> bank down and the customer owes the cheque again as a returned cheque. The invoice stays paid. A bank
              fee is a bank charge; you can charge it to the customer as a debit note.
            </p>
            <p>
              <strong>Cancel:</strong> only before the deposit, when the cheque was given back or replaced. Nothing is posted.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
