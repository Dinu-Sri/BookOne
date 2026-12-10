import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { listWithholding, type WithholdingRow } from '@/app/actions/withholding';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { RemitWithholdingForm } from '@/components/purchase/withholding-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Withholding tax · BookOne' };

const STATUS: Record<WithholdingRow['status'], { word: string; tone: 'warning' | 'success' | 'neutral' }> = {
  to_pay: { word: 'To pay to the IRD', tone: 'warning' },
  paid: { word: 'Paid to the IRD', tone: 'success' },
  reversed: { word: 'Payment undone', tone: 'neutral' },
};

export default async function WithholdingPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: raw } = await searchParams;
  let tenant;
  let register;
  let options;
  try {
    [tenant, register, options] = await Promise.all([getTenantInfo(), listWithholding(), getDocumentFormOptions()]);
  } catch {
    redirect('/login?from=/purchase/withholding');
  }
  await assertScreenAccess('/purchase/withholding', 'read');
  const canWrite = jobCanWrite(tenant, 'Pay Vendors');
  const months = register.months;
  const month = raw && /^\d{4}-\d{2}$/.test(raw) ? raw : (months.find((m) => m.toPay > 0)?.month ?? months[0]?.month ?? null);
  const rows = month ? register.rows.filter((r) => r.month === month) : [];
  const current = months.find((m) => m.month === month) ?? null;
  const open = rows.filter((r) => r.status === 'to_pay');
  const earliest = open.map((r) => r.deductedOn).sort().at(-1) ?? todayString();

  return (
    <BookOneShell active="Withholding tax" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Withholding tax</h1>
              <p>
                Tax kept from supplier payments. Pay each month to the IRD by the 15th of the next month and give each supplier their
                certificate.
              </p>
            </div>
          </div>
          <div className="ux-head-actions">
            <Link href="/parties/vendors" className="pdh-quiet">
              Set rates on suppliers
            </Link>
          </div>
        </header>
        <div className="ux-split">
          <div className="ux-main">
            {months.length ? (
              <nav className="ux-tabs" aria-label="Months">
                {months.slice(0, 6).map((m) => (
                  <Link key={m.month} href={`/purchase/withholding?month=${m.month}`} aria-current={m.month === month ? 'page' : undefined}>
                    {m.month}
                    {m.toPay > 0 ? <span className="ux-count">{m.count}</span> : null}
                  </Link>
                ))}
              </nav>
            ) : null}
            <section className="ux-card" aria-label="Tax kept">
              {rows.length === 0 ? (
                <p className="ux-empty">
                  No tax kept yet. Set a rate on a supplier (Suppliers → edit → Withholding tax); Pay Vendors then keeps the tax and lists it
                  here.
                </p>
              ) : (
                <div className="table-wrap">
                  <table className="table wht-table">
                    <thead>
                      <tr>
                        <th>Certificate</th>
                        <th>Date</th>
                        <th>Supplier</th>
                        <th>Bill</th>
                        <th className="num">Bill amount</th>
                        <th className="num">Rate</th>
                        <th className="num">Tax kept</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <Link href={`/purchase/withholding/${r.id}`}>
                              <strong>{r.certificateNumber}</strong>
                            </Link>
                          </td>
                          <td>{r.deductedOn}</td>
                          <td className="wht-wrap">{r.supplier}</td>
                          <td>{r.billNumber}</td>
                          <td className="num">{formatLKR2(r.gross)}</td>
                          <td className="num">{r.ratePercent} %</td>
                          <td className="num">{formatLKR2(r.amount)}</td>
                          <td>
                            <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].word}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            {canWrite && current && current.toPay > 0 ? (
              <RemitWithholdingForm
                month={current.month}
                toPay={current.toPay}
                dueOn={current.dueOn}
                earliest={earliest}
                paymentAccounts={options.paymentAccounts}
                today={todayString()}
              />
            ) : null}
          </div>
          <aside className="ux-guide" aria-label="Withholding tax at a glance">
            <h2>{current ? current.month : 'At a glance'}</h2>
            {current ? (
              <dl className="ux-statement wht-months">
                <div>
                  <dt>Tax kept </dt>
                  <dd>{formatLKR2(current.kept)}</dd>
                </div>
                <div>
                  <dt>Paid to the IRD </dt>
                  <dd>{formatLKR2(current.paid)}</dd>
                </div>
                <div className="is-total">
                  <dt>To pay by {current.dueOn} </dt>
                  <dd>{formatLKR2(current.toPay)}</dd>
                </div>
              </dl>
            ) : (
              <p>Nothing kept yet.</p>
            )}
            <p>
              Each payment that keeps tax posts Dr Accounts payable (the full bill) · Cr bank (what you paid) · Cr Withholding tax payable
              (what you kept). Paying the IRD clears Withholding tax payable.
            </p>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
