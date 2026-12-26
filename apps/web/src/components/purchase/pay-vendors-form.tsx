'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { payVendorBills } from '@/app/actions/documents';
import { previewWithholding, type WithholdingPreview } from '@/app/actions/withholding';
import type { OpenApBill } from '@/app/actions/commercial-docs';
import { validatePaymentAllocationBatch } from '@bookone/accounting';
import { formatLKR, todayString } from '@/components/module/list-page';
import { AllocationAmountField } from '@/components/payments/allocation-amount-field';
import { ForeignBalance, useForeignPayments } from '@/components/payments/foreign-payment';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button, Card } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { SelectField } from '@/components/ui/select-field';
import { withFormPending } from '@/components/ui/form-busy';
import { useOperationKey } from '@/lib/use-operation-key';

export function PayVendorsForm({
  bills,
  paymentAccounts,
  preselectId,
}: {
  bills: OpenApBill[];
  paymentAccounts: { code: string; name: string }[];
  preselectId?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [operationKey] = useOperationKey();
  const [paymentDate, setPaymentDate] = useState(todayString());
  const [accountCode, setAccountCode] = useState(
    paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '1100',
  );
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const b of bills) {
      if (preselectId && b.id === preselectId) {
        init[b.id] = String(b.fx?.open ?? b.balanceDue);
      } else if (!preselectId) {
        init[b.id] = '';
      }
    }
    return init;
  });
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const b of bills) {
      init[b.id] = preselectId ? b.id === preselectId : false;
    }
    return init;
  });

  const batch = useMemo(
    () =>
      validatePaymentAllocationBatch(
        bills.map((b) => ({
          documentId: b.id,
          selected: Boolean(selected[b.id]),
          amountRaw: amounts[b.id] ?? '',
          balanceDue: b.fx?.open ?? b.balanceDue,
        })),
      ),
    [bills, selected, amounts],
  );
  const foreign = useForeignPayments(bills, 'payable');
  const built = foreign.build(batch.validAllocations);
  const totalPay = batch.hasFieldError ? 0 : built.total;
  const fieldError = batch.hasFieldError;

  // Withholding tax (docs/WITHHOLDING_TAX_DESIGN.md): worked out on the server for the chosen bills and date.
  const [withholding, setWithholding] = useState<WithholdingPreview[]>([]);
  const allocationKey = JSON.stringify(built.allocations.filter((a) => !a.fx));
  useEffect(() => {
    const allocations = JSON.parse(allocationKey) as { documentId: string; amount: number }[];
    if (!allocations.length || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
      setWithholding([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      previewWithholding({ paymentDate, allocations })
        .then((p) => live && setWithholding(p))
        .catch(() => live && setWithholding([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [allocationKey, paymentDate]);
  const taxKept = Math.round(withholding.reduce((s, w) => s + w.due, 0) * 100) / 100;
  const paidOut = Math.round((totalPay - taxKept) * 100) / 100;

  function toggle(id: string, balance: number) {
    setSelected((prev) => {
      const next = !prev[id];
      if (next && !amounts[id]) {
        setAmounts((a) => ({ ...a, [id]: String(balance) }));
      }
      return { ...prev, [id]: next };
    });
  }

  function submit() {
    if (!batch.canSubmit) {
      pushStatusToast({
        kind: 'error',
        message: batch.hasFieldError
          ? 'Correct the highlighted amounts before recording the payment.'
          : 'Select at least one bill and enter an amount.',
      });
      return;
    }
    if (built.problem) {
      pushStatusToast({ kind: 'error', message: built.problem });
      return;
    }
    const allocations = built.allocations;

    startTransition(() => {
      void withFormPending(async () => {
        const res = await payVendorBills({
          paymentDate,
          paymentAccountCode: accountCode,
          allocations,
          withholding: withholding.flatMap((w) => w.perBill.filter((b) => b.kept > 0).map((b) => ({ documentId: b.documentId, amount: b.kept }))),
          operationKey,
        });
        if (!res.ok) {
          pushStatusToast({ kind: 'error', message: res.error ?? 'Payment failed' });
          return;
        }
        pushStatusToast({
          kind: 'success',
          message: `Paid ${res.paidCount} bill${res.paidCount === 1 ? '' : 's'} · LKR ${paidOut.toLocaleString(undefined, { minimumFractionDigits: 2 })}${
            taxKept > 0 ? ` (withholding tax kept LKR ${taxKept.toLocaleString(undefined, { minimumFractionDigits: 2 })})` : ''
          }`,
        });
        const params = new URLSearchParams();
        for (const id of res.paymentIds ?? []) params.append('payment', id);
        router.push(`/purchase/payments/remittance?${params.toString()}`);
        router.refresh();
      });
    });
  }

  return (
    <div className="workspace party-workspace">
      <div className="party-form-top">
        <Link href="/purchase/payments" className="party-back-btn">
          <span className="party-back-arrow" aria-hidden>
            ←
          </span>
          <span>
            <strong>Back</strong>
            <small>Pay vendors</small>
          </span>
        </Link>
      </div>

      <Card>
        <div className="card-body" style={{ display: 'grid', gap: 16 }}>
          <div className="doc-form-header" style={{ margin: 0 }}>
            <DateField id="pay-date" label="Payment date" value={paymentDate} onChange={setPaymentDate} required />
            <SelectField
              id="pay-account"
              label="Pay from account"
              className="field-span-2"
              value={accountCode}
              onChange={setAccountCode}
              options={paymentAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
              required
              emptyReason="Add a bank or cash account under Accounts first."
            />
          </div>

          {bills.length === 0 ? (
            <div className="empty-state" style={{ padding: 20 }}>
              <h3>No open bills</h3>
              <p>All purchase bills are paid, or none have been posted yet.</p>
              <div style={{ marginTop: 12 }}>
                <Link href="/purchase/purchases/new">
                  <Button variant="primary" type="button">
                    New purchase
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
                    <th>Bill</th>
                    <th>Vendor</th>
                    <th>Date</th>
                    <th>Due</th>
                    <th>Balance</th>
                    <th>Pay amount</th>
                  </tr>
                </thead>
                <tbody>
                  {bills.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={Boolean(selected[b.id])}
                          onChange={() => toggle(b.id, b.fx?.open ?? b.balanceDue)}
                          aria-label={`Select ${b.documentNumber}`}
                        />
                      </td>
                      <td>
                        <Link href={`/purchase/purchases/${b.id}`}>
                          <strong>{b.documentNumber}</strong>
                        </Link>
                        <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{b.documentType}</div>
                      </td>
                      <td>{b.partyName}</td>
                      <td>{b.issueDate}</td>
                      <td>{b.dueDate || '—'}</td>
                      <td>{b.fx ? <ForeignBalance row={b} /> : formatLKR(b.balanceDue)}</td>
                      <td>
                        {(() => {
                          const field = {
                            id: `pay-${b.id}`,
                            label: `Pay amount for ${b.documentNumber}`,
                            value: amounts[b.id] ?? '',
                            selected: Boolean(selected[b.id]),
                            onChange: (next: string) => setAmounts((prev) => ({ ...prev, [b.id]: next })),
                          };
                          return b.fx ? foreign.cell({ ...b, fx: b.fx }, field) : <AllocationAmountField {...field} balanceDue={b.balanceDue} />;
                        })()}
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
              {taxKept > 0 ? (
                <div className="wht-pay-note" role="status">
                  {withholding
                    .filter((w) => w.due > 0)
                    .map((w) => (
                      <p key={w.partyId}>
                        Withholding tax {w.ratePercent} % kept from {w.supplier}: <strong>{formatLKR(w.due)}</strong>
                        {w.kind ? <span> · {w.kind}</span> : null}
                      </p>
                    ))}
                  <p>
                    Bills settled {formatLKR(totalPay)} · tax kept {formatLKR(taxKept)}
                  </p>
                </div>
              ) : null}
              <strong>{taxKept > 0 ? `Paid from bank: ${formatLKR(paidOut)}` : `Total payment: ${formatLKR(totalPay)}`}</strong>
              {fieldError ? (
                <p className="form-error" role="alert" style={{ margin: '4px 0 0', fontSize: 12 }}>
                  Correct the highlighted amounts. Preview and submit use the same valid rows.
                </p>
              ) : null}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Link href="/purchase/payments">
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
            Posts Dr Accounts Payable 2100 · Cr bank/cash for each selected bill (up to balance due). For a supplier with withholding
            tax, the tax kept is credited to Withholding tax payable and listed under Purchase → Withholding tax.
          </p>
        </div>
      </Card>
    </div>
  );
}
