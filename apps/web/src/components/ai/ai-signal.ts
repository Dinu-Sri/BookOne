/** Messages between the header's AI button (in each page's shell) and the AI panel (in the root layout). */
import type { AiMarkState } from '@/components/ai/ai-mark';

export const AI_EVENT = 'bookone:ai';

export type AiPanelMessage =
  | { action: 'available'; tenantId: string }
  | { action: 'unavailable' }
  | { action: 'toggle' }
  | { action: 'open'; prompt?: string }
  | { action: 'close' }
  /** From the panel: whether it is open, so the button shows pressed. */
  | { action: 'state'; open: boolean }
  /** From the panel: what the current run is doing, so the header's mark moves with it. */
  | { action: 'activity'; state: AiMarkState };

let availableTenant: string | null = null;
let panelOpen = false;
let activity: AiMarkState = 'idle';

/** What the panel's run is doing now, for a header button that mounts mid-run (each page has its own shell). */
export function currentAiActivity(): AiMarkState {
  return activity;
}

/** Whether the panel is open now, for a shell that mounts after the panel said so (each page has its own shell). */
export function currentAiOpen(): boolean {
  return panelOpen;
}

/** The company whose shell is on screen now, for a panel that starts listening after the button announced it. */
export function currentAiTenant(): string | null {
  return availableTenant;
}

export function aiPanelSignal(message: AiPanelMessage): void {
  if (typeof window === 'undefined') return;
  if (message.action === 'available') availableTenant = message.tenantId;
  if (message.action === 'unavailable') availableTenant = null;
  if (message.action === 'state') panelOpen = message.open;
  if (message.action === 'activity') activity = message.state;
  window.dispatchEvent(new CustomEvent<AiPanelMessage>(AI_EVENT, { detail: message }));
}
