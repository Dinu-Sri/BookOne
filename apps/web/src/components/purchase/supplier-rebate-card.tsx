'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { recordSupplierRebate } from '@/app/actions/supplier-rebate';
import { Button, Card } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { AmountField, TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

/** A supplier's credit note for a rebate on this bill (a volume rebate, say). */
export function SupplierRebateCard({ billId, today }: { billId: string; today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey, renewOperationKey] = useOperationKey();
  const [percent, setPercent] = useState('');
  const [date, setDate] = useState(today);
  const [creditNote, setCreditNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    start(() => {
      void withFormPending(async () => {
        const result = await recordSupplierRebate({ billId, percent: Number(percent), date, supplierCreditNote: creditNote.trim() || undefined, operationKey });
        if (!result.ok) {
          setError(result.error ?? 'Could not record the rebate.');
          return;
        }
        setMessage(`Rebate of ${result.amount?.toFixed(2)} recorded against this bill.`);
        renewOperationKey();
        setPercent('');
        setCreditNote('');
        router.refresh();
      });
    });
  }

  return (
    <Card>
      <div className="card-header">
        <div>
          <h2 className="card-title">Supplier rebate</h2>
          <p className="card-subtitle">
            The supplier&apos;s credit note for a rebate on this bill. It lowers what you owe and the input VAT. Goods of this bill still in
            stock cost less; the rest lowers cost of sales.
          </p>
        </div>
      </div>
      <form className="ux-form-grid" onSubmit={save}>
        <AmountField id="rebate-percent" label="Rebate %" value={percent} onChange={(e) => setPercent(e.target.value)} required help="Of the goods on the bill, before VAT." />
        <DateField id="rebate-date" label="Credit note date" value={date} onChange={setDate} required />
        <TextField id="rebate-ref" label="Supplier credit note no." value={creditNote} onChange={(e) => setCreditNote(e.target.value)} maxLength={80} />
        <div>
          <Button type="submit" disabled={pending || !(Number(percent) > 0)}>
            Record rebate
          </Button>
        </div>
      </form>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {message ? <p className="field-help" role="status">{message}</p> : null}
    </Card>
  );
}
