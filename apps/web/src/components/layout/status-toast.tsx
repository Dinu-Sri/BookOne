'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, Info, XCircle } from 'lucide-react';

export type StatusKind = 'success' | 'info' | 'error';

export interface StatusPayload {
  kind?: StatusKind;
  message: string;
  durationMs?: number;
}

const FLASH_MAP: Record<string, StatusPayload> = {
  created: { kind: 'success', message: 'Saved successfully' },
  saved: { kind: 'success', message: 'Saved successfully' },
  updated: { kind: 'success', message: 'Updated successfully' },
  deleted: { kind: 'success', message: 'Deleted successfully' },
  archived: { kind: 'success', message: 'Archived successfully' },
  restored: { kind: 'success', message: 'Restored successfully' },
  error: { kind: 'error', message: 'Something went wrong' },
  denied_write: { kind: 'error', message: 'You do not have permission to save that.' },
  party_merged: { kind: 'success', message: 'Duplicate merged into the original party' },
  merge_not_found: { kind: 'error', message: 'That duplicate is no longer open for merging' },
};

let listening = 0;
let waiting: { payload: StatusPayload; until: number } | null = null;

/** Fire from any client component: pushStatusToast({ message: 'Saved', kind: 'success' }) */
export function pushStatusToast(payload: StatusPayload) {
  if (typeof window === 'undefined') return;
  // On a slow device a button can work before the message area does; the message then waits for it instead of getting lost.
  if (!listening) {
    waiting = { payload, until: Date.now() + 15_000 };
    return;
  }
  window.dispatchEvent(new CustomEvent<StatusPayload>('bookone:status', { detail: payload }));
}

export function StatusToast() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [toast, setToast] = useState<StatusPayload | null>(null);

  function show(payload: StatusPayload) {
    setToast(payload);
    const ms = payload.durationMs ?? 3200;
    window.setTimeout(() => {
      setToast((current) => (current === payload || current?.message === payload.message ? null : current));
    }, ms);
  }

  useEffect(() => {
    if (searchParams.get('denied') === '1') {
      show({ kind: 'error', message: 'You do not have access to that screen.' });
      const params = new URLSearchParams(searchParams.toString());
      params.delete('denied');
      const next = params.toString();
      router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
      return;
    }
    const err = searchParams.get('err');
    if (err) {
      show({ kind: 'error', message: err.slice(0, 280) });
      const params = new URLSearchParams(searchParams.toString());
      params.delete('err');
      const next = params.toString();
      router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
      return;
    }
    const flash = searchParams.get('flash');
    if (!flash) return;
    const mapped = FLASH_MAP[flash] ?? { kind: 'success' as const, message: decodeURIComponent(flash.replace(/\+/g, ' ')) };
    show(mapped);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('flash');
    const next = params.toString();
    router.replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
  }, [searchParams, pathname, router]);

  useEffect(() => {
    function onStatus(event: Event) {
      const detail = (event as CustomEvent<StatusPayload>).detail;
      if (detail?.message) show(detail);
    }
    window.addEventListener('bookone:status', onStatus as EventListener);
    listening += 1;
    if (waiting && Date.now() < waiting.until) show(waiting.payload);
    waiting = null;
    return () => {
      listening -= 1;
      window.removeEventListener('bookone:status', onStatus as EventListener);
    };
  }, []);

  if (!toast) return null;

  const kind = toast.kind ?? 'success';
  const Icon = kind === 'error' ? XCircle : kind === 'info' ? Info : CheckCircle2;

  return (
    <div className={`status-toast status-toast-${kind}`} role="status" aria-live="polite" title={toast.message}>
      <Icon size={15} />
      <span>{toast.message}</span>
    </div>
  );
}
