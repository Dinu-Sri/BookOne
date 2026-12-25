'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import type { HubPayouts } from '@/lib/partner-payouts';

const lkr = (v: string) => `LKR ${Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** Partner Hub → Payouts (design 9.7, 9.11): what is payable now, what was paid with withholding tax, monthly statements. */
export function PayoutsScreen({
  partnerId,
  data,
  twoFactor,
  hasAccount,
  wholesale,
  fees,
  tab,
}: {
  partnerId: string;
  data: HubPayouts;
  twoFactor: boolean;
  hasAccount: boolean;
  /** What a reseller owes BookOne: how many invoices are unpaid, and the list. */
  wholesale?: { unpaid: number; panel: ReactNode } | null;
  /** What a marketplace provider owes BookOne. */
  fees?: { unpaid: number; panel: ReactNode } | null;
  /** The tab a link opened (`?tab=fees`). */
  tab?: string;
}) {
  const [month, setMonth] = useState(data.months[0] ?? '');
  if (!data.canSeeMoney) {
    return (
      <div className="ux-empty">
        <p>Only the owner, an admin or finance can see payouts.</p>
      </div>
    );
  }
  const overview = (
    <div className="stack" style={{ gap: 12 }}>
      <div className="hub-stats">
        <div className="hub-stat">
          <span>Payable now</span>
          <strong>{lkr(data.balance)}</strong>
        </div>
        <div className="hub-stat">
          <span>Waiting for the hold</span>
          <strong>{lkr(data.held)}</strong>
        </div>
        <div className="hub-stat">
          <span>Smallest payout</span>
          <strong>{lkr(data.minimum)}</strong>
        </div>
      </div>
      {data.onHold ? (
        <div className="hub-notice warning" role="status">
          Payouts are on hold. BookOne will contact you; if the bank returned a transfer, check your payout account.
        </div>
      ) : null}
      {!hasAccount ? (
        <div className="hub-notice" role="status">
          Add your bank account in <Link href="/hub/profile?tab=bank">Profile → Bank account</Link> to be paid.
        </div>
      ) : null}
      <p className="muted-line">
        Commission and support share are billed to BookOne at the end of each month and paid in the next payout run once it is released and at least the smallest payout. BookOne keeps withholding tax where the law
        requires it and gives you a certificate.
      </p>
      {data.lines.length === 0 ? (
        <div className="ux-empty">
          <p>No payouts yet.</p>
        </div>
      ) : (
        <PagedTable
          head={
            <tr>
              <th>Paid on</th>
              <th className="th-num">Commission</th>
              <th className="th-num">Withholding tax</th>
              <th className="th-num">To your bank</th>
              <th>Status</th>
            </tr>
          }
          rows={data.lines.map((l) => (
            <tr key={l.id}>
              <td className="billing-nowrap">{date(l.payDate)}</td>
              <td className="td-num billing-nowrap">{lkr(l.gross)}</td>
              <td className="td-num billing-nowrap">{lkr(l.withholding)}</td>
              <td className="td-num billing-nowrap">{lkr(l.net)}</td>
              <td>
                {l.status === 'returned' ? <Badge tone="danger">Returned by the bank</Badge> : <Badge tone="success">Paid</Badge>}
                {l.reference ? <div className="muted-line">Ref {l.reference}</div> : null}
              </td>
            </tr>
          ))}
        />
      )}
    </div>
  );
  const statements = (
    <section className="ux-card" aria-label="Statements">
      <div className="ux-card-head">
        <h2>Monthly statement</h2>
        <span>Every row of the month, with opening and closing balance</span>
      </div>
      <div className="ux-card-body cr-payout-paid">
        {data.months.length === 0 ? (
          <p className="muted-line">No commission yet.</p>
        ) : (
          <>
            <SelectField id="st-month" label="Month" value={month} onChange={setMonth} options={data.months.map((m) => ({ value: m, label: monthName(m) }))} />
            {twoFactor ? (
              <span className="cr-payout-actions">
                <a className="button secondary" href={`/hub/payouts/statement/${month}`}>
                  View or print (PDF)
                </a>
                <a className="button secondary" href={`/api/partners/statement?partner=${partnerId}&month=${month}`}>
                  Download CSV
                </a>
              </span>
            ) : (
              <span className="muted-line">Turn on two-factor sign-in to download statements.</span>
            )}
          </>
        )}
      </div>
    </section>
  );
  return (
    <ScreenTabs
      label="Payouts"
      initial={tab}
      head={
        <div className="screen-head hub-screen-head">
          <strong>Payouts</strong>
          <span className="muted-line">Commission and support share paid to your bank</span>
          <Badge tone={data.onHold ? 'warning' : 'success'}>{data.onHold ? 'On hold' : 'Active'}</Badge>
        </div>
      }
      tabs={[
        { id: 'payouts', label: 'Payouts' },
        { id: 'statements', label: 'Statements' },
        ...(wholesale ? [{ id: 'wholesale', label: 'Wholesale invoices', count: wholesale.unpaid || undefined, tone: wholesale.unpaid ? ('warning' as const) : undefined }] : []),
        ...(fees ? [{ id: 'fees', label: 'Marketplace fees', count: fees.unpaid || undefined, tone: fees.unpaid ? ('warning' as const) : undefined }] : []),
      ]}
      panels={{ payouts: overview, statements, wholesale: wholesale?.panel, fees: fees?.panel }}
    />
  );
}
