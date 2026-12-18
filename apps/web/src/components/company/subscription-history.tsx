'use client';

import { PagedTable } from '@/components/ui/paged-table';
import { subscriptionReasonLabel, subscriptionStatusLabel } from '@/lib/billing-words';

export type SubscriptionHistoryRow = {
  at: string;
  from: string | null;
  to: string;
  reason: string | null;
  note: string | null;
  /** Who changed it (Control Room only; the company sees "BookOne"). */
  actor: string | null;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' });

/** A subscription's history, newest first, 10 rows a page (shared by Control Room and Settings → Subscription). */
export function SubscriptionHistory({ rows, showActor = false }: { rows: SubscriptionHistoryRow[]; showActor?: boolean }) {
  return (
    <PagedTable
      className="table"
      head={
        <tr>
          <th>When</th>
          <th>Change</th>
          <th>Why</th>
          {showActor ? <th>By</th> : null}
        </tr>
      }
      rows={rows.map((r, index) => (
        <tr key={`${r.at}-${index}`}>
          <td>{when(r.at)}</td>
          <td>
            {r.from ? `${subscriptionStatusLabel(r.from)} → ` : 'Started: '}
            {subscriptionStatusLabel(r.to)}
          </td>
          <td className="asset-wrap">
            {subscriptionReasonLabel(r.reason)}
            {r.note ? `${r.reason ? ' · ' : ''}${r.note}` : ''}
          </td>
          {showActor ? <td className="asset-wrap">{r.actor ?? 'BookOne (automatic)'}</td> : null}
        </tr>
      ))}
    />
  );
}
