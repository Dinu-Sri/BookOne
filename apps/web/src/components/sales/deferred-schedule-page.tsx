'use client';

import Link from 'next/link';
import { formatLKR2 } from '@/components/module/list-page';
import { day } from '@/components/support/use-write';
import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import type { Schedule } from '@/lib/deferred-revenue';
import { monthLabel, SCHEDULE_STATE, span } from './deferred-revenue-screen';

/** One invoice line earned over time: its months, and what happened to it. */
export function DeferredSchedulePage({ schedule: s, months }: { schedule: Schedule; months: { month: string; amount: number; released: boolean }[] }) {
  const state = SCHEDULE_STATE[s.state];
  return (
    <ScreenTabs
      backHref="/sales/deferred-revenue#schedules"
      backLabel="Deferred revenue"
      tabs={[
        { id: 'months', label: 'Months' },
        { id: 'history', label: 'History', count: s.history.length },
      ]}
      head={
        <div className="screen-head stl-head">
          <div>
            <h1>{s.description}</h1>
            <span>
              {s.customer} · <Link href={`/sales/invoices/${s.documentId}`}>{s.invoice}</Link> of {day(s.issueDate)} · {span(s)} · {s.method === 'by_day' ? 'by days' : 'equal months'}
            </span>
          </div>
          <Badge tone={state.tone}>{state.label}</Badge>
          <strong>{formatLKR2(s.left / 100)} still to earn</strong>
        </div>
      }
      panels={{
        months: (
          <section className="ux-card" aria-label="Months">
            <PagedTable
              className="table stl-table"
              head={
                <tr>
                  <th>Month</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              }
              rows={months.map((m) => (
                <tr key={m.month}>
                  <td>{monthLabel(m.month, 'long')}</td>
                  <td className="num">{formatLKR2(m.amount / 100)}</td>
                  <td>{m.released ? <Badge tone="success">Released</Badge> : m.amount ? <Badge tone="neutral">To release</Badge> : <Badge tone="neutral">Credited</Badge>}</td>
                </tr>
              ))}
            />
          </section>
        ),
        history: (
          <section className="ux-card" aria-label="History">
            <PagedTable
              className="table stl-table"
              head={
                <tr>
                  <th>What</th>
                  <th>Posted in</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                </tr>
              }
              rows={s.history.map((h) => (
                <tr key={h.id}>
                  <td>{h.kind === 'credit' ? `Credit note ${h.creditNote ?? ''}` : `Released for ${monthLabel(h.month, 'long')}`}</td>
                  <td>{monthLabel(h.runMonth)}</td>
                  <td className="num">{formatLKR2(h.amount / 100)}</td>
                  <td>{h.live ? <Badge tone="success">Posted</Badge> : <Badge tone="neutral">Undone</Badge>}</td>
                </tr>
              ))}
            />
          </section>
        ),
      }}
    />
  );
}
