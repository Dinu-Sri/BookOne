'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { receiveCustomerPayments } from '@/app/actions/documents';
import type { OpenArInvoice } from '@/app/actions/commercial-docs';
import type { ThirdPartyFormOptions } from '@/app/actions/third-party-payments';
import { validatePaymentAllocationBatch } from '@bookone/accounting';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { AllocationAmountField } from '@/components/payments/allocation-amount-field';
import { ForeignBalance, useForeignPayments } from '@/components/payments/foreign-payment';
import { ProofUploadField, type Proof } from '@/components/payments/proof-upload-field';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { FormBackLink } from '@/components/ui/form-shell';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { paidByProblem, THIRD_PARTY_REASON_OPTIONS } from '@/lib/third-party-rules';
import { customerItemHref } from '@/lib/source-document';
import { useOperationKey } from '@/lib/use-operation-key';

export function ReceivePaymentsForm({
  invoices,
  paymentAccounts,
  preselectId,
  thirdParty,
  canRecordAdvance,
}: {
  invoices: OpenArInvoice[];
  paymentAccounts: { code: string; name: string }[];
  preselectId?: string | null;
  thirdParty: ThirdPartyFormOptions;
  canRecordAdvance: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [idempotencyKey] = useOperationKey();
  const [paymentDate, setPaymentDate] = useState(todayString());
  const [accountCode, setAccountCode] = useState(
    paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '1100',
  );
  const [payerId, setPayerId] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<Proof | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const inv of invoices) {
      if (preselectId && inv.id === preselectId) init[inv.id] = String(inv.fx?.open ?? inv.balanceDue);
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
          balanceDue: inv.fx?.open ?? inv.balanceDue,
        })),
      ),
    [invoices, selected, amounts],
  );
  const foreign = useForeignPayments(invoices, 'receivable');
  const built = foreign.build(batch.validAllocations);
  const totalReceive = batch.hasFieldError ? 0 : built.total;

  const payer = thirdParty.people.find((p) => p.id === payerId);
  const onBehalfOf = payer
    ? [...new Set(invoices.filter((inv) => selected[inv.id] && inv.partyId !== payer.id).map((inv) => inv.partyName))]
    : [];
  const paidBy = payer
    ? { partyId: payer.id, ...(onBehalfOf.length ? { reason, reference: reference.trim(), note: note.trim() || undefined, attachmentRef: proof?.key } : {}) }
    : undefined;

  function toggle(id: string, balance: number) {
    setSelected((prev) => {
      const next = !prev[id];
      if (next && !amounts[id]) setAmounts((a) => ({ ...a, [id]: String(balance) }));
      return { ...prev, [id]: next };
    });
  }

  function submit() {
    const problem = !batch.canSubmit
      ? batch.hasFieldError
        ? 'Correct the highlighted amounts before recording the payment.'
        : 'Select at least one invoice and enter an amount.'
      : built.problem
        ? built.problem
      : onBehalfOf.length && paidBy
        ? paidByProblem(paidBy, thirdParty.rules)
        : null;
    if (problem) {
      pushStatusToast({ kind: 'error', message: problem });
      return;
    }
    const allocations = built.allocations;

    startTransition(() => {
      void withFormPending(async () => {
        const res = await receiveCustomerPayments({
          paymentDate,
          paymentAccountCode: accountCode,
          allocations,
          paidBy,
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

  const advanceOnly = thirdParty.rules.vatRegistered;

  return (
    <div className="workspace ux-page">
      <div className="party-form-top">
        <FormBackLink href="/sales/payments" parent="Receive payments" />
      </div>
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Receive payment</h1>
            <p>Record money that pays one or more invoices.</p>
          </div>
        </div>
        {invoices.length > 0 ? (
          <div className="ux-head-actions">
            <strong>Total received: {formatLKR2(totalReceive)}</strong>
            <Link href="/sales/payments">
              <Button variant="secondary" type="button">
                Cancel
              </Button>
            </Link>
            <Button variant="primary" type="button" disabled={pending || !batch.canSubmit} onClick={submit}>
              {pending ? 'Saving…' : 'Record payment'}
            </Button>
          </div>
        ) : null}
      </header>

      <div className="ux-split">
        <div className="ux-main set-stack">
          {invoices.length === 0 ? (
            <section className="ux-card">
              <div className="ux-empty">
                <h2>No unpaid invoices</h2>
                <p>
                  {advanceOnly
                    ? 'Money from a customer before you invoice them is an advance. Record it under Advances, then apply it to the invoice later.'
                    : 'All invoices are paid, or none have been posted yet.'}
                </p>
                {advanceOnly && canRecordAdvance ? (
                  <Link href="/advances">
                    <Button variant="primary" type="button">
                      Record as advance
                    </Button>
                  </Link>
                ) : advanceOnly ? null : (
                  <Link href="/sales/invoices/new">
                    <Button variant="primary" type="button">
                      New invoice
                    </Button>
                  </Link>
                )}
              </div>
            </section>
          ) : (
            <>
              <section className="ux-card" aria-label="Payment">
                <div className="ux-card-body pay-grid is-first">
                  <DateField id="payment-date" label="Payment date" value={paymentDate} onChange={setPaymentDate} required />
                  <SelectField
                    id="payment-account"
                    label="Money went into"
                    value={accountCode}
                    onChange={setAccountCode}
                    options={paymentAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
                    required
                  />
                  {thirdParty.rules.allowed ? (
                    <SelectField
                      id="payment-payer"
                      label="Paid by"
                      value={payerId}
                      onChange={setPayerId}
                      options={[{ value: '', label: 'The customer on the invoice' }, ...thirdParty.people.map((p) => ({ value: p.id, label: p.name }))]}
                      searchable
                    />
                  ) : null}
                </div>
              </section>

              {onBehalfOf.length ? (
                <section className="ux-card" aria-labelledby="on-behalf-title">
                  <header className="ux-card-head">
                    <div>
                      <h2 id="on-behalf-title">Paid on behalf of {onBehalfOf.join(', ')}</h2>
                      <p className="set-card-sub">The invoice stays in the customer&apos;s name. A later refund goes back to {payer!.name}.</p>
                    </div>
                  </header>
                  <div className="ux-card-body pay-grid">
                    <SelectField
                      id="payer-reason"
                      label={`Who is ${payer!.name}?`}
                      value={reason}
                      onChange={setReason}
                      options={[...THIRD_PARTY_REASON_OPTIONS]}
                      placeholder="Choose a reason"
                      required
                    />
                    <TextField id="payer-reference" label="Reference" help="The payer's payment or letter number." value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} required />
                    <TextField id="payer-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} required={reason === 'other'} />
                    <ProofUploadField id="payer-proof" label="Proof" required={thirdParty.rules.attachmentRequired} value={proof} onChange={setProof} />
                  </div>
                </section>
              ) : null}

              <section className="ux-card" aria-label="Unpaid invoices">
                <div className="table-wrap">
                  <table className="table pay-table">
                    <thead>
                      <tr>
                        <th style={{ width: 40 }} aria-label="Select" />
                        <th>Invoice</th>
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
                              onChange={() => toggle(inv.id, inv.fx?.open ?? inv.balanceDue)}
                              aria-label={`Select ${inv.documentNumber}`}
                            />
                          </td>
                          <td>
                            <Link href={customerItemHref(inv.documentType, inv.id)}>
                              <strong>{inv.documentNumber}</strong>
                            </Link>
                            <div className="pay-sub">
                              {inv.partyName} · {inv.issueDate}
                              {inv.dueDate ? ` · due ${inv.dueDate}` : ''}
                            </div>
                          </td>
                          <td>
                            <ForeignBalance row={inv} />
                          </td>
                          <td>
                            {(() => {
                              const field = {
                                id: `receive-${inv.id}`,
                                label: `Amount received for ${inv.documentNumber}`,
                                value: amounts[inv.id] ?? '',
                                selected: Boolean(selected[inv.id]),
                                onChange: (next: string) => setAmounts((prev) => ({ ...prev, [inv.id]: next })),
                              };
                              return inv.fx ? foreign.cell({ ...inv, fx: inv.fx }, field) : <AllocationAmountField {...field} balanceDue={inv.balanceDue} />;
                            })()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {batch.hasFieldError ? (
                  <p className="form-error ux-card-body" role="alert">
                    Correct the highlighted amounts. Preview and submit use the same valid rows.
                  </p>
                ) : null}
              </section>
            </>
          )}
        </div>

        <aside className="ux-guide" aria-label="About receiving payments">
          <h2>Good to know</h2>
          <p>Tick each invoice the money pays. You can enter less than the balance; the rest stays open.</p>
          {thirdParty.rules.allowed ? <p>If someone else pays, such as a parent company or an insurer, choose them under Paid by.</p> : null}
          {advanceOnly && canRecordAdvance && invoices.length > 0 ? (
            <p>
              Money from a customer with no unpaid invoice is an advance. <Link href="/advances">Record as advance</Link>
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
