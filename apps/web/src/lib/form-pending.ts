/**
 * The "Working… please wait" busy state (AGENTS.md "Form busy overlay"). Pure module: FormBusyGuard listens for the
 * event; writes pair it on/off with withFormPending.
 */
export const FORM_PENDING_EVENT = 'bookone:form-pending';

let pendingNow = false;

export function emitFormPending(pending: boolean) {
  pendingNow = pending;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(FORM_PENDING_EVENT, { detail: pending }));
}

/** Pair pending on/off around client fetch / startTransition work. Prefer this over emitFormPending. */
export async function withFormPending<T>(work: () => Promise<T>): Promise<T> {
  emitFormPending(true);
  try {
    return await work();
  } finally {
    emitFormPending(false);
  }
}

/**
 * While BookOne asks the person something inside a write, the overlay must not cover the question.
 * Turns busy off and returns a function that turns it back on after the answer (no-op when nothing was running).
 */
export function pauseFormPending(): () => void {
  if (!pendingNow) return () => undefined;
  emitFormPending(false);
  return () => emitFormPending(true);
}
