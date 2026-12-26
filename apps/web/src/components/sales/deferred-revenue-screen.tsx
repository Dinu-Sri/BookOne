'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { releaseRevenue, undoRelease } from '@/app/actions/deferred-revenue';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { day } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import type { ReleaseRun, ReleaseView, Schedule, ScheduleState } from '@/lib/deferred-revenue';
import { useOperationKey } from '@/lib/use-operation-key';

export const monthLabel = (m: string, style: 'long' | 'short' = 'short') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: style, year: 'numeric', timeZone: 'UTC' });
export const SCHEDULE_STATE: Record<ScheduleState, { label: string; tone: 'success' | 'warning' | 'neutral' | 'info' }> = {
  earning: { label: 'Earning', tone: 'info' },
  earned: { label: 'Earned', tone: 'success' },
  cancelled: { label: 'Credited', tone: 'neutral' },
  reversed: { label: 'Invoice undone', tone: 'neutral' },
};
const lastMonth = (s: Pick<Schedule, 'firstMonth' | 'months'>) => {
  const n = Number(s.firstMonth.slice(0, 4)) * 12 + Number(s.firstMonth.slice(5)) - 1 + s.months - 1;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};
export const span = (s: Pick<Schedule, 'firstMonth' | 'months'>) => `${monthLabel(s.firstMonth)} – ${monthLabel(lastMonth(s))}`;

/** Sales → Deferred revenue: the next month to release, every schedule, and how it is posted. */
export function DeferredRevenueScreen({ all, next, runs, release, canWrite }: { all: Schedule[]; next: ReleaseView; runs: ReleaseRun[]; release: 'button' | 'auto'; canWrite: boolean }) {
  const router = useRouter();
  const [operationKey, renewKey] = useOperationKey();
  const left = all.reduce((t, s) => t + s.left, 0);
  const go = (work: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) =>
    withFormPending(async () => {
      const r = await work();
      renewKey();
      pushStatusToast(r.ok ? { kind: 'success', message: r.message } : { kind: 'error', message: r.error });
      if (r.ok) router.refresh();
    });

  async function post() {
    if (!next.month) return;
    const name = monthLabel(next.month, 'long');
    if (await askConfirm({ title: `Release revenue for ${name}?`, message: `LKR ${formatLKR2(next.total / 100).replace(/^LKR\s*/, '')} moves from deferred revenue to income, dated the last day of ${name}.`, confirmLabel: 'Release revenue' }))
      await go(() => releaseRevenue({ month: next.month!, operationKey }));
  }
  async function undo(run: ReleaseRun) {
    const reason = await askText({ title: `Undo the release for ${monthLabel(run.month, 'long')}?`, message: 'BookOne posts the opposite entry on the same day. You can then release the month again.', label: 'Reason', confirmLabel: 'Undo release', tone: 'danger' });
    if (reason?.trim()) await go(() => undoRelease({ transactionId: run.transactionId, reason, operationKey }));
  }

  return (
    <ScreenTabs
      label="Deferred revenue"
      tabs={[
        { id: 'release', label: 'Release', count: next.ready ? next.lines.length : 0, tone: 'warning' },
        { id: 'schedules', label: 'Schedules' },
        { id: 'posts', label: 'What it posts' },
      ]}
      actions={
        canWrite && next.ready && next.month ? (
          <Button variant="primary" type="button" onClick={() => void post()}>
            Release {monthLabel(next.month)}
          </Button>
        ) : null
      }
      head={
        all.length ? (
          <div className="screen-head">
            <strong>{formatLKR2(left / 100)} still to earn</strong>
            <p>
              {next.month ? `Next release: ${monthLabel(next.month, 'long')}${next.ready ? '' : ', when the month ends'}.` : 'Everything is earned.'}
              {release === 'auto' ? ' BookOne releases each month by itself.' : ''}
            </p>
          </div>
        ) : null
      }
      panels={{
        release: <Release next={next} runs={runs} empty={!all.length} canWrite={canWrite} undo={undo} />,
        schedules: <Schedules all={all} />,
        posts: <WhatItPosts />,
      }}
    />
  );
}

function Release({ next, runs, empty, canWrite, undo }: { next: ReleaseView; runs: ReleaseRun[]; empty: boolean; canWrite: boolean; undo: (r: ReleaseRun) => Promise<void> }) {
  if (empty)
    return (
      <div className="ux-card ux-empty">
        <h2>Nothing billed up front yet</h2>
        <p>On a sales invoice, open Income earned over time and choose the months of a service, such as a year of support. BookOne then earns it month by month.</p>
      </div>
    );
  return (
    <div className="stl-sum">
      {next.month ? (
        <section className="ux-card" aria-label="Next release">
          <header className="ux-card-head">
            <h2>{monthLabel(next.month, 'long')}</h2>
            <span>
              {formatLKR2(next.total / 100)} · {next.lines.length} {next.lines.length === 1 ? 'line' : 'lines'}
            </span>
          </header>
          <PagedTable
            className="table stl-table"
            head={
              <tr>
                <th>Customer</th>
                <th>Invoice</th>
                <th>Month earned</th>
                <th>Income account</th>
                <th className="num">Amount</th>
              </tr>
            }
            rows={next.lines.map((l) => (
              <tr key={`${l.scheduleId}${l.month}`}>
                <td>{l.customer}</td>
                <td>
                  <Link href={`/sales/deferred-revenue/${l.scheduleId}`}>{l.invoice}</Link>
                  <div className="pay-sub">{l.description}</div>
                </td>
                <td>{monthLabel(l.month)}</td>
                <td>{l.income}</td>
                <td className="num">{formatLKR2(l.amount / 100)}</td>
              </tr>
            ))}
          />
        </section>
      ) : null}
      {runs.length ? (
        <section className="ux-card" aria-label="Released months">
          <header className="ux-card-head">
            <h2>Released</h2>
          </header>
          <PagedTable
            className="table stl-table"
            head={
              <tr>
                <th>Month</th>
                <th className="num">Lines</th>
                <th className="num">Amount</th>
                <th>Released on</th>
                <th>
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            }
            rows={runs.map((r) => (
              <tr key={r.transactionId}>
                <td>{monthLabel(r.month)}</td>
                <td className="num">{r.lines}</td>
                <td className="num">{formatLKR2(r.amount / 100)}</td>
                <td>{day(r.postedOn)}</td>
                <td className="stl-row-actions">
                  {r.undone ? <Badge tone="neutral">Undone</Badge> : null}
                  {canWrite && r.canUndo ? (
                    <Button variant="ghost" type="button" onClick={() => void undo(r)}>
                      Undo
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          />
        </section>
      ) : null}
    </div>
  );
}

function Schedules({ all }: { all: Schedule[] }) {
  const [state, setState] = useState('');
  const [find, setFind] = useState('');
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return all.filter((s) => (!state || s.state === state) && (!q || `${s.customer} ${s.invoice} ${s.description}`.toLowerCase().includes(q)));
  }, [all, state, find]);
  return (
    <section className="ux-card" aria-label="Schedules">
      <div className="stl-filters">
        <TextField id="dr-find" label="Search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Customer, invoice or service" />
        <SelectField id="dr-state" label="Status" value={state} onChange={setState} options={[{ value: '', label: 'All' }, ...Object.entries(SCHEDULE_STATE).map(([value, s]) => ({ value, label: s.label }))]} />
      </div>
      <PagedTable
        key={`${state}|${find}`}
        empty={all.length ? 'Nothing matches. Clear the search or the status.' : 'No schedules yet.'}
        className="table stl-table"
        head={
          <tr>
            <th>Customer</th>
            <th>Invoice</th>
            <th>Months</th>
            <th className="num">Billed</th>
            <th className="num">Still to earn</th>
            <th>Status</th>
          </tr>
        }
        rows={shown.map((s) => (
          <tr key={s.id}>
            <td>{s.customer}</td>
            <td>
              <Link href={`/sales/deferred-revenue/${s.id}`}>{s.invoice}</Link>
              <div className="pay-sub">{s.description}</div>
            </td>
            <td>{span(s)}</td>
            <td className="num">{formatLKR2(s.amount / 100)}</td>
            <td className="num">{formatLKR2(s.left / 100)}</td>
            <td>
              <Badge tone={SCHEDULE_STATE[s.state].tone}>{SCHEDULE_STATE[s.state].label}</Badge>
            </td>
          </tr>
        ))}
      />
    </section>
  );
}

const POSTS = [
  ['Invoice for a year, LKR 360,000 + VAT', 'Accounts receivable 424,800', 'Deferred revenue 360,000 · Output VAT 64,800'],
  ['Each month end', 'Deferred revenue 30,000', 'Income 30,000'],
  ['Credit note for the months not earned', 'Deferred revenue 270,000 · Output VAT 48,600', 'Accounts receivable 318,600'],
];

function WhatItPosts() {
  return (
    <section className="ux-card" aria-label="What it posts">
      <header className="ux-card-head">
        <h2>What it posts</h2>
        <span>Income is earned as the service is given</span>
      </header>
      <div className="table-wrap">
        <table className="table stl-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Debit</th>
              <th>Credit</th>
            </tr>
          </thead>
          <tbody>
            {POSTS.map(([when, debit, credit]) => (
              <tr key={when}>
                <td>{when}</td>
                <td>{debit}</td>
                <td>{credit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ux-card-body party-hint">VAT is due with the invoice, whatever the months are.</p>
    </section>
  );
}
