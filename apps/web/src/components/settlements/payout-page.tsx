'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cancelPayoutDraft, postPayout, undoPayout } from '@/app/actions/settlements';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { day, dayTime } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import type { Payout, PayoutLine } from '@/lib/settlements';
import { useOperationKey } from '@/lib/use-operation-key';
import { payoutStatus } from './payouts-screen';

const LINE = { charge: 'Order', cod: 'Cash on delivery', refund: 'Refund', chargeback: 'Chargeback' } as const;
export type PayoutEntry = { account: string; debit: number; credit: number };

export function PayoutPage({ payout, lines, entry, warning, canWrite, today }: { payout: Payout; lines: PayoutLine[]; entry: PayoutEntry[]; warning: string | null; canWrite: boolean; today: string }) {
  const router = useRouter();
  const [operationKey, renewKey] = useOperationKey();
  const status = payoutStatus(payout);
  const go = (work: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) =>
    withFormPending(async () => {
      const r = await work();
      if (!r.ok) {
        pushStatusToast({ kind: 'error', message: r.error });
        return;
      }
      renewKey();
      pushStatusToast({ kind: 'success', message: done });
      router.refresh();
    });

  async function post() {
    if (warning && !(await askConfirm({ title: 'Check the fee', message: `${warning} Post it anyway?`, confirmLabel: 'Post payout' }))) return;
    await go(() => postPayout({ id: payout.id, version: payout.version, operationKey }), `Payout ${payout.reference} posted.`);
  }
  async function undo() {
    const reason = await askText({ title: 'Undo payout', message: 'BookOne posts the opposite entry dated today. The orders are open again.', label: 'Reason', confirmLabel: 'Undo payout', tone: 'danger' });
    if (reason?.trim()) await go(() => undoPayout({ id: payout.id, version: payout.version, date: today, reason, operationKey }), `Payout ${payout.reference} undone.`);
  }
  async function cancel() {
    if (await askConfirm({ title: 'Cancel this draft?', message: 'Nothing was posted. The orders stay open.', confirmLabel: 'Cancel draft', cancelLabel: 'Keep it', tone: 'danger' })) await go(() => cancelPayoutDraft({ id: payout.id, version: payout.version }), 'Draft cancelled.');
  }

  return (
    <ScreenTabs
      backHref="/ecommerce/payouts#payouts"
      backLabel="Payouts"
      tabs={[
        { id: 'lines', label: 'Orders', count: lines.length },
        { id: 'entry', label: payout.status === 'draft' ? 'What it posts' : 'Entry' },
        { id: 'history', label: 'History' },
      ]}
      actions={
        !canWrite ? null : payout.status === 'draft' ? (
          <>
            <Button variant="secondary" type="button" onClick={() => void cancel()}>
              Cancel draft
            </Button>
            <Link href={`/ecommerce/payouts/new?draft=${payout.id}`}>
              <Button variant="secondary" type="button">
                Change
              </Button>
            </Link>
            <Button variant="primary" type="button" onClick={() => void post()}>
              Post payout
            </Button>
          </>
        ) : payout.status === 'posted' ? (
          <Button variant="secondary" type="button" disabled={payout.banked} title={payout.banked ? 'It is matched to the bank statement. Take the match back in Reconciliation first.' : undefined} onClick={() => void undo()}>
            Undo payout
          </Button>
        ) : null
      }
      head={
        <div className="screen-head stl-head">
          <div>
            <h1>{payout.reference}</h1>
            <span>
              {payout.channelName} · {day(payout.settledOn)} · {payout.bankName}
            </span>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
          <strong>{formatLKR2(payout.net / 100)}</strong>
          {warning && payout.status === 'draft' ? <p role="note">{warning}</p> : null}
        </div>
      }
      panels={{
        lines: (
          <section className="ux-card" aria-label="Orders">
            <PagedTable
              className="table stl-table"
              head={
                <tr>
                  <th>Order</th>
                  <th>Kind</th>
                  <th className="num">Amount</th>
                </tr>
              }
              rows={lines.map((l, i) => (
                <tr key={l.transactionId ?? i}>
                  <td>{l.transactionId ? <Link href={`/transactions?q=${encodeURIComponent(l.reference)}`}>{l.reference}</Link> : l.reference}</td>
                  <td>{LINE[l.kind]}</td>
                  <td className="num">{formatLKR2((l.kind === 'refund' || l.kind === 'chargeback' ? -l.amount : l.amount) / 100)}</td>
                </tr>
              ))}
            />
          </section>
        ),
        entry: (
          <section className="ux-card" aria-label="Entry">
            <div className="table-wrap">
              <table className="table stl-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.map((e) => (
                    <tr key={`${e.account}${e.debit}${e.credit}`}>
                      <td>{e.account}</td>
                      <td className="num">{e.debit ? formatLKR2(e.debit / 100) : ''}</td>
                      <td className="num">{e.credit ? formatLKR2(e.credit / 100) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {payout.feeInvoiceNumber ? <p className="ux-card-body ux-muted">Tax invoice of the fee: {payout.feeInvoiceNumber}</p> : null}
          </section>
        ),
        history: (
          <section className="ux-card" aria-label="History">
            <div className="ux-rows">
              <div className="ux-row">
                <span>Draft saved{payout.draftedByAgent ? ` by ${payout.draftedByAgent}` : ''}</span>
                <span>{dayTime(payout.createdAt)}</span>
              </div>
              {payout.transactionId ? (
                <div className="ux-row">
                  <Link href={`/transactions?q=${encodeURIComponent(payout.reference)}`}>Posted</Link>
                  <span>{dayTime(payout.postedAt)}</span>
                </div>
              ) : null}
              {payout.reversalTransactionId ? (
                <div className="ux-row">
                  <Link href={`/transactions?q=${encodeURIComponent(payout.reference)}`}>Undone</Link>
                  <span>Opposite entry</span>
                </div>
              ) : null}
              {payout.status === 'cancelled' ? <div className="ux-row">Cancelled before posting</div> : null}
            </div>
          </section>
        ),
      }}
    />
  );
}
