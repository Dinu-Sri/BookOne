'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { remitWithholding, saveSupplierWithholding, type SupplierWithholdingSettings } from '@/app/actions/withholding';
import { formatLKR2 } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

const num = (raw: string) => {
  const t = raw.replace(/,/g, '').trim();
  return t === '' ? undefined : Number(t);
};

/** Supplier page: whether tax is kept from payments to this supplier, at what rate, above what monthly amount. */
export function SupplierWithholdingCard({ settings, canWrite }: { settings: SupplierWithholdingSettings; canWrite: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [keep, setKeep] = useState(settings.ratePercent ? 'yes' : 'no');
  const [rate, setRate] = useState(settings.ratePercent || '5');
  const [threshold, setThreshold] = useState(settings.ratePercent ? String(settings.threshold) : '100000');
  const [kind, setKind] = useState(settings.kind || 'Service fees to a resident individual');
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await saveSupplierWithholding({
          partyId: settings.partyId,
          keep: keep === 'yes',
          ratePercent: num(rate),
          threshold: num(threshold),
          kind,
        });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        pushStatusToast({ kind: 'success', message: keep === 'yes' ? 'Withholding tax saved for this supplier.' : 'This supplier is paid without withholding tax.' });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card wht-card" onSubmit={save} aria-label="Withholding tax">
      <div className="ux-card-head">
        <h2>Withholding tax</h2>
        <span>Tax you keep from payments and pay to the IRD</span>
      </div>
      <div className="ux-card-body ux-form-grid wht-grid">
        <SelectField
          id="wht-keep"
          label="Keep tax from payments"
          value={keep}
          onChange={setKeep}
          options={[
            { value: 'no', label: 'No' },
            { value: 'yes', label: 'Yes' },
          ]}
          disabled={!canWrite}
          disabledReason="Your job cannot change supplier payments."
        />
        {keep === 'yes' ? (
          <>
            <TextField
              id="wht-rate"
              label="Rate (%)"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              required
              disabled={!canWrite}
            />
            <AmountField
              id="wht-threshold"
              label="Kept when the month's payments are above"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              help="Use 0 to keep tax from every payment."
              disabled={!canWrite}
            />
            <TextField
              id="wht-kind"
              label="What it is for"
              className="wht-wide"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              maxLength={120}
              required
              help="Printed on the certificate, e.g. Service fees to a resident individual."
              disabled={!canWrite}
            />
          </>
        ) : null}
      </div>
      {error ? (
        <p className="field-error wht-msg" role="alert">
          {error}
        </p>
      ) : null}
      {canWrite ? (
        <div className="ux-card-foot">
          <Button type="submit" variant="primary" disabled={pending}>
            Save withholding tax
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/** Pay one month's kept tax to the IRD. */
export function RemitWithholdingForm({
  month,
  toPay,
  dueOn,
  earliest,
  paymentAccounts,
  today,
}: {
  month: string;
  toPay: number;
  dueOn: string;
  earliest: string;
  paymentAccounts: { code: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey] = useOperationKey();
  const [accountCode, setAccountCode] = useState(paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '');
  const [date, setDate] = useState(today < earliest ? earliest : today);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tooEarly = Boolean(date) && date < earliest;

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const ok = await askConfirm({
          title: `Pay ${formatLKR2(toPay)} to the IRD for ${month}?`,
          message: 'The tax kept that month is marked paid and leaves the bank account. This cannot be undone here.',
          confirmLabel: 'Record payment to the IRD',
        });
        if (!ok) return;
        const r = await remitWithholding({ month, paymentAccountCode: accountCode, date, reference, operationKey });
        if (!r.ok) {
          setError(r.error);
          return;
        }
        pushStatusToast({ kind: 'success', message: `${formatLKR2(r.amount)} paid to the IRD for ${month}.` });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label={`Pay ${month} to the IRD`}>
      <div className="ux-card-head">
        <h2>Pay {month} to the IRD</h2>
        <span>
          {formatLKR2(toPay)} · due by {dueOn}
        </span>
      </div>
      <div className="ux-card-body ux-form-grid wht-grid">
        <SelectField
          id="wht-remit-account"
          label="Paid from"
          value={accountCode}
          onChange={setAccountCode}
          options={paymentAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
          required
          emptyReason="Add a bank account under Accounts first."
        />
        <DateField
          id="wht-remit-date"
          label="Paid on"
          value={date}
          onChange={setDate}
          required
          error={tooEarly ? `Tax kept on ${earliest} is paid on or after that day.` : undefined}
        />
        <TextField
          id="wht-remit-ref"
          label="IRD payment reference"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          maxLength={80}
          required
          help="The reference on the IRD payment slip or online receipt."
        />
      </div>
      {error ? (
        <p className="field-error wht-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button type="submit" variant="primary" disabled={pending || tooEarly || !accountCode || !reference.trim()}>
          Record payment to the IRD
        </Button>
      </div>
    </form>
  );
}
