'use client';

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { noteWarningAction, resetServerLimitAction, saveServerEmailsAction, saveServerLimitAction, testServerEmailAction } from '@/app/actions/server-monitor';
import { LineChart, type Series } from '@/components/server/line-chart';
import { dayTime, useSupportWrite } from '@/components/support/use-write';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { UNIT, allSaid, clock, ms, shown, type CheckResult, type State } from '@/lib/server-checks';
import type { ServerValues } from '@/lib/server-measure';
import type { LimitRow, Period, Point, RouteRow, ServerPage, WarningRow } from '@/lib/server-status';

/** Control Room → Server (docs/SERVER_MONITORING_DESIGN.md): is it fast, is it full, what does it mean and what to do. */
const STATE: Record<State, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  good: { label: 'Good', tone: 'success' },
  watch: { label: 'Watch', tone: 'warning' },
  act: { label: 'Act now', tone: 'danger' },
  unknown: { label: 'Not enough data', tone: 'neutral' },
};
const PERIOD: Record<Period, string> = { hour: 'Last hour', day: 'Last 24 hours', week: 'Last 7 days', month: 'Last 30 days', year: 'Last 12 months' };
const VIEW = { all: 'All requests', page: 'Opening pages', save: 'Saving', api: 'API' } as const;
type View = keyof typeof VIEW;
const BLUE = 'var(--brand)';

const moment = (at: number, period: Period) =>
  period === 'hour' || period === 'day'
    ? clock(at)
    : new Date(at * 60_000).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short', ...(period === 'week' ? { hour: '2-digit', minute: '2-digit' } : period === 'year' ? { year: 'numeric' } : {}) });
const rate = (v: number) => (v === 0 ? '0' : v < 0.1 ? '<0.1' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
const percent = (v: number) => (v > 0 && v < 0.1 ? '<0.1%' : `${v < 10 ? Math.round(v * 10) / 10 : Math.round(v)}%`);
const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const whole = (v: number) => v.toLocaleString('en-US');

export function ServerScreen({ data, tab }: { data: ServerPage; tab?: string }) {
  const router = useRouter();
  // Only while somebody looks at it: a forgotten tab asks for nothing.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, 60_000);
    return () => clearInterval(timer);
  }, [router]);
  const bad = data.checks.filter((c) => c.state === 'watch' || c.state === 'act');
  const open = data.warnings.filter((w) => !w.endedAt).length;
  return (
    <ScreenTabs
      label="Server"
      initial={tab}
      head={<Answer data={data} />}
      tabs={[
        { id: 'checks', label: 'Checks', count: bad.length || undefined, tone: bad.some((c) => c.state === 'act') ? 'danger' : bad.length ? 'warning' : undefined },
        { id: 'traffic', label: 'Traffic' },
        { id: 'pages', label: 'Slowest pages' },
        { id: 'server', label: 'Server' },
        { id: 'warnings', label: 'Warnings', count: open || undefined, tone: open ? 'warning' : undefined },
        { id: 'settings', label: 'Settings' },
      ]}
      panels={{
        checks: <Checks data={data} />,
        traffic: <Traffic data={data} />,
        pages: <SlowPages data={data} />,
        server: <ServerNow data={data} />,
        warnings: <Warnings rows={data.warnings} />,
        settings: <Settings data={data} />,
      }}
    />
  );
}

function Answer({ data }: { data: ServerPage }) {
  const { verdict: v, measuredAt } = data;
  return (
    <div className={`srv-answer is-${v.tone}`} role="status" aria-label="Do I need to scale?">
      <Badge tone={v.tone}>{v.word}</Badge>
      <p>{v.text}</p>
      <span>{measuredAt === null ? 'No measurement yet' : `Measured at ${clock(measuredAt)}`}</span>
    </div>
  );
}

function PeriodField({ period, tab, long = true }: { period: Period; tab: string; long?: boolean }) {
  const router = useRouter();
  return (
    <SelectField
      id={`srv-period-${tab}`}
      label="Period"
      value={period}
      onChange={(v) => router.push(`/control-room/server?period=${v}#${tab}`, { scroll: false })}
      options={Object.entries(PERIOD).filter(([k]) => long || k !== 'year').map(([value, label]) => ({ value, label }))}
    />
  );
}

// ---------- Checks ----------

const ORDER: Record<State, number> = { act: 0, watch: 1, good: 2, unknown: 3 };

function Checks({ data }: { data: ServerPage }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => [...data.checks].sort((a, b) => ORDER[a.state] - ORDER[b.state]), [data.checks]);
  return (
    <section className="ux-card" aria-label="Checks">
      <table className="table srv-checks">
        <thead>
          <tr>
            <th>Check</th>
            <th>Now</th>
            <th>Status</th>
            <th>What it likely means</th>
            <th>What to do</th>
            <th>
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <Fragment key={c.id}>
              <tr>
                <td>
                  <strong>{c.name}</strong>
                </td>
                <td data-label="Now">
                  <span className="srv-now">{c.now}</span>
                  <small className="muted-line">{c.limit}</small>
                </td>
                <td data-label="Status">
                  <Badge tone={STATE[c.state].tone}>{c.state === 'unknown' && c.now === 'Not measured' ? 'Not measured' : STATE[c.state].label}</Badge>
                </td>
                <td data-label="What it likely means">{c.means}</td>
                <td data-label="What to do">{c.todo}</td>
                <td>
                  <Button variant="secondary" type="button" aria-expanded={open === c.id} aria-label={`Details of ${c.name}`} onClick={() => setOpen(open === c.id ? null : c.id)}>
                    {open === c.id ? 'Close' : 'Details'}
                  </Button>
                </td>
              </tr>
              {open === c.id ? (
                <tr className="srv-details">
                  <td colSpan={6}>
                    <Details c={c} data={data} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Details({ c, data }: { c: CheckResult; data: ServerPage }) {
  const has = c.series.some((v) => v !== null);
  const last = data.measuredAt ?? data.now;
  const limit = data.limits.find((l) => l.id === c.id);
  return (
    <div className="srv-detail-grid">
      <div>
        <h3>Last 24 hours</h3>
        {has ? (
          <LineChart
            label={`${c.name}, last 24 hours`}
            times={c.series.map((_, i) => clock(last - (c.series.length - 1 - i) * 10))}
            series={[{ name: c.name, color: BLUE, values: c.series }]}
            format={(v) => (c.id === 'rps' ? rate(v) : shown(c.id, v))}
            limits={limit ? [{ value: limit.watch, text: 'Watch' }, { value: limit.act, text: 'Act now' }] : []}
          />
        ) : (
          <p className="muted-line">There is no chart for this check, or nothing was measured yet.</p>
        )}
        {limit ? <p className="muted-line">{c.lastOver === null ? 'Never above its limit in the last 24 hours.' : `Last above its limit at ${clock(c.lastOver)}.`}</p> : null}
      </div>
      <div>
        <h3>What each state means</h3>
        <dl className="srv-said">
          {allSaid(c.id).map((s) => (
            <div key={s.state}>
              <dt>{s.state}</dt>
              <dd>
                {s.means} <strong>{s.todo}</strong>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

// ---------- Traffic ----------

/** One hue from light to dark: the three times are steps of the same thing. */
const TIMES = [
  { key: 'p50', name: 'Typical (p50)', color: '#7fb6e6' },
  { key: 'p95', name: 'Slow (p95)', color: '#1677c9' },
  { key: 'p99', name: 'Slowest 1% (p99)', color: '#083a67' },
] as const;

function Figure({ label, value, small }: { label: string; value: string; small?: string }) {
  return (
    <div className="srv-figure">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{small ?? ' '}</small>
    </div>
  );
}

/** Which step of the time line a new version belongs to. */
function markIndexes(data: ServerPage) {
  return data.deployments.flatMap((d) => {
    const index = data.points.findIndex((p) => p.at + data.step > d.at);
    return index < 0 ? [] : [{ index, text: `New version ${d.version}` }];
  });
}

function Traffic({ data }: { data: ServerPage }) {
  const [view, setView] = useState<View>('all');
  const t = data.totals[view];
  const times = data.points.map((p) => moment(p.at, data.period));
  const marks = useMemo(() => markIndexes(data), [data]);
  const line = (pick: (p: Point) => number | null): (number | null)[] => data.points.map(pick);
  return (
    <div className="stack srv-pane" style={{ gap: 16 }}>
      <div className="srv-filters">
        <PeriodField period={data.period} tab="traffic" />
        <SelectField id="srv-view" label="Requests" value={view} onChange={(v) => setView(v as View)} options={Object.entries(VIEW).map(([value, label]) => ({ value, label }))} />
      </div>
      <div className="srv-figures">
        <Figure label="Requests per second" value={rate(t.rps)} small={`Busiest ${data.period === 'hour' || data.period === 'day' ? 'minute' : 'hour'}: ${rate(t.busiest)}`} />
        <Figure label="Typical time" value={t.p50 === null ? '—' : `about ${ms(t.p50)}`} small={`${whole(t.n)} requests`} />
        <Figure label="Slowest 1%" value={t.p99 === null ? '—' : `about ${ms(t.p99)}`} small="and slower" />
        <Figure label="Failed" value={t.n ? percent((100 * t.failed) / t.n) : '—'} small={`${whole(t.failed)} failed, ${whole(t.left)} left early`} />
      </div>
      {data.points.length === 0 ? (
        <div className="ux-card ux-empty">
          <h2>Nothing measured in this period</h2>
          <p>BookOne writes its first numbers a minute after it starts.</p>
        </div>
      ) : (
        <>
          <section className="ux-card" aria-label="Requests per second">
            <div className="ux-card-head">
              <h2>Requests per second</h2>
              {marks.length ? <span>Dashed lines: a new version</span> : null}
            </div>
            <div className="ux-card-body">
              <LineChart label="Requests per second" times={times} marks={marks} format={rate} series={[{ name: 'Requests per second', color: BLUE, values: line((p) => p.speed[view].n / (60 * data.step)) }]} />
            </div>
          </section>
          <section className="ux-card" aria-label="Time for an answer">
            <div className="ux-card-head">
              <h2>Time for an answer</h2>
            </div>
            <div className="ux-card-body">
              <LineChart label="Time for an answer" times={times} marks={marks} height={200} format={ms} series={TIMES.map((x) => ({ name: x.name, color: x.color, values: line((p) => p.speed[view][x.key]) }))} />
            </div>
          </section>
          <details className="ux-disclosure">
            <summary>The numbers behind the charts</summary>
            <PagedTable
              startAt={data.points.length - 1}
              head={
                <tr>
                  <th>Time</th>
                  <th className="th-num">Requests</th>
                  <th className="th-num">Typical</th>
                  <th className="th-num">Slow</th>
                  <th className="th-num">Slowest 1%</th>
                  <th className="th-num">Failed</th>
                </tr>
              }
              rows={data.points.map((p) => {
                const s = p.speed[view];
                return (
                  <tr key={p.at}>
                    <td>{moment(p.at, data.period)}</td>
                    <td className="td-num">{whole(s.n)}</td>
                    <td className="td-num">{s.p50 === null ? '—' : ms(s.p50)}</td>
                    <td className="td-num">{s.p95 === null ? '—' : ms(s.p95)}</td>
                    <td className="td-num">{s.p99 === null ? '—' : ms(s.p99)}</td>
                    <td className="td-num">{whole(s.failed)}</td>
                  </tr>
                );
              })}
            />
          </details>
        </>
      )}
      <p className="muted-line">
        Not in these times: {whole(data.aside.file)} page files, {whole(data.aside.ahead)} pages loaded ahead, and {whole(data.aside.long.n)} long tasks (AI answers, backups and exports
        {data.aside.long.p50 === null ? '' : `, typically ${ms(data.aside.long.p50)}`}).
      </p>
    </div>
  );
}

// ---------- Slowest pages ----------

const KIND: Record<string, string> = { page: 'Opening', save: 'Saving', api: 'API' };
type SortKey = 'route' | 'requests' | 'p50' | 'p99' | 'failed' | 'share';

function SlowPages({ data }: { data: ServerPage }) {
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'share', down: true });
  const rows = useMemo(() => {
    const by = (r: RouteRow) => (sort.key === 'failed' ? r.failed / r.requests : r[sort.key]);
    return [...data.routes].sort((a, b) => {
      const [x, y] = [by(a), by(b)];
      const d = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
      return sort.down ? -d : d;
    });
  }, [data.routes, sort]);
  const head = (key: SortKey, label: string) => {
    const on = sort.key === key;
    const Icon = !on ? ArrowUpDown : sort.down ? ArrowDown : ArrowUp;
    return (
      <th className={key === 'route' ? undefined : 'th-num'} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}>
        <button type="button" className={`th-sort-btn${key === 'route' ? '' : ' th-sort-btn-end'}`} onClick={() => setSort({ key, down: on ? !sort.down : key !== 'route' })}>
          {label}
          <Icon size={13} className={`th-sort-icon${on ? ' active' : ''}`} aria-hidden />
        </button>
      </th>
    );
  };
  return (
    <div className="stack srv-pane" style={{ gap: 16 }}>
      <div className="srv-filters">
        <PeriodField period={data.period} tab="pages" long={data.period === 'year'} />
      </div>
      <section className="ux-card" aria-label="Slowest pages">
        <div className="ux-card-head">
          <h2>Where the time goes</h2>
          <span>The first page gives the most when it is made faster</span>
        </div>
        {rows.length === 0 ? (
          <p className="muted-line service-pad">No request in this period.</p>
        ) : (
          <PagedTable
            key={`${sort.key}${sort.down}`}
            className="table asset-table srv-pages"
            head={
              <tr>
                {head('route', 'Page')}
                {head('share', 'Share of total time')}
                {head('requests', 'Requests')}
                {head('p50', 'Typical time')}
                {head('p99', 'Slowest 1%')}
                {head('failed', 'Failed')}
              </tr>
            }
            rows={rows.map((r) => (
              <tr key={`${r.route} ${r.kind}`}>
                <td className="asset-wrap">
                  <strong className="srv-route">{r.route}</strong>
                  <div className="muted-line">{KIND[r.kind] ?? r.kind}</div>
                </td>
                <td className="td-num">{percent(r.share)}</td>
                <td className="td-num">{whole(r.requests)}</td>
                <td className="td-num">{ms(r.p50)}</td>
                <td className="td-num">{r.requests < 100 ? <span title="Fewer than 100 requests: this is the slowest one">{ms(r.p99)}*</span> : ms(r.p99)}</td>
                <td className="td-num">{r.failed ? percent((100 * r.failed) / r.requests) : '0'}</td>
              </tr>
            ))}
            extra={rows.some((r) => r.requests < 100) ? ' · * fewer than 100 requests, so this is the slowest one' : undefined}
          />
        )}
      </section>
      <p className="muted-line">A page is shown by its pattern, such as /sales/invoices/[id]. BookOne never keeps the real address, the company or the person.</p>
    </div>
  );
}

// ---------- Server ----------

type Tile = { name: string; now: string | null; format: (v: number) => string; pick: (v: ServerValues) => number | undefined; max?: number };

function ServerNow({ data }: { data: ServerPage }) {
  const v = data.latest;
  const has = (x: number | undefined, f: (n: number) => string) => (x === undefined ? null : f(x));
  const tiles: Tile[] = [
    { name: 'BookOne’s processor core', now: has(v.core, percent), format: percent, pick: (x) => x.core },
    { name: 'Waiting for the core', now: has(v.wait, ms), format: ms, pick: (x) => x.wait },
    { name: 'BookOne’s memory', now: has(v.mem, (m) => (v.memMax ? `${size(m)} of ${size(v.memMax)}` : size(m))), format: size, pick: (x) => x.mem },
    { name: 'All processors', now: has(v.cpu, percent), format: percent, pick: (x) => x.cpu, max: 100 },
    { name: 'Memory of the server', now: has(v.ram, percent), format: percent, pick: (x) => x.ram, max: 100 },
    { name: 'Disk', now: has(v.disk, (d) => `${percent(d)}${v.diskFreeMb === undefined ? '' : `, ${size(v.diskFreeMb)} free`}`), format: percent, pick: (x) => x.disk, max: 100 },
    { name: 'Database size', now: has(v.dbMb, size), format: size, pick: (x) => x.dbMb },
    { name: 'Database connections in use', now: has(v.conn, (c) => `${c} of ${v.connMax}`), format: (x) => x.toFixed(x % 1 ? 1 : 0), pick: (x) => x.conn, max: v.connMax },
    { name: 'Wait for a connection', now: has(v.connWait, ms), format: ms, pick: (x) => x.connWait },
    { name: 'Database answer time', now: has(v.db, (d) => (d < 10 ? `${d.toFixed(1)} ms` : ms(d))), format: (d) => (d < 10 ? `${d.toFixed(1)} ms` : ms(d)), pick: (x) => x.db },
  ];
  const times = data.points.map((p) => moment(p.at, data.period));
  return (
    <div className="stack srv-pane" style={{ gap: 16 }}>
      <div className="srv-filters">
        <PeriodField period={data.period} tab="server" />
        <dl className="srv-facts">
          <div><dt>Version</dt><dd>{data.version}</dd></div>
          <div><dt>Running since</dt><dd>{dayTime(data.runningSince)}</dd></div>
          <div><dt>Web copies</dt><dd>{data.copies || '—'}</dd></div>
        </dl>
      </div>
      <div className="srv-tiles">
        {tiles.map((t) => {
          const lines: Series[] = [{ name: 'Highest', color: BLUE, values: data.points.map((p) => t.pick(p.top) ?? null) }];
          return (
            <section key={t.name} className="ux-card srv-tile" aria-label={t.name}>
              <h2>{t.name}</h2>
              <strong>{t.now ?? 'Not measured'}</strong>
              {lines[0]!.values.some((x) => x !== null) ? <LineChart label={`${t.name}, highest values`} times={times} series={lines} format={t.format} height={110} max={t.max} /> : null}
            </section>
          );
        })}
      </div>
      <p className="muted-line">Each chart shows the highest value of each step. The disk is the one BookOne’s container is on.</p>
    </div>
  );
}

// ---------- Warnings ----------

function Warnings({ rows }: { rows: WarningRow[] }) {
  const { write, busy } = useSupportWrite();
  if (!rows.length) {
    return (
      <div className="ux-card ux-empty">
        <h2>No warnings</h2>
        <p>When a check goes above its limit, it is written here with the time, the highest value and what you did about it.</p>
      </div>
    );
  }
  return (
    <section className="ux-card" aria-label="Warnings">
      <PagedTable
        head={
          <tr>
            <th>Check</th>
            <th>From</th>
            <th>Until</th>
            <th className="th-num">Highest</th>
            <th>Version</th>
            <th>Note</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        }
        rows={rows.map((w) => (
          <tr key={w.id}>
            <td className="asset-wrap">
              <strong>{w.name}</strong>
              <div className="muted-line">{w.emailed ? 'Email sent' : 'No email'}</div>
            </td>
            <td className="billing-nowrap">{dayTime(w.startedAt)}</td>
            <td className="billing-nowrap">{w.endedAt ? dayTime(w.endedAt) : <Badge tone={STATE[w.state].tone}>{STATE[w.state].label}</Badge>}</td>
            <td className="td-num billing-nowrap">{w.peak}</td>
            <td className="asset-wrap">{w.version}</td>
            <td className="asset-wrap">{w.note ?? <span className="muted-line">None</span>}</td>
            <td>
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                aria-label={`Note for ${w.name}, ${dayTime(w.startedAt)}`}
                onClick={() => void askText({ title: 'What did you do about it?', label: 'Note', message: 'It helps next time: this list becomes your own record of what worked.', defaultValue: w.note ?? '', confirmLabel: 'Save' }).then((note) => (note === null ? undefined : write(noteWarningAction, { id: w.id, note })))}
              >
                Note
              </Button>
            </td>
          </tr>
        ))}
      />
    </section>
  );
}

// ---------- Settings ----------

function Settings({ data }: { data: ServerPage }) {
  const { write, busy } = useSupportWrite();
  const [emails, setEmails] = useState(data.emails.own.join(', '));
  return (
    <div className="stack srv-pane" style={{ gap: 16 }}>
      <form
        className="ux-card"
        aria-label="Emails"
        onSubmit={(e) => {
          e.preventDefault();
          void write(saveServerEmailsAction, { emails });
        }}
      >
        <div className="ux-card-head">
          <h2>Who gets an email</h2>
          <span>Only for Act now, once a day until it is over</span>
        </div>
        <div className="ux-card-body">
          <TextField id="srv-emails" label="Email addresses" value={emails} onChange={(e) => setEmails(e.target.value)} maxLength={600} help={`Separate them with a comma. Empty: ${data.emails.own.length ? 'the address of the BookOne operator' : data.emails.to.join(', ') || 'nobody, because PLATFORM_ADMIN_EMAIL is empty'}.`} />
          <div className="support-actions">
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(testServerEmailAction, {})}>
              Send a test email
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        </div>
      </form>
      <section className="ux-card" aria-label="Limits">
        <div className="ux-card-head">
          <h2>Limits</h2>
          <span>{Object.keys(data.normal).length ? 'Your own normal is shown beside each' : 'After 14 days your own normal is shown beside each'}</span>
        </div>
        <div className="ux-rows">
          {data.limits.map((l) => (
            <LimitForm key={`${l.id}${l.watch}${l.act}${l.lasts}`} l={l} normal={data.normal[l.id]} busy={busy} write={write} />
          ))}
        </div>
      </section>
    </div>
  );
}

function LimitForm({ l, normal, busy, write }: { l: LimitRow; normal?: string; busy: boolean; write: ReturnType<typeof useSupportWrite>['write'] }) {
  const [v, setV] = useState({ watch: String(l.watch), act: String(l.act), lasts: String(l.lasts) });
  const same = v.watch === String(l.watch) && v.act === String(l.act) && v.lasts === String(l.lasts);
  const unit = UNIT[l.id] || '';
  return (
    <form
      className="ux-row srv-limit-row"
      aria-label={l.name}
      onSubmit={(e) => {
        e.preventDefault();
        void write(saveServerLimitAction, { id: l.id, ...v });
      }}
    >
      <div className="ux-row-text">
        <strong>{l.name}</strong>
        <span>{normal ? `Normal for you: ${normal}. ` : ''}Usual limits: {shown(l.id, l.standard.watch)}, {shown(l.id, l.standard.act)}, {l.standard.lasts} minutes</span>
      </div>
      <div className="srv-limit-fields">
        <TextField id={`srv-${l.id}-watch`} label={`Watch above (${unit})`} inputMode="decimal" value={v.watch} onChange={(e) => setV({ ...v, watch: e.target.value })} maxLength={7} />
        <TextField id={`srv-${l.id}-act`} label={`Act above (${unit})`} inputMode="decimal" value={v.act} onChange={(e) => setV({ ...v, act: e.target.value })} maxLength={7} />
        <TextField id={`srv-${l.id}-lasts`} label="After (minutes)" inputMode="numeric" value={v.lasts} onChange={(e) => setV({ ...v, lasts: e.target.value })} maxLength={3} />
        <Button variant="secondary" type="submit" disabled={busy || same}>
          Save
        </Button>
        <Button variant="secondary" type="button" disabled={busy || !l.changed} onClick={() => void write(resetServerLimitAction, { id: l.id })}>
          Usual
        </Button>
      </div>
    </form>
  );
}
