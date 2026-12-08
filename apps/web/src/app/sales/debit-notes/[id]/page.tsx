import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCustomerItem } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { sourceDocumentHref } from '@/lib/source-document';

export const metadata = { title: 'Returned cheque or debit note · BookOne' };

export default async function CustomerItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let item;
  try {
    [tenant, item] = await Promise.all([getTenantInfo(), getCustomerItem(id)]);
  } catch {
    redirect(`/login?from=/sales/debit-notes/${id}`);
  }
  await assertScreenAccess('/sales/debit-notes', 'read');
  if (!item) notFound();
  const kind = item.documentType === 'returned_cheque' ? 'Returned cheque' : 'Debit note';
  const unpaid = item.balanceDue > 0.005;
  const source = sourceDocumentHref(item.sourceDocumentNumber?.startsWith('CHQ-RTN') ? 'returned_cheque' : 'sales_invoice', item.sourceDocumentId);
  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/sales/debit-notes" parent="Returned cheques and debit notes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">
                {kind} {item.documentNumber} {unpaid ? <Badge tone="warning">Unpaid</Badge> : <Badge tone="success">Paid</Badge>}
              </h1>
              <p>{unpaid ? `${item.partyName} owes ${formatLKR2(item.balanceDue)} on it. Receive payment for it like an invoice.` : `${item.partyName} has paid it.`}</p>
            </div>
          </div>
          {unpaid && jobCanWrite(tenant, 'Receive Payments') ? (
            <div className="ux-head-actions">
              <Link href={`/sales/payments/new?documentId=${item.id}`}>
                <Button type="button">Receive payment</Button>
              </Link>
            </div>
          ) : null}
        </header>
        <section className="ux-card" aria-label={kind}>
          <div className="ux-card-head">
            <h2>{item.partyName}</h2>
            <span>{formatLKR2(item.total)}</span>
          </div>
          <div className="ux-card-body">
            <dl className="cheque-facts">
              <div>
                <dt>Date</dt>
                <dd>{item.issueDate}</dd>
              </div>
              <div>
                <dt>Unpaid</dt>
                <dd>{formatLKR2(item.balanceDue)}</dd>
              </div>
              <div>
                <dt>{item.documentType === 'returned_cheque' ? 'Taken out of' : 'Income account'}</dt>
                <dd>{item.account ?? '—'}</dd>
              </div>
              {item.chequeId ? (
                <div>
                  <dt>Cheque</dt>
                  <dd>
                    <Link href={`/sales/cheques/${item.chequeId}`}>Open the cheque</Link>
                  </dd>
                </div>
              ) : null}
              {item.sourceDocumentNumber && source ? (
                <div>
                  <dt>{item.documentType === 'returned_cheque' ? 'The cheque was for' : 'For'}</dt>
                  <dd>
                    <Link href={source}>{item.sourceDocumentNumber}</Link>
                  </dd>
                </div>
              ) : null}
              {item.notes ? (
                <div className="cheque-wide-fact">
                  <dt>Details</dt>
                  <dd>{item.notes}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </section>
      </div>
    </BookOneShell>
  );
}
