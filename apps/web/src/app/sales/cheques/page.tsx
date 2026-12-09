import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getChequeSummary, listCheques } from '@/app/actions/cheques';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';
import { CHEQUE_STATUS } from '@/lib/cheque-words';

export const metadata = { title: 'Cheques · BookOne' };

type Tab = 'due' | 'pending' | 'deposited' | 'dishonoured' | 'cancelled';
const TABS: { key: Tab; label: string; empty: string }[] = [
  { key: 'due', label: 'To deposit', empty: 'No cheque is due. Post-dated cheques appear here on their date.' },
  { key: 'pending', label: 'All waiting', empty: 'No cheque is waiting. Record a cheque when a customer hands one over.' },
  { key: 'deposited', label: 'Deposited', empty: 'No cheque deposited yet.' },
  { key: 'dishonoured', label: 'Returned', empty: 'No cheque came back from the bank.' },
  { key: 'cancelled', label: 'Cancelled', empty: 'No cheque was cancelled.' },
];

export default async function ChequesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'due';
  let tenant;
  let rows;
  let summary;
  try {
    [tenant, rows, summary] = await Promise.all([getTenantInfo(), listCheques({ status: tab }), getChequeSummary()]);
  } catch {
    redirect('/login?from=/sales/cheques');
  }
  await assertScreenAccess('/sales/cheques', 'read');
  const canWrite = jobCanWrite(tenant, 'Receive Payments');
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <BookOneShell active="Cheques" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Cheques</h1>
              <p>Cheques customers gave you. A post-dated cheque waits here until its date; then deposit it.</p>
            </div>
          </div>
          <div className="ux-head-actions">
            <Link href="/sales/debit-notes" className="pdh-quiet">
              Returned cheques and debit notes
            </Link>
            {canWrite ? (
              <Link href="/sales/cheques/new">
                <Button type="button">Record cheque</Button>
              </Link>
            ) : null}
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <nav className="ux-tabs" aria-label="Cheques">
              {TABS.map((t) => (
                <Link key={t.key} href={`/sales/cheques?tab=${t.key}`} aria-current={tab === t.key ? 'page' : undefined}>
                  {t.label}
                  {t.key === 'due' && summary.due.count > 0 ? <span className="ux-count">{summary.due.count}</span> : null}
                </Link>
              ))}
            </nav>
            <section className="ux-card" aria-label={current.label}>
              {rows.length === 0 ? (
                <p className="ux-empty">{current.empty}</p>
              ) : (
                <div className="table-wrap">
                  <table className="table cheque-table">
                    <thead>
                      <tr>
                        <th>Customer</th>
                        <th>Cheque</th>
                        <th>Bank</th>
                        <th>Date on cheque</th>
                        <th className="num">Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>{r.partyName}</td>
                          <td>
                            <Link href={`/sales/cheques/${r.id}`}>
                              <strong>{r.chequeNumber}</strong>
                            </Link>
                          </td>
                          <td>{r.bankName}</td>
                          <td>{r.chequeDate}</td>
                          <td className="num">{formatLKR2(r.amount)}</td>
                          <td>
                            <Badge tone={r.due ? 'warning' : CHEQUE_STATUS[r.status].tone}>{r.due ? 'Due' : CHEQUE_STATUS[r.status].word}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="Cheques at a glance">
            <h2>At a glance</h2>
            <dl className="ux-statement cheque-glance">
              <div>
                <dt>Waiting </dt>
                <dd>
                  {summary.pending.count} · {formatLKR2(summary.pending.amount)}
                </dd>
              </div>
              <div>
                <dt>Due today </dt>
                <dd>
                  {summary.dueToday.count} · {formatLKR2(summary.dueToday.amount)}
                </dd>
              </div>
              <div>
                <dt>Due in the next 7 days </dt>
                <dd>
                  {summary.dueNext7Days.count} · {formatLKR2(summary.dueNext7Days.amount)}
                </dd>
              </div>
              <div>
                <dt>More than 7 days past their date </dt>
                <dd>
                  {summary.overdue.count} · {formatLKR2(summary.overdue.amount)}
                </dd>
              </div>
              <div className="is-total">
                <dt>Returned, still unpaid </dt>
                <dd>
                  {summary.returnedUnpaid.count} · {formatLKR2(summary.returnedUnpaid.amount)}
                </dd>
              </div>
            </dl>
            <p>
              <strong>Post-dated:</strong> nothing is posted when you record the cheque. The customer still owes the invoice until you deposit
              it on or after its date.
            </p>
            <p>
              <strong>Returned by the bank:</strong> open the cheque and mark it as returned. The customer owes it again as a returned cheque.
            </p>
            <Link href="/docs/sales/cheques" className="pdh-quiet">
              How cheques work
            </Link>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
