'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { refundCustomerCredit, type RefundOptions } from '@/app/actions/third-party-payments';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { ProofUploadField, type Proof } from '@/components/payments/proof-upload-field';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

/** Pays an open customer credit back. The money goes to whoever paid the invoice; anyone else needs an approval (BR-2). */
export function RefundCreditPanel({
  creditNoteId,
  options,
  paymentAccounts,
}: {
  creditNoteId: string;
  options: RefundOptions;
  paymentAccounts: { code: string; name: string }[];
}) {
  const router = useRouter();
  const [operationKey, newKey] = useOperationKey();
  const payees = options.payees.filter((p) => options.canApprove || p.free > 0);
  const [payeeId, setPayeeId] = useState(payees[0]?.partyId ?? '');
  const [amount, setAmount] = useState((payees[0]?.free || payees[0]?.amount || 0).toFixed(2));
  const [account, setAccount] = useState(paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '');
  const [date, setDate] = useState(todayString());
  const [reason, setReason] = useState('');
  const [proof, setProof] = useState<Proof | null>(null);

  const payee = payees.find((p) => p.partyId === payeeId);
  const value = /^\d+(\.\d{1,2})?$/.test(amount.trim()) ? Number(amount) : 0;
  const needsApproval = Boolean(payee && value > payee.free && payee.amount > payee.free);
  const amountError = !payee || (value > 0 && value <= payee.amount) ? undefined : `Enter an amount up to ${formatLKR2(payee.amount)}.`;
  const ready = Boolean(payee) && !amountError && account && (!needsApproval || (reason.trim() && proof));

  async function refund() {
    const confirmed = await askConfirm({
      title: `Refund ${formatLKR2(value)} to ${payee!.name}?`,
      message: `This records the money leaving ${paymentAccounts.find((a) => a.code === account)?.name ?? 'the account'}.`,
      confirmLabel: 'Record refund',
      tone: 'primary',
    });
    if (!confirmed) return;
    await withFormPending(async () => {
      const result = await refundCustomerCredit({
        creditNoteId,
        payeePartyId: payeeId,
        amount: value,
        date,
        paymentAccountCode: account,
        operationKey,
        ...(needsApproval ? { approvalReason: reason.trim(), attachmentRef: proof!.key } : {}),
      });
      if (!result.ok) {
        pushStatusToast({ kind: 'error', message: result.error ?? 'Could not record the refund.' });
        return;
      }
      pushStatusToast({ kind: 'success', message: `Refunded ${formatLKR2(value)} to ${payee!.name}` });
      newKey();
      router.refresh();
    });
  }

  return (
    <section className="ux-card" aria-labelledby="refund-title">
      <header className="ux-card-head">
        <div>
          <h2 id="refund-title">Refund this credit</h2>
          <p className="set-card-sub">Pay the money back to whoever paid the invoice.</p>
        </div>
        <span>{formatLKR2(options.balance)} open</span>
      </header>
      {payees.length === 0 ? (
        <div className="ux-card-body">
          <p>Whoever paid this invoice already had their money back. An owner or an admin can approve a refund to the customer.</p>
        </div>
      ) : (
        <>
          <div className="ux-card-body pay-grid">
            <SelectField
              id="refund-payee"
              label="Refund to"
              value={payeeId}
              onChange={(id) => {
                const next = payees.find((p) => p.partyId === id)!;
                setPayeeId(id);
                setAmount((next.free || next.amount).toFixed(2));
              }}
              options={payees.map((p) => ({ value: p.partyId, label: p.name, description: p.needsApproval ? 'Did not pay this invoice' : undefined }))}
            />
            <AmountField id="refund-amount" label="Amount" currency="LKR" value={amount} onChange={(e) => setAmount(e.target.value)} error={amountError} />
            <SelectField id="refund-account" label="Money goes out of" value={account} onChange={setAccount} options={paymentAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))} />
            <DateField id="refund-date" label="Refund date" value={date} onChange={setDate} />
            {needsApproval ? (
              <>
                <TextField
                  id="refund-reason"
                  label="Why not refund who paid?"
                  help="Your approval and this reason are logged."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  required
                />
                <ProofUploadField id="refund-proof" label="Proof" required value={proof} onChange={setProof} />
              </>
            ) : null}
          </div>
          <div className="ux-card-body" style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="primary" type="button" disabled={!ready} onClick={() => void refund()}>
              Record refund
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
