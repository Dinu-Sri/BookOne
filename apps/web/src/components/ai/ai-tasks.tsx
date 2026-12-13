'use client';

/**
 * The AI panel's Tasks tab (docs/AI_AGENTS_DESIGN.md section 3.4): background agent runs, newest first, with progress, Stop
 * and a link to review the suggestions. On a reconciliation screen it also offers to start the agent there.
 */
import Link from 'next/link';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { listAgentTasks, startReconcileAgent, stopReconcileAgent } from '@/app/actions/ai-reconcile';
import type { ReconTask } from '@/lib/ai-reconcile';
import { AiMark } from '@/components/ai/ai-mark';
import { RECON_AGENT_EVENT, taskSummary } from '@/components/reconciliation/reconciliation-ai';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';

const POLL_MS = 4000;
const RECON_PATH = /^\/(?:reconciliation\/session|cashbook\/recon)\/([0-9a-f-]{36})(?:$|[/?#])/i;

const STATUS: Record<ReconTask['status'], { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  running: { label: 'Working', tone: 'neutral' },
  done: { label: 'Done', tone: 'success' },
  stopped: { label: 'Stopped', tone: 'warning' },
  over_budget: { label: 'Limit reached', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
};

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The reconciliation id of the screen the person is on, if it is a reconciliation workbench. */
export function reconSessionOnScreen(pathname: string): string | null {
  return RECON_PATH.exec(pathname)?.[1] ?? null;
}

export function AiTasks({ pathname, onRunningChange }: { pathname: string; onRunningChange?: (running: boolean) => void }) {
  const [tasks, setTasks] = useState<ReconTask[] | null>(null);
  const [canStop, setCanStop] = useState(false);
  const [pending, start] = useTransition();
  const here = reconSessionOnScreen(pathname);

  const refresh = useCallback(async () => {
    const r = await listAgentTasks().catch(() => null);
    if (!r?.ok) return;
    setTasks(r.tasks);
    setCanStop(r.canStop);
  }, []);

  useEffect(() => {
    void refresh();
    const on = () => void refresh();
    window.addEventListener(RECON_AGENT_EVENT, on);
    return () => window.removeEventListener(RECON_AGENT_EVENT, on);
  }, [refresh]);

  const running = Boolean(tasks?.some((t) => t.status === 'running'));
  useEffect(() => {
    onRunningChange?.(running);
    return () => onRunningChange?.(false);
  }, [running, onRunningChange]);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [running, refresh]);

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) {
    start(() => {
      void withFormPending(async () => {
        const r = await fn();
        if (!r.ok) pushStatusToast({ kind: 'error', message: r.error ?? 'Could not do that.' });
        else {
          pushStatusToast({ kind: 'success', message: ok });
          window.dispatchEvent(new Event(RECON_AGENT_EVENT));
        }
        await refresh();
      });
    });
  }

  const hereRunning = here ? tasks?.some((t) => t.sessionId === here && t.status === 'running') : false;
  // Same words as the workbench header: once this reconciliation has a run, the button runs it again.
  const hereRan = here ? tasks?.some((t) => t.sessionId === here) : false;

  return (
    <div className="ai-tasks">
      {here && canStop ? (
        <div className="ai-task-here">
          <p>
            <strong>This reconciliation</strong>
            <span>The agent suggests matches, entries and transfers. You confirm each one in the workbench.</span>
          </p>
          <Button
            variant="secondary"
            type="button"
            disabled={pending || hereRunning}
            onClick={() => act(() => startReconcileAgent(here), 'The agent started. You can keep working.')}
          >
            {hereRunning ? 'Working…' : hereRan ? 'Run AI again' : 'Reconcile with AI'}
          </Button>
        </div>
      ) : null}

      {tasks === null ? (
        <p className="ai-thinking">Loading tasks…</p>
      ) : tasks.length === 0 ? (
        <div className="ai-empty">
          <AiMark size={40} />
          <p>No tasks yet. Background work, such as the reconciliation agent, shows here.</p>
        </div>
      ) : (
        <ul className="ai-task-list">
          {tasks.map((t) => {
            const s = STATUS[t.status];
            const pct = t.progress.total ? Math.min(100, Math.round((t.progress.done / t.progress.total) * 100)) : 0;
            return (
              <li key={t.runId} className={`ai-task is-${t.status}`}>
                <div className="ai-task-head">
                  {t.status === 'running' ? <AiMark size={20} state="tool" /> : null}
                  <strong title={`Reconcile ${t.bank}`}>Reconcile {t.bank}</strong>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </div>
                <p className="ai-task-meta">
                  {t.period} · {t.trigger === 'import' ? 'after an import' : 'started by a person'} · {when(t.startedAt)}
                  {t.shadow ? ' · trial (hidden)' : ''}
                </p>
                {t.status === 'running' ? (
                  <div className="ai-task-progress" aria-label={`${t.progress.done} of ${t.progress.total} lines`}>
                    <span className="ai-use-bar" aria-hidden>
                      <span style={{ width: `${pct}%` }} />
                    </span>
                    <small>
                      {t.progress.done} of {t.progress.total} lines
                    </small>
                  </div>
                ) : null}
                <p className="ai-task-sum">{taskSummary(t)}</p>
                <div className="ai-task-acts">
                  {t.status === 'running' && canStop ? (
                    <Button variant="ghost" type="button" disabled={pending} onClick={() => act(() => stopReconcileAgent(t.runId), 'Stopping the agent.')}>
                      Stop
                    </Button>
                  ) : null}
                  <Link className="button secondary" href={`/reconciliation/session/${t.sessionId}`}>
                    Review in workbench
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="ai-foot-note">Agents only suggest. Nothing reaches your books until a person confirms it.</p>
    </div>
  );
}
