'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { matchReport, readReport, reportColumns, settlementTotals, type ReportProfile } from '@bookone/accounting';
import { readPayoutReport, savePayoutDraft } from '@/app/actions/settlements';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { day } from '@/components/support/use-write';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { FormBackLink } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import type { OpenItem, Payout, SettlementChannel } from '@/lib/settlements';
import { useOperationKey } from '@/lib/use-operation-key';
import type { AccountChoice } from './payouts-screen';

const money = (raw: string) => Math.round(Number(raw.replace(/,/g, '') || 0) * 100);
const plus = (i: OpenItem) => i.kind === 'charge' || i.kind === 'cod';
const KIND = { charge: '', cod: '', refund: 'Refund', chargeback: 'Chargeback' } as const;
type Report = { name: string; heads: string[]; rows: { row: number; cells: string[] }[] };

/** New payout, or a change of a draft: choose the orders by hand or from the report, enter the fee, and compare with the bank. */
export function PayoutForm({ channel, channels, items, banks, draft, chosen, today }: { channel: SettlementChannel; channels: SettlementChannel[]; items: OpenItem[]; banks: AccountChoice[]; draft: Payout | null; chosen: string[]; today: string }) {
  const router = useRouter();
  const [operationKey, renewKey] = useOperationKey();
  const [reference, setReference] = useState(draft?.reference ?? '');
  const [settledOn, setSettledOn] = useState(draft?.settledOn ?? today);
  const [bankCode, setBankCode] = useState(draft?.bankCode ?? channel.bankCode ?? banks[0]?.code ?? '');
  const [picked, setPicked] = useState<Set<string>>(new Set(chosen));
  const [feeNet, setFeeNet] = useState(draft ? (draft.feeNet / 100).toFixed(2) : '');
  const [feeVat, setFeeVat] = useState(draft?.feeVat ? (draft.feeVat / 100).toFixed(2) : '');
  const [invoice, setInvoice] = useState(draft?.feeInvoiceNumber ?? '');
  const [net, setNet] = useState(draft ? (draft.net / 100).toFixed(2) : '');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [columns, setColumns] = useState<ReportProfile | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const lines = items.filter((i) => picked.has(i.transactionId));
  const totals = settlementTotals({ lines: lines.map((i) => ({ kind: i.kind, reference: i.reference, amount: i.amount, matched: true })), feeNet: money(feeNet), feeVat: money(feeVat) });
  const difference = money(net) - totals.net;
  const shown = items.filter((i) => !q.trim() || `${i.reference} ${i.order ?? ''} ${i.party}`.toLowerCase().includes(q.trim().toLowerCase()));
  const allShown = shown.length > 0 && shown.every((i) => picked.has(i.transactionId));

  const matched = useMemo(() => {
    if (!report || !columns?.reference || !columns.amount) return null;
    const read = readReport(report, columns);
    return { rows: matchReport(read.rows, items), fee: read.rows.reduce((t, r) => t + r.fee, 0) };
  }, [report, columns, items]);
  const problems = matched?.rows.filter((m) => !m.item) ?? [];

  const toggle = (ids: string[], on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });

  async function upload(chosenFile: File | undefined) {
    if (!chosenFile) return;
    setError('');
    const fd = new FormData();
    fd.set('file', chosenFile);
    await withFormPending(async () => {
      const r = await readPayoutReport(fd);
      if (!r.ok) return setError(r.error);
      setReport({ name: chosenFile.name, heads: r.heads, rows: r.rows });
      setColumns(reportColumns(r.heads, channel.importProfile));
    });
    if (file.current) file.current.value = '';
  }

  function takeReport() {
    if (!matched) return;
    setPicked(new Set(matched.rows.flatMap((m) => (m.item ? [m.item.transactionId] : []))));
    if (matched.fee) {
      // A report shows what was kept, VAT included.
      const base = Math.round(matched.fee / (1 + channel.feeVatBp / 10_000));
      setFeeNet((base / 100).toFixed(2));
      setFeeVat(channel.feeVatBp ? ((matched.fee - base) / 100).toFixed(2) : '');
    }
    pushStatusToast({ kind: 'success', message: `${matched.rows.length - problems.length} orders chosen from ${report!.name}.` });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    void withFormPending(async () => {
      const r = await savePayoutDraft({
        id: draft?.id ?? null, version: draft?.version, channelId: channel.id, reference, settledOn, bankCode, feeNet: money(feeNet) / 100, feeVat: money(feeVat) / 100, feeInvoiceNumber: invoice || null, net: money(net) / 100,
        transactionIds: lines.map((i) => i.transactionId), columns: matched ? columns : null, operationKey,
      });
      if (!r.ok) {
        setError(r.error);
        renewKey();
        return;
      }
      router.push(`/ecommerce/payouts/${r.id}`);
      router.refresh();
    });
  }

  const heads = report?.heads.map((h) => ({ value: h, label: h })) ?? [];
  return (
    <form className="workspace ux-page" onSubmit={save}>
      <div className="party-form-top">
        <FormBackLink href={draft ? `/ecommerce/payouts/${draft.id}` : '/ecommerce/payouts'} parent={draft ? `Payout ${draft.reference}` : 'Payouts'} />
      </div>
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">{draft ? `Change payout ${draft.reference}` : 'New payout'}</h1>
            <p>Money a gateway or courier paid you, less its fee. Saving makes a draft; nothing is posted yet.</p>
          </div>
        </div>
        <div className="ux-head-actions">
          <Link href={draft ? `/ecommerce/payouts/${draft.id}` : '/ecommerce/payouts'}>
            <Button variant="secondary" type="button">
              Cancel
            </Button>
          </Link>
          <Button variant="primary" type="submit" disabled={!lines.length || difference !== 0}>
            Save draft
          </Button>
        </div>
      </header>
      <div className="ux-split">
        <div className="ux-main set-stack">
          <section className="ux-card" aria-label="Payout">
            <div className="ux-card-body pay-grid is-first">
              <SelectField id="po-channel" label="Gateway or courier" value={channel.id} onChange={(id) => router.push(`/ecommerce/payouts/new?channel=${id}`)} options={channels.map((c) => ({ value: c.id, label: c.name }))} disabled={Boolean(draft)} disabledReason="A payout stays with its gateway or courier." required />
              <TextField id="po-reference" label="Payout number" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} required />
              <DateField id="po-date" label="Bank received it on" value={settledOn} onChange={setSettledOn} max={today} required />
              <SelectField id="po-bank" label="Money went into" value={bankCode} onChange={setBankCode} options={banks.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))} required />
            </div>
          </section>

          <section className="ux-card" aria-label="Report">
            <div className="ux-card-head">
              <h2>{report ? report.name : 'Choose the orders from a report'}</h2>
              <input ref={file} type="file" accept=".csv,.xlsx,.xls,.tsv,.txt" className="sr-only" tabIndex={-1} aria-label="Report file" onChange={(e) => void upload(e.target.files?.[0])} />
              <Button variant="secondary" type="button" onClick={() => file.current?.click()}>
                {report ? 'Another file' : 'Upload report'}
              </Button>
            </div>
            {report && columns ? (
              <div className="ux-card-body">
                <div className="pay-grid">
                  <SelectField id="po-col-ref" label="Order number is in" value={columns.reference} onChange={(reference) => setColumns({ ...columns, reference })} options={heads} required />
                  <SelectField id="po-col-amount" label="Order amount is in" value={columns.amount} onChange={(amount) => setColumns({ ...columns, amount })} options={heads} required />
                  <SelectField id="po-col-fee" label="Fee is in" value={columns.fee ?? ''} onChange={(fee) => setColumns({ ...columns, fee: fee || null })} options={[{ value: '', label: 'Not in the report' }, ...heads]} />
                </div>
                {matched ? (
                  <>
                    <p className="ux-muted">
                      {matched.rows.length - problems.length} of {matched.rows.length} rows match an open order.
                    </p>
                    {problems.length ? (
                      <ul className="stl-problems">
                        {problems.slice(0, 10).map((m) => (
                          <li key={m.row.row}>
                            Row {m.row.row}, {m.row.reference}, {formatLKR2(m.row.amount / 100)}: {m.problem === 'amount' ? 'the amount differs from BookOne' : m.problem === 'refund' ? 'no such refund is open' : 'no such order is open'}
                          </li>
                        ))}
                        {problems.length > 10 ? <li>and {problems.length - 10} more</li> : null}
                      </ul>
                    ) : null}
                    <div className="support-actions">
                      <Button variant="secondary" type="button" disabled={problems.length === matched.rows.length} onClick={takeReport}>
                        Use matched rows
                      </Button>
                    </div>
                  </>
                ) : null}
              </div>
            ) : (
              <p className="ux-card-body ux-muted">CSV or Excel. BookOne remembers the columns of {channel.name}. Or tick the orders below.</p>
            )}
          </section>

          <section className="ux-card" aria-label="Open orders">
            <div className="stl-filters">
              <TextField id="po-search" label="Search orders" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {items.length ? (
              <div className="table-wrap stl-items">
                <table className="table pay-table stl-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>
                        <input type="checkbox" checked={allShown} onChange={() => toggle(shown.map((i) => i.transactionId), !allShown)} aria-label="Select all shown" />
                      </th>
                      <th>Order</th>
                      <th>Date</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((i) => (
                      <tr key={i.transactionId}>
                        <td>
                          <input type="checkbox" checked={picked.has(i.transactionId)} onChange={() => toggle([i.transactionId], !picked.has(i.transactionId))} aria-label={`Select ${i.order ?? i.reference}`} />
                        </td>
                        <td>
                          <strong>{i.order ?? i.reference}</strong> {KIND[i.kind] ? <Badge tone="warning">{KIND[i.kind]}</Badge> : null}
                          <div className="pay-sub">{[i.order ? i.reference : '', i.party].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td>
                          {day(i.date)}
                          {i.overdue ? <div className="pay-sub">{i.days} days</div> : null}
                        </td>
                        <td className="num">{formatLKR2((plus(i) ? i.amount : -i.amount) / 100)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="ux-empty">
                <h2>Nothing is waiting</h2>
                <p>No paid order is open for {channel.name}.</p>
              </div>
            )}
          </section>
        </div>

        <aside className="ux-guide stl-sum" aria-label="Totals">
          <h2>Totals</h2>
          <dl>
            <div>
              <dt>
                {lines.length} {lines.length === 1 ? 'order' : 'orders'}
              </dt>
              <dd>{formatLKR2(totals.clearing / 100)}</dd>
            </div>
            <div>
              <dt>Fee and its VAT</dt>
              <dd>{formatLKR2(-(money(feeNet) + money(feeVat)) / 100)}</dd>
            </div>
            <div className="is-total">
              <dt>Should reach the bank</dt>
              <dd>{formatLKR2(totals.net / 100)}</dd>
            </div>
          </dl>
          <AmountField id="po-fee" label="Fee before VAT" value={feeNet} onChange={(e) => setFeeNet(e.target.value)} />
          <AmountField id="po-fee-vat" label="VAT on the fee" value={feeVat} onChange={(e) => setFeeVat(e.target.value)} />
          {money(feeVat) ? <TextField id="po-fee-invoice" label="Tax invoice of the fee" value={invoice} onChange={(e) => setInvoice(e.target.value)} maxLength={80} required /> : null}
          <AmountField id="po-net" label="The bank received" value={net} onChange={(e) => setNet(e.target.value)} required />
          {net && difference ? (
            <p className="field-error" role="status">
              The bank received {formatLKR2(Math.abs(difference) / 100)} {difference > 0 ? 'more' : 'less'} than the orders and the fee give.
            </p>
          ) : null}
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </aside>
      </div>
    </form>
  );
}
