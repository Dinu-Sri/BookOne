'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { acknowledgeFinding, linkWaiver, requestCheck } from '@/app/actions/coreguard';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField } from '@/components/ui/text-field';

type Outcome = { ok: true; message: string } | { ok: false; error: string };

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<Outcome>): Promise<Outcome> => {
    setBusy(true);
    let result: Outcome;
    try {
      result = await withFormPending(work);
    } catch {
      result = { ok: false, error: 'BookOne could not be reached. Check the connection and try again.' };
    }
    setBusy(false);
    pushStatusToast(result.ok ? { kind: 'success', message: result.message } : { kind: 'error', message: result.error });
    if (result.ok) router.refresh();
    return result;
  };
  return { busy, run };
}

/** Only asks the CoreGuard worker for a check; the books are never changed. */
export function RequestCheckButton({ tenantId, label, disabled }: { tenantId: string | null; label: string; disabled?: boolean }) {
  const { busy, run } = useAction();
  return (
    <Button variant="primary" disabled={busy || disabled} onClick={() => void run(() => requestCheck(tenantId))}>
      {label}
    </Button>
  );
}

/** Reloads the page data every few seconds while a check is waiting or running. */
export function RefreshWhileChecking() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}

export function AcknowledgeForm({ findingId, note }: { findingId: string; note: string | null }) {
  const { busy, run } = useAction();
  const [text, setText] = useState(note ?? '');
  const [error, setError] = useState<string | undefined>();
  async function save() {
    const result = await run(() => acknowledgeFinding(findingId, text));
    setError(result.ok ? undefined : result.error);
  }
  return (
    <div className="ux-card-body">
      <p>Say who is looking at it and what you know. This stops repeat emails. The finding stays until a check passes.</p>
      <TextAreaField id="cg-note" label="Note" value={text} rows={3} maxLength={1000} required error={error} onChange={(e) => setText(e.target.value)} />
      <div>
        <Button disabled={busy} onClick={() => void save()}>
          {note ? 'Update note' : 'Acknowledge'}
        </Button>
      </div>
    </div>
  );
}

export function LinkWaiverForm({ findingId, waivers }: { findingId: string; waivers: Array<{ id: string; reason: string; expires: string }> }) {
  const { busy, run } = useAction();
  const [waiverId, setWaiverId] = useState(waivers[0]?.id ?? '');
  async function link() {
    const waiver = waivers.find((w) => w.id === waiverId);
    if (!waiver) return;
    const yes = await askConfirm({
      title: `Link ${waiver.id} to this finding?`,
      message: `The finding shows as a known gap until ${waiver.expires}, then turns red again. The books stay as they are.`,
      confirmLabel: 'Link waiver',
      tone: 'warning',
    });
    if (yes) await run(() => linkWaiver(findingId, waiver.id));
  }
  return (
    <div className="ux-card-body">
      <SelectField
        id="cg-waiver"
        label="Waiver"
        value={waiverId}
        onChange={setWaiverId}
        options={waivers.map((w) => ({ value: w.id, label: `${w.id} · until ${w.expires} · ${w.reason}` }))}
      />
      <div>
        <Button disabled={busy || !waiverId} onClick={() => void link()}>
          Link waiver
        </Button>
      </div>
    </div>
  );
}
