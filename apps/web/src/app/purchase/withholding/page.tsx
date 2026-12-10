import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { getWithholdingSchedule, listWithholding, type WithholdingRow } from '@/app/actions/withholding';
import { getTenantInfo } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { RemitWithholdingForm } from '@/components/purchase/withholding-forms';
import { WhtScheduleTable } from '@/components/purchase/wht-schedule-table';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Withholding tax' };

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

  const schedule = month ? await getWithholdingSchedule(month) : null;

  const list =
    rows.length === 0 ? (
      <section className="ux-card" aria-label="Tax kept">
        <p className="ux-empty">
          No tax kept yet. Open a supplier (Vendors → Edit → Withholding tax) and set a rate; Pay Vendors then keeps the tax and lists it here.
        </p>
      </section>
    ) : (
      <section className="ux-card" aria-label="Tax kept">
        <div className="ux-card-head">
          <h2>Tax kept in {month}</h2>
          <span>Open a certificate to print it for the supplier</span>
        </div>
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
                    <Link className="wht-cert-link" href={`/purchase/withholding/${r.id}`}>
                      {r.certificateNumber}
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
      </section>
    );

  const pay =
    current && current.toPay > 0 ? (
      canWrite ? (
        <RemitWithholdingForm
          month={current.month}
          toPay={current.toPay}
          dueOn={current.dueOn}
          earliest={earliest}
          paymentAccounts={options.paymentAccounts}
          today={todayString()}
        />
      ) : (
        <section className="ux-card">
          <p className="ux-empty">Your job can look at withholding tax but not pay the IRD.</p>
        </section>
      )
    ) : (
      <section className="ux-card">
        <p className="ux-empty">{current ? `${current.month} is paid to the IRD. Nothing to pay.` : 'Nothing to pay.'}</p>
      </section>
    );

  const ird = schedule ? (
    <section className="ux-card" aria-label="IRD schedule">
      <div className="ux-card-head">
        <h2>IRD schedule · {schedule.month}</h2>
        <span>One line per supplier; send it with the payment by {schedule.dueOn}</span>
      </div>
      {schedule.missingId.length ? (
        <p className="field-error wht-msg" role="alert">
          No TIN or NIC for {schedule.missingId.join(', ')}. Add one on the supplier (Tax tab) before sending the schedule.
        </p>
      ) : null}
      <WhtScheduleTable schedule={schedule} />
      {schedule.lines.length ? (
        <div className="ux-card-foot">
          <a className="button secondary" href={`/api/withholding/schedule?month=${schedule.month}`}>
            Download CSV
          </a>
          <Link className="button primary" href={`/purchase/withholding/schedule?month=${schedule.month}`}>
            Open printable schedule
          </Link>
        </div>
      ) : null}
    </section>
  ) : (
    <section className="ux-card">
      <p className="ux-empty">No month yet.</p>
    </section>
  );

  const posts = (
    <section className="ux-card" aria-label="What it posts">
      <div className="ux-card-head">
        <h2>What it posts</h2>
      </div>
      <dl className="ux-statement wht-basis">
        <div>
          <dt>Paying a supplier and keeping tax </dt>
          <dd>Dr Accounts payable (full bill) · Cr bank (paid) · Cr Withholding tax payable (kept)</dd>
        </div>
        <div>
          <dt>Paying the IRD </dt>
          <dd>Dr Withholding tax payable · Cr bank</dd>
        </div>
        <div>
          <dt>Due </dt>
          <dd>By the 15th of the next month</dd>
        </div>
      </dl>
    </section>
  );

  return (
    <BookOneShell active="Withholding tax" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">Withholding tax</h1>
        <ScreenTabs
          label="Withholding tax"
          actions={
            <Link href="/parties/vendors" className="button secondary">
              Set rates on suppliers
            </Link>
          }
          head={
            <div className="screen-head">
              {months.length ? (
                <nav className="wht-head-months" aria-label="Months">
                  {months.slice(0, 12).map((m) => (
                    <Link key={m.month} href={`/purchase/withholding?month=${m.month}`} aria-current={m.month === month ? 'page' : undefined}>
                      {m.month}
                    </Link>
                  ))}
                </nav>
              ) : (
                <p>Tax kept from supplier payments, paid to the IRD by the 15th of the next month, with a certificate for each supplier.</p>
              )}
              {current ? (
                <p className="wht-head-sum">
                  <span>
                    Kept <strong>{formatLKR2(current.kept)}</strong>
                  </span>
                  <span>
                    Paid to the IRD <strong>{formatLKR2(current.paid)}</strong>
                  </span>
                  <span>
                    To pay by {current.dueOn} <strong>{formatLKR2(current.toPay)}</strong>
                  </span>
                </p>
              ) : null}
            </div>
          }
          tabs={[
            { id: 'kept', label: 'Tax kept', count: rows.length },
            { id: 'pay', label: 'Pay the IRD', count: current && current.toPay > 0 ? 1 : undefined, tone: current && current.toPay > 0 ? 'warning' : undefined },
            { id: 'schedule', label: 'IRD schedule' },
            { id: 'posts', label: 'What it posts' },
          ]}
          panels={{ kept: list, pay, schedule: ird, posts }}
        />
      </div>
    </BookOneShell>
  );
}
