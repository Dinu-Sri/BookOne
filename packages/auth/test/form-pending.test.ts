import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pauseFormPending, withFormPending } from '../../../apps/web/src/lib/form-pending';

/**
 * Staging 2026-12-09: the "Working… please wait" overlay covered a confirm dialog asked inside a write (Finish counting,
 * Recount, cheque returned), so the dialog's buttons could not be clicked for 45 seconds. A question pauses the busy state.
 */
describe('busy state around a question', () => {
  const seen: boolean[] = [];
  const target = new EventTarget();
  const listen = (e: Event) => seen.push(Boolean((e as CustomEvent).detail));
  beforeEach(() => {
    seen.length = 0;
    (globalThis as { window?: unknown }).window = target;
    target.addEventListener('bookone:form-pending', listen);
  });
  afterEach(() => {
    target.removeEventListener('bookone:form-pending', listen);
    delete (globalThis as { window?: unknown }).window;
  });

  it('turns busy off while the question is open and back on after the answer', async () => {
    await withFormPending(async () => {
      const resume = pauseFormPending();
      expect(seen).toEqual([true, false]);
      resume();
    });
    expect(seen).toEqual([true, false, true, false]);
  });

  it('does nothing when no write is running', () => {
    pauseFormPending()();
    expect(seen).toEqual([]);
  });
});
