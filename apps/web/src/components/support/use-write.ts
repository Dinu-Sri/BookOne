'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { pushStatusToast } from '@/components/layout/status-toast';
import { withFormPending } from '@/components/ui/form-busy';

type Result = { ok: true; message?: string; id?: string; redirect?: string } | { ok: false; error: string };

/** Runs a support action under "Working… please wait", says what happened, and refreshes the screen. */
export function useSupportWrite() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function write(action: (fd: FormData) => Promise<Result>, values: FormData | Record<string, string>, after?: (r: { id?: string }) => void) {
    setBusy(true);
    try {
      await withFormPending(async () => {
        let fd: FormData;
        if (values instanceof FormData) fd = values;
        else {
          fd = new FormData();
          for (const [k, v] of Object.entries(values)) fd.set(k, v);
        }
        const r = await action(fd);
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        if (r.redirect) {
          window.location.assign(r.redirect);
          return;
        }
        pushStatusToast({ kind: 'success', message: r.message ?? 'Saved' });
        after?.(r);
        router.refresh();
      });
    } finally {
      setBusy(false);
    }
  }
  return { write, busy };
}

export const day = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T06:00:00Z` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '—';
export const dayTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' }) : '—';
