'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FOREIGN_CURRENCIES, rateProblem, revaluationGain, toLkr } from '@bookone/accounting';
import { revalueMonth, saveExchangeRate, saveForeignCurrencySettings } from '@/app/actions/foreign-currency';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { foreignMoney as money } from '@/lib/document-currency';
import { monthLabel } from '@/components/sales/deferred-revenue-screen';
import { day } from '@/components/support/use-write';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import type { FxSettings, GainLine, MonthView, OpenLine, Rate } from '@/lib/foreign-currency';
import { sourceDocumentHref } from '@/lib/source-document';
import { useOperationKey } from '@/lib/use-operation-key';

type Go = (work: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) => Promise<void>;
type Rates = Record<string, Rate>;
type Props = { settings: FxSettings; open: OpenLine[]; rates: Rate[]; last: Rates; view: MonthView; closing: Rates; due: boolean; gains: GainLine[]; today: string; lastDay: string; months: string[]; canWrite: boolean };

const lkr = (cents: number) => formatLKR2(cents / 100);
const signed = (cents: number) => (cents === 0 ? '—' : `${cents > 0 ? '+' : '−'} ${lkr(Math.abs(cents))}`);
const tone = (cents: number) => (cents < 0 ? 'num fx-loss' : 'num');
const Doc = ({ type, id, children }: { type: string; id: string; children: React.ReactNode }) => {
  const href = sourceDocumentHref(type, id);
  return href ? <Link href={href}>{children}</Link> : <>{children}</>;
};

/** Accounting → Foreign currency (docs/FOREIGN_CURRENCY_DESIGN.md section 6). */
export function ForeignCurrencyScreen({ settings, open, rates, last, view, closing, due, gains, today, lastDay, months, canWrite }: Props) {
  const router = useRouter();
  const [operationKey, renewKey] = useOperationKey();
  const go: Go = (work) =>
    withFormPending(async () => {
      const r = await work();
      renewKey();
      pushStatusToast(r.ok ? { kind: 'success', message: r.message } : { kind: 'error', message: r.error });
      if (r.ok) router.refresh();
    });
  const unused = !settings.on && !open.length && !gains.length;
  return (
    <ScreenTabs
      label="Foreign currency"
      initial={unused ? 'settings' : 'open'}
      tabs={[
        { id: 'open', label: 'Open' },
        { id: 'month', label: 'Month end', count: due ? 1 : 0, tone: 'warning' },
        { id: 'gains', label: 'Gains and losses' },
        { id: 'rates', label: 'Rates' },
        { id: 'settings', label: 'Settings' },
      ]}
      panels={{
        open: <Open open={open} last={last} on={settings.on} />,
        month: <MonthEnd view={view} closing={closing} lastDay={lastDay} months={months} canWrite={canWrite} go={go} operationKey={operationKey} choose={(m) => router.push(`/foreign-currency?month=${m}#month`)} />,
        gains: <Gains gains={gains} />,
        rates: <RatesTab rates={rates} today={today} canWrite={canWrite} go={go} />,
        settings: <Settings settings={settings} canWrite={canWrite} go={go} />,
      }}
    />
  );
}

function Open({ open, last, on }: { open: OpenLine[]; last: Rates; on: boolean }) {
  if (!open.length)
    return (
      <div className="ux-card ux-empty">
        <h2>Nothing open in another currency</h2>
        <p>{on ? 'Choose the currency on a sales invoice, a purchase or an import purchase. What is unpaid is listed here.' : 'Switch foreign currency on under Settings. Invoices and bills then get a Currency field.'}</p>
      </div>
    );
  const sides = [
    { side: 'receivable', title: 'Customers owe' },
    { side: 'payable', title: 'You owe suppliers' },
  ] as const;
  return (
    <div className="stl-sum">
      {sides.map(({ side, title }) => {
        const lines = open.filter((l) => l.side === side);
        if (!lines.length) return null;
        const totals = [...new Set(lines.map((l) => l.currency))].map((c) => money(c, lines.filter((l) => l.currency === c).reduce((t, l) => t + l.foreign, 0) / 100));
        return (
          <section key={side} className="ux-card" aria-label={title}>
            <header className="ux-card-head">
              <h2>{title}</h2>
              <span>{totals.join(' · ')}</span>
            </header>
            <PagedTable
              className="table stl-table"
              head={
                <tr>
                  <th>{side === 'receivable' ? 'Customer' : 'Supplier'}</th>
                  <th>Date</th>
                  <th className="num">Open</th>
                  <th className="num">Rate</th>
                  <th className="num">In the books</th>
                  <th className="num">At the last rate</th>
                </tr>
              }
              rows={lines.map((l) => (
                <tr key={l.documentId}>
                  <td>
                    <Doc type={l.documentType} id={l.documentId}>
                      {l.number}
                    </Doc>
                    <div className="pay-sub">{l.party}</div>
                  </td>
                  <td>{day(l.date)}</td>
                  <td className="num">{money(l.currency, l.foreign / 100)}</td>
                  <td className="num">{l.rate}</td>
                  <td className="num">{lkr(l.carrying)}</td>
                  <td className="num">{last[l.currency] ? lkr(toLkr(l.foreign, last[l.currency]!.rate)) : '—'}</td>
                </tr>
              ))}
            />
          </section>
        );
      })}
    </div>
  );
}

function MonthEnd({ view, closing, lastDay, months, canWrite, go, operationKey, choose }: { view: MonthView; closing: Rates; lastDay: string; months: string[]; canWrite: boolean; go: Go; operationKey: string; choose: (m: string) => void }) {
  const currencies = [...new Set([...view.lines, ...view.gone].map((l) => l.currency))].sort();
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(currencies.map((c) => [c, view.runs.find((r) => r.currency === c)?.rate ?? (closing[c]?.date === lastDay ? closing[c]!.rate : '')])));
  const name = monthLabel(view.month, 'long');
  const ok = (c: string) => Boolean(typed[c]) && !rateProblem(typed[c]!);
  const differences = view.lines.map((l) => (ok(l.currency) ? revaluationGain(l.side, l, typed[l.currency]!) : null));
  const total = differences.some((d) => d === null) ? null : differences.reduce<number>((t, d) => t + d!, 0);
  const valued = view.lines.length > 0 && view.lines.every((l) => l.current) && !view.gone.length;

  async function post() {
    const missing = currencies.find((c) => !ok(c));
    if (missing) return pushStatusToast({ kind: 'error', message: `Enter the closing rate of ${missing}.` });
    if (await askConfirm({ title: `Value ${name}?`, message: `${total ? `An exchange ${total > 0 ? 'gain' : 'loss'} of ${lkr(Math.abs(total))}` : 'The exchange difference'} is posted on ${day(lastDay)} and taken back on the next day.`, confirmLabel: 'Post' }))
      await go(() => revalueMonth({ month: view.month, rates: typed, operationKey }));
  }

  return (
    <div className="stl-sum">
      <section className="ux-card" aria-label="Month end">
        <header className="ux-card-head">
          <h2>{name}</h2>
          {valued ? <Badge tone="success">Valued</Badge> : null}
        </header>
        <div className="stl-filters">
          <SelectField id="fx-month" label="Month" value={view.month} onChange={choose} options={[...new Set([view.month, ...months])].map((m) => ({ value: m, label: monthLabel(m, 'long') }))} />
          {currencies.map((c) => (
            <TextField
              key={c}
              id={`fx-close-${c}`}
              label={`Closing rate, LKR for 1 ${c}`}
              inputMode="decimal"
              value={typed[c] ?? ''}
              onChange={(e) => setTyped((t) => ({ ...t, [c]: e.target.value }))}
              placeholder={closing[c] ? `${closing[c]!.rate} on ${day(closing[c]!.date)}` : '302.50'}
              disabled={!canWrite}
            />
          ))}
        </div>
        {view.lines.length ? (
          <PagedTable
            className="table stl-table"
            head={
              <tr>
                <th>Invoice or bill</th>
                <th className="num">Open</th>
                <th className="num">In the books</th>
                <th className="num">At the closing rate</th>
                <th className="num">Gain or loss</th>
              </tr>
            }
            rows={view.lines.map((l, i) => (
              <tr key={l.documentId}>
                <td>
                  <Doc type={l.documentType} id={l.documentId}>
                    {l.number}
                  </Doc>
                  <div className="pay-sub">{l.party}</div>
                </td>
                <td className="num">{money(l.currency, l.foreign / 100)}</td>
                <td className="num">{lkr(l.carrying)}</td>
                <td className="num">{ok(l.currency) ? lkr(toLkr(l.foreign, typed[l.currency]!)) : '—'}</td>
                <td className={tone(differences[i] ?? 0)}>{signed(differences[i] ?? 0)}</td>
              </tr>
            ))}
          />
        ) : (
          <div className="ux-empty">
            <h2>Nothing was open</h2>
            <p>No invoice or bill in another currency was unpaid at the end of {name}.</p>
          </div>
        )}
        {canWrite && view.ended && currencies.length ? (
          <div className="ux-card-foot">
            <strong>{total === null ? '' : `Difference ${signed(total)}`}</strong>
            <Button variant="primary" type="button" onClick={() => void post()}>
              {view.runs.length ? 'Value again' : `Value ${monthLabel(view.month)}`}
            </Button>
          </div>
        ) : null}
      </section>
      {view.runs.length ? (
        <section className="ux-card" aria-label="Posted">
          <header className="ux-card-head">
            <h2>Posted</h2>
            <span>Each entry is taken back on the next day</span>
          </header>
          <PagedTable
            className="table stl-table"
            head={
              <tr>
                <th>Currency</th>
                <th className="num">Rate</th>
                <th className="num">Gain or loss</th>
                <th>Posted on</th>
              </tr>
            }
            rows={view.runs.map((r, i) => (
              <tr key={`${r.currency}-${i}`}>
                <td>{r.currency}</td>
                <td className="num">{r.rate}</td>
                <td className={tone(r.gain)}>{signed(r.gain)}</td>
                <td>{day(r.on)}</td>
              </tr>
            ))}
          />
        </section>
      ) : null}
    </div>
  );
}

function Gains({ gains }: { gains: GainLine[] }) {
  if (!gains.length)
    return (
      <div className="ux-card ux-empty">
        <h2>No payments in another currency yet</h2>
        <p>When a foreign invoice or bill is paid at another rate, the difference is listed here.</p>
      </div>
    );
  return (
    <section className="ux-card" aria-label="Gains and losses">
      <header className="ux-card-head">
        <h2>On payments</h2>
        <span>Total {signed(gains.reduce((t, g) => t + g.gain, 0))}</span>
      </header>
      <PagedTable
        className="table stl-table"
        head={
          <tr>
            <th>Paid on</th>
            <th>Invoice or bill</th>
            <th className="num">Paid</th>
            <th className="num">Rate then → now</th>
            <th className="num">LKR moved</th>
            <th className="num">Gain or loss</th>
          </tr>
        }
        rows={gains.map((g) => (
          <tr key={g.id}>
            <td>{day(g.date)}</td>
            <td>
              <Doc type={g.documentType} id={g.documentId}>
                {g.document}
              </Doc>
              <div className="pay-sub">{g.party}</div>
            </td>
            <td className="num">{money(g.currency, g.foreign / 100)}</td>
            <td className="num">
              {g.invoiceRate} → {g.rate}
            </td>
            <td className="num">{lkr(g.cash)}</td>
            <td className={tone(g.gain)}>{signed(g.gain)}</td>
          </tr>
        ))}
      />
    </section>
  );
}

function RatesTab({ rates, today, canWrite, go }: { rates: Rate[]; today: string; canWrite: boolean; go: Go }) {
  const [currency, setCurrency] = useState(rates[0]?.currency ?? 'USD');
  const [date, setDate] = useState(today);
  const [rate, setRate] = useState('');
  return (
    <section className="ux-card" aria-label="Rates">
      {canWrite ? (
        <form
          className="stl-filters"
          onSubmit={(e) => {
            e.preventDefault();
            void go(() => saveExchangeRate({ currency, date, rate })).then(() => setRate(''));
          }}
        >
          <SelectField id="fx-rate-currency" label="Currency" value={currency} onChange={setCurrency} options={FOREIGN_CURRENCIES.map((c) => ({ value: c, label: c }))} />
          <DateField id="fx-rate-date" label="Date" value={date} onChange={setDate} required />
          <TextField id="fx-rate" label={`LKR for 1 ${currency}`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={currency === 'USD' ? '302.50' : '0.00'} required />
          <Button variant="primary" type="submit">
            Save rate
          </Button>
        </form>
      ) : null}
      {rates.length ? (
        <PagedTable
          className="table stl-table"
          head={
            <tr>
              <th>Date</th>
              <th>Currency</th>
              <th className="num">LKR for 1</th>
            </tr>
          }
          rows={rates.map((r) => (
            <tr key={`${r.currency}${r.date}`}>
              <td>{day(r.date)}</td>
              <td>{r.currency}</td>
              <td className="num">{r.rate}</td>
            </tr>
          ))}
        />
      ) : (
        <div className="ux-empty">
          <h2>No rates yet</h2>
          <p>The rate of each invoice and payment is also kept here, and fills in the next one.</p>
        </div>
      )}
    </section>
  );
}

function Settings({ settings, canWrite, go }: { settings: FxSettings; canWrite: boolean; go: Go }) {
  const [on, setOn] = useState(settings.on);
  const [revalue, setRevalue] = useState(settings.revalue);
  return (
    <form
      className="ux-card"
      onSubmit={(e) => {
        e.preventDefault();
        void go(() => saveForeignCurrencySettings({ on, revalue }));
      }}
    >
      <header className="ux-card-head">
        <h2>Foreign currency</h2>
        <span>The books stay in LKR</span>
      </header>
      <div className="ux-card-body fx-settings">
        <label className="set-switch-label" htmlFor="fx-on">
          <span className="ux-switch">
            <input id="fx-on" type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={!canWrite} />
            <span aria-hidden />
          </span>
          Invoice customers or buy in another currency
        </label>
        <SelectField
          id="fx-revalue"
          label="Value what is unpaid"
          value={revalue}
          onChange={(v) => setRevalue(v === 'yearly' ? 'yearly' : 'monthly')}
          options={[
            { value: 'monthly', label: 'Every month end' },
            { value: 'yearly', label: 'Only at the financial year end' },
          ]}
          disabled={!on || !canWrite}
        />
      </div>
      {canWrite ? (
        <div className="ux-card-foot">
          <Button variant="primary" type="submit" disabled={on === settings.on && revalue === settings.revalue}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
