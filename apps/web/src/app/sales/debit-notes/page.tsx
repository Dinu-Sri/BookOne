import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listCustomerItems } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Returned cheques and debit notes · BookOne' };

export default async function DebitNotesPage() {
  let tenant;
  let rows;
  try {
    [tenant, rows] = await Promise.all([getTenantInfo(), listCustomerItems()]);
  } catch {
    redirect('/login?from=/sales/debit-notes');
  }
  await assertScreenAccess('/sales/debit-notes', 'read');
  const canWrite = jobCanWrite(tenant, 'Receive Payments');
  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/sales/cheques" parent="Cheques" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Returned cheques and debit notes</h1>
              <p>What customers owe besides invoices: cheques the bank returned and charges such as a bank fee. Receive payment for them like an invoice.</p>
            </div>
          </div>
          {canWrite ? (
            <div className="ux-head-actions">
              <Link href="/sales/debit-notes/new">
                <Button type="button">New debit note</Button>
              </Link>
            </div>
          ) : null}
        </header>
        <section className="ux-card" aria-label="Returned cheques and debit notes">
          {rows.length === 0 ? (
            <p className="ux-empty">Nothing yet. A returned cheque appears here when you mark a cheque as returned.</p>
          ) : (
            <div className="table-wrap">
              <table className="table cheque-table">
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Kind</th>
                    <th>Customer</th>
                    <th>Date</th>
                    <th className="num">Amount</th>
                    <th className="num">Unpaid</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/sales/debit-notes/${r.id}`}>
                          <strong>{r.documentNumber}</strong>
                        </Link>
                      </td>
                      <td>{r.documentType === 'returned_cheque' ? 'Returned cheque' : 'Debit note'}</td>
                      <td>{r.partyName}</td>
                      <td className="cheque-nowrap">{r.issueDate}</td>
                      <td className="num">{formatLKR2(r.total)}</td>
                      <td className="num">{formatLKR2(r.balanceDue)}</td>
                      <td>{r.balanceDue > 0.005 ? <Badge tone="warning">Unpaid</Badge> : <Badge tone="success">Paid</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </BookOneShell>
  );
}
