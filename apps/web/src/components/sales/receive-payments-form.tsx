'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { receiveCustomerPayments } from '@/app/actions/documents';
import type { OpenArInvoice } from '@/app/actions/commercial-docs';
import { validatePaymentAllocationBatch } from '@bookone/accounting';
import { formatLKR, todayString } from '@/components/module/list-page';
import { AllocationAmountField } from '@/components/payments/allocation-amount-field';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button, Card } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { useOperationKey } from '@/lib/use-operation-key';

export function ReceivePaymentsForm({
  invoices,
  paymentAccounts,
  preselectId,
}: {
  invoices: OpenArInvoice[];
  paymentAccounts: { code: string; name: string }[];
  preselectId?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [idempotencyKey] = useOperationKey();
  const [paymentDate, setPaymentDate] = useState(todayString());
  const [accountCode, setAccountCode] = useState(
    paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '1100',
  );
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const inv of invoices) {
      if (preselectId && inv.id === preselectId) init[inv.id] = String(inv.balanceDue);
      else if (!preselectId) init[inv.id] = '';
    }
    return init;
  });
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const inv of invoices) {
      init[inv.id] = preselectId ? inv.id === preselectId : false;
    }
    return init;
  });

  const batch = useMemo(
    () =>
      validatePaymentAllocationBatch(
        invoices.map((inv) => ({
          documentId: inv.id,
          selected: Boolean(selected[inv.id]),
          amountRaw: amounts[inv.id] ?? '',
          balanceDue: inv.balanceDue,
        })),
      ),
    [invoices, selected, amounts],
  );
  const totalReceive = batch.total;
  const fieldError = batch.hasFieldError;

  function toggle(id: string, balance: number) {
    setSelected((prev) => {
      const next = !prev[id];
      if (next && !amounts[id]) setAmounts((a) => ({ ...a, [id]: String(balance) }));
      return { ...prev, [id]: next };
    });
  }

  function submit() {
    if (!batch.canSubmit) {
      pushStatusToast({
        kind: 'error',
        message: batch.hasFieldError
          ? 'Correct the highlighted amounts before recording the payment.'
          : 'Select at least one invoice and enter an amount.',
      });
      return;
    }
    const allocations = batch.validAllocations;

    startTransition(() => {
      void withFormPending(async () => {
        const res = await receiveCustomerPayments({
          paymentDate,
          paymentAccountCode: accountCode,
          allocations,
          idempotencyKey,
        });
        if (!res.ok) {
          pushStatusToast({ kind: 'error', message: res.error ?? 'Payment failed' });
          return;
        }
        pushStatusToast({
          kind: 'success',
          message: `Received ${res.paidCount} payment${res.paidCount === 1 ? '' : 's'} · LKR ${totalReceive.toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
        });
        const params = new URLSearchParams();
        for (const id of res.paymentIds ?? []) params.append('payment', id);
        router.push(`/sales/payments/receipt?${params.toString()}`);
        router.refresh();
      });
    });
  }

  return (
    <div className="workspace party-workspace">
      <div className="party-form-top">
        <Link href="/sales/payments" className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back</strong>
            <small>Receive payments</small>
          </span>
        </Link>
      </div>

      <Card>
        <div className="card-body" style={{ display: 'grid', gap: 16 }}>
          <div className="doc-form-header" style={{ margin: 0 }}>
            <div className="field">
              <label>Payment date *</label>
              <input
                className="input"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
              />
            </div>
            <div className="field field-span-2">
              <label>Deposit to account *</label>
              <select
                className="input"
                value={accountCode}
                onChange={(e) => setAccountCode(e.target.value)}
              >
                {paymentAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {invoices.length === 0 ? (
            <div className="empty-state" style={{ padding: 20 }}>
              <h3>No open invoices</h3>
              <p>All invoices are paid, or none have been posted yet.</p>
              <div style={{ marginTop: 12 }}>
                <Link href="/sales/invoices/new">
                  <Button variant="primary" type="button">
                    New invoice
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 40 }} />
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Date</th>
                    <th>Due</th>
                    <th>Balance</th>
                    <th>Amount received</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={Boolean(selected[inv.id])}
                          onChange={() => toggle(inv.id, inv.balanceDue)}
                          aria-label={`Select ${inv.documentNumber}`}
                        />
                      </td>
                      <td>
                        <Link href={`/sales/invoices/${inv.id}`}>
                          <strong>{inv.documentNumber}</strong>
                        </Link>
                      </td>
                      <td>{inv.partyName}</td>
                      <td>{inv.issueDate}</td>
                      <td>{inv.dueDate || '—'}</td>
                      <td>{formatLKR(inv.balanceDue)}</td>
                      <td>
                        <AllocationAmountField
                          id={`receive-${inv.id}`}
                          label={`Amount received for ${inv.documentNumber}`}
                          value={amounts[inv.id] ?? ''}
                          balanceDue={inv.balanceDue}
                          selected={Boolean(selected[inv.id])}
                          onChange={(next) => setAmounts((prev) => ({ ...prev, [inv.id]: next }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <strong>Total received: {formatLKR(totalReceive)}</strong>
              {fieldError ? (
                <p className="form-error" role="alert" style={{ margin: '4px 0 0', fontSize: 12 }}>
                  Correct the highlighted amounts. Preview and submit use the same valid rows.
                </p>
              ) : null}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Link href="/sales/payments">
                <Button variant="secondary" type="button">
                  Cancel
                </Button>
              </Link>
              <Button
                variant="primary"
                type="button"
                disabled={pending || !batch.canSubmit}
                onClick={submit}
              >
                {pending ? 'Posting…' : 'Record payment'}
              </Button>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-soft)' }}>
            Posts Dr bank/cash · Cr Accounts Receivable 1300 for each selected invoice (up to balance
            due). Same pattern as QuickBooks “Receive payment”.
          </p>
        </div>
      </Card>
    </div>
  );
}
