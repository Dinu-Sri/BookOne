'use client';

/**
 * The reconciliation agent in the workbench (docs/AI_AGENTS_DESIGN.md section 5): start it, watch its progress, stop it,
 * set a suggestion aside ("Not right"), and save or dismiss the rules it proposes. Everything it suggests still waits for a
 * person to confirm in the compare board.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import {
  decideReconRule,
  getReconAgentState,
  listReconRules,
  rejectAiSuggestion,
  startReconcileAgent,
  stopReconcileAgent,
  type ReconAgentState,
  type ReconRuleRow,
} from '@/app/actions/ai-reconcile';
import { AiMark, type AiMarkMoment } from '@/components/ai/ai-mark';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

const POLL_MS = 3000;

/** Tells open workbenches and the Tasks tab that a run started or stopped, so both show it at once. */
export const RECON_AGENT_EVENT = 'bookone:recon-agent';

function kindWord(kind: string, n: number): string {
  switch (kind) {
    case 'match':
      return n === 1 ? 'match' : 'matches';
    case 'create':
      return 'to add';
    case 'transfer':
      return n === 1 ? 'transfer' : 'transfers';
    case 'outstanding':
      return 'waiting';
    case 'duplicate':
      return 'imported twice';
    default:
      return 'unclear';
  }
}

/** One line on what the latest run did. */
export function taskSummary(t: NonNullable<ReconAgentState['task']>): string {
  const p = t.progress;
  const kinds = Object.entries(p.byKind)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => `${n} ${kindWord(k, n ?? 0)}`)
    .join(', ');
  const made = t.shadow ? `${p.shadow} hidden suggestions (trial)` : `${p.suggested} suggestion${p.suggested === 1 ? '' : 's'}`;
  const rules = p.rules ? `, ${p.rules} rule${p.rules === 1 ? '' : 's'} proposed` : '';
  return `${made}${kinds && !t.shadow ? ` (${kinds})` : ''}${rules}`;
}

/**
 * "Reconcile with AI" in the workbench header, and the agent's progress while it works. Calls `onSuggestions` when a run
 * finishes, so the board reloads with the suggestions.
 */
export function ReconAgentButton({ sessionId, finished, onSuggestions }: { sessionId: string; finished: boolean; onSuggestions: () => void }) {
  const [state, setState] = useState<ReconAgentState | null>(null);
  const [pending, start] = useTransition();
  const [moment, setMoment] = useState<AiMarkMoment | null>(null);
  const wasRunning = useRef(false);

  const refresh = useCallback(async () => {
    const s = await getReconAgentState(sessionId).catch(() => null);
    if (!s) return;
    setState(s);
    const running = s.task?.status === 'running';
    if (wasRunning.current && !running) {
      onSuggestions();
      const t = s.task;
      if (t?.status === 'done' && (t.progress.suggested > 0 || t.progress.shadow > 0)) {
        setMoment('matched');
        pushStatusToast({ kind: 'success', message: `The agent finished: ${taskSummary(t)}. Check each one before confirming.` });
      } else if (t && t.status !== 'done') {
        pushStatusToast({ kind: t.status === 'stopped' ? 'info' : 'error', message: stopMessage(t.status, t.error) });
      }
    }
    wasRunning.current = running;
  }, [sessionId, onSuggestions]);

  useEffect(() => {
    void refresh();
    const on = () => void refresh();
    window.addEventListener(RECON_AGENT_EVENT, on);
    return () => window.removeEventListener(RECON_AGENT_EVENT, on);
  }, [refresh]);

  const running = state?.task?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [running, refresh]);

  useEffect(() => {
    if (!moment) return;
    const id = window.setTimeout(() => setMoment(null), 2400);
    return () => window.clearTimeout(id);
  }, [moment]);

  if (!state || finished) return null;
  // Companies without AI (or with it turned off) see nothing of the agent.
  if (!state.available && state.task?.status !== 'running') return null;

  function begin() {
    start(() => {
      void withFormPending(async () => {
        const r = await startReconcileAgent(sessionId);
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        wasRunning.current = true;
        window.dispatchEvent(new Event(RECON_AGENT_EVENT));
        await refresh();
      });
    });
  }

  function stop() {
    const id = state?.task?.runId;
    if (!id) return;
    start(() => {
      void withFormPending(async () => {
        const r = await stopReconcileAgent(id);
        if (!r.ok) pushStatusToast({ kind: 'error', message: r.error });
        window.dispatchEvent(new Event(RECON_AGENT_EVENT));
        await refresh();
      });
    });
  }

  if (running && state.task) {
    const p = state.task.progress;
    return (
      <div className="brc-ai-run" role="status" aria-live="polite">
        <AiMark state="tool" size={22} />
        <span>
          <strong>AI is working</strong>
          <small>
            {p.done} of {p.total} lines · {state.shadow ? `${p.shadow} hidden` : `${p.suggested} suggested`}
          </small>
        </span>
        <Button variant="ghost" type="button" disabled={pending} onClick={stop}>
          Stop
        </Button>
      </div>
    );
  }

  return (
    <span className="brc-ai-start">
      {moment ? <AiMark state="done" moment={moment} size={22} /> : null}
      <Button
        variant="secondary"
        type="button"
        disabled={pending || Boolean(state.blocked)}
        title={state.blocked ?? 'The agent suggests matches, entries and transfers. You confirm each one.'}
        onClick={begin}
        data-testid="brc-ai-start"
      >
        {state.task ? 'Run AI again' : 'Reconcile with AI'}
      </Button>
    </span>
  );
}

function stopMessage(status: string, error: string | null): string {
  if (status === 'over_budget') return "The agent stopped: the month's AI limit was reached.";
  if (status === 'stopped') {
    if (error === 'step_limit' || error === 'time_limit') return 'The agent stopped at its limit. Its suggestions so far are on the board; run it again for the rest.';
    return 'The agent was stopped. Its suggestions so far are on the board.';
  }
  return 'The agent could not finish. Its suggestions so far are on the board.';
}

/** "Not right": sets an AI or saved-rule suggestion aside, with an optional reason. */
export function AiRejectDialog({ caseId, by, onClose, onDone }: { caseId: string | null; by: 'ai' | 'rule'; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [pending, start] = useTransition();
  useEffect(() => setReason(''), [caseId]);
  return (
    <ConfirmDialog
      open={Boolean(caseId)}
      title={by === 'ai' ? 'Set this AI suggestion aside?' : 'Set this saved-rule suggestion aside?'}
      message="The line goes back to your to-do list, as if nothing had been suggested. Nothing is recorded in your books."
      confirmLabel="Set aside"
      tone="warning"
      busy={pending}
      onCancel={onClose}
      onConfirm={() => {
        if (!caseId) return;
        start(() => {
          void withFormPending(async () => {
            const r = await rejectAiSuggestion({ caseId, reason });
            if (!r.ok) {
              pushStatusToast({ kind: 'error', message: r.error });
              return;
            }
            pushStatusToast({ kind: 'success', message: 'Suggestion set aside.' });
            onClose();
            onDone();
          });
        });
      }}
    >
      <div className="brc-reject-field">
        <TextField
          id="brc-ai-reason"
        label="What is wrong? (optional)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="For example: this is the March rent, not February's"
          help="Helps BookOne test and improve the agent. Not shown to other people."
        />
      </div>
    </ConfirmDialog>
  );
}

/** Rules the agent proposed for this bank account: save one and the rules engine handles that pattern from now on. */
export function useReconRules(sessionId: string) {
  const [rules, setRules] = useState<ReconRuleRow[]>([]);
  const reload = useCallback(() => {
    void listReconRules(sessionId)
      .then(setRules)
      .catch(() => setRules([]));
  }, [sessionId]);
  useEffect(() => reload(), [reload]);
  return { rules, reload };
}

export function AiRulesDialog({
  open,
  rules,
  onClose,
  onChanged,
}: {
  open: boolean;
  rules: ReconRuleRow[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [pending, start] = useTransition();
  const proposed = rules.filter((r) => r.status === 'proposed');
  const active = rules.filter((r) => r.status === 'active');

  function decide(ruleId: string, decision: 'active' | 'dismissed' | 'retired', ok: string) {
    start(() => {
      void withFormPending(async () => {
        const r = await decideReconRule({ ruleId, decision });
        if (!r.ok) {
          pushStatusToast({ kind: 'error', message: r.error });
          return;
        }
        pushStatusToast({ kind: 'success', message: ok });
        onChanged();
      });
    });
  }

  const row = (r: ReconRuleRow) => (
    <li key={r.id} className="brc-rule">
      <div>
        <strong>
          “{r.contains}” {r.direction === 'in' ? 'money in' : 'money out'} → {r.accountCode}
          {r.accountName ? ` · ${r.accountName}` : ''}
        </strong>
        <small>
          {r.source === 'ai' ? `Proposed by the agent${r.exampleCount ? ` after ${r.exampleCount} lines` : ''}` : 'Saved by a person'}
          {r.note ? ` · ${r.note}` : ''}
        </small>
      </div>
      <div className="brc-rule-actions">
        {r.status === 'proposed' ? (
          <>
            <Button variant="ghost" type="button" disabled={pending} onClick={() => decide(r.id, 'dismissed', 'Rule dismissed.')}>
              Dismiss
            </Button>
            <Button variant="secondary" type="button" disabled={pending} onClick={() => decide(r.id, 'active', 'Rule saved. It applies when suggestions are rebuilt.')}>
              Save rule
            </Button>
          </>
        ) : (
          <Button variant="ghost" type="button" disabled={pending} onClick={() => decide(r.id, 'retired', 'Rule removed.')}>
            Remove
          </Button>
        )}
      </div>
    </li>
  );

  return (
    <ConfirmDialog open={open} title="Rules for this bank account" confirmLabel="Done" cancelLabel="Close" tone="primary" busy={pending} onCancel={onClose} onConfirm={onClose}>
      <div className="brc-rules">
        <p className="field-help">
          A saved rule fills in the account for bank lines whose narration contains its text. A person still confirms each line.
        </p>
        {proposed.length ? (
          <>
            <h3>Proposed</h3>
            <ul>{proposed.map(row)}</ul>
          </>
        ) : null}
        {active.length ? (
          <>
            <h3>Saved</h3>
            <ul>{active.map(row)}</ul>
          </>
        ) : null}
        {!proposed.length && !active.length ? <p className="ux-muted">No rules yet.</p> : null}
      </div>
    </ConfirmDialog>
  );
}
