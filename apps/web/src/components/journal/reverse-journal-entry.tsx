'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reverseJournalEntry } from '@/app/actions/general-journal';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';

export function ReverseJournalEntry({ transactionId, entryDate, today }: { transactionId: string; entryDate: string; today: string }) {
  const router = useRouter();
  const [operationKey] = useOperationKey();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)}>
        Reverse
      </Button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    await withFormPending(async () => {
      const result = await reverseJournalEntry({ operationKey, transactionId, date, reason });
      if (!result.ok) {
        setBusy(false);
        return setError(result.error);
      }
      router.refresh();
    });
  }

  return (
    <form className="journal-reverse" onSubmit={submit}>
      <DateField id={`reverse-date-${transactionId}`} label="Reverse on" value={date} onChange={setDate} min={entryDate} max={today} required />
      <TextField id={`reverse-reason-${transactionId}`} label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. The bill has arrived" required />
      <Button type="button" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      <Button variant="primary" type="submit" disabled={busy}>
        Post reversal
      </Button>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
