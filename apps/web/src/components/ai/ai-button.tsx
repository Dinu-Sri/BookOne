'use client';

/**
 * The header's AI button (docs/AI_AGENTS_DESIGN.md section 3.1): between the date or period selector and Notifications.
 * Ctrl+J (Cmd+J on a Mac) opens and closes the panel. The panel lives in the root layout so it stays open, and keeps its
 * chat streaming, while the person moves between screens; this button tells it which company is open.
 */
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/bookone-ui';
import { AiMark, type AiMarkState } from '@/components/ai/ai-mark';
import { AI_EVENT, aiPanelSignal, currentAiActivity, type AiPanelMessage } from '@/components/ai/ai-signal';

export function AiButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<AiMarkState>('idle');

  useEffect(() => {
    aiPanelSignal({ action: 'available', tenantId });
    setActivity(currentAiActivity());
    const onState = (e: Event) => {
      const m = (e as CustomEvent<AiPanelMessage>).detail;
      if (m.action === 'state') setOpen(m.open);
      if (m.action === 'activity') setActivity(m.state);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        aiPanelSignal({ action: 'toggle' });
      }
    };
    window.addEventListener(AI_EVENT, onState);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(AI_EVENT, onState);
      document.removeEventListener('keydown', onKey);
      aiPanelSignal({ action: 'unavailable' });
    };
  }, [tenantId]);

  return (
    <Button
      variant="secondary"
      className={`icon ai-header-btn${open ? ' is-on' : ''}`}
      aria-label="AI assistant (Ctrl+J)"
      title="AI assistant (Ctrl+J)"
      aria-pressed={open}
      onClick={() => aiPanelSignal({ action: 'toggle' })}
    >
      <AiMark size={20} state={activity} />
    </Button>
  );
}
