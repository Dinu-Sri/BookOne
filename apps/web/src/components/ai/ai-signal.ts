/** Messages between the header's AI button (in each page's shell) and the AI panel (in the root layout). */
export const AI_EVENT = 'bookone:ai';

export type AiPanelMessage =
  | { action: 'available'; tenantId: string }
  | { action: 'unavailable' }
  | { action: 'toggle' }
  | { action: 'open'; prompt?: string }
  | { action: 'close' }
  /** From the panel: whether it is open, so the button shows pressed. */
  | { action: 'state'; open: boolean };

let availableTenant: string | null = null;
let panelOpen = false;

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
  window.dispatchEvent(new CustomEvent<AiPanelMessage>(AI_EVENT, { detail: message }));
}
