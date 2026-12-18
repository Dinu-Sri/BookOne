'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CompanyAiView } from '@/app/actions/ai-settings';
import type { ShadowSummary } from '@/app/actions/ai-reconcile';
import { saveCompanyAi } from '@/app/actions/ai-settings';
import Link from 'next/link';
import { formatLKR2 } from '@/components/module/list-page';
import { fmtCredits } from '@/lib/ai-credits';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

const ROLE_LABEL = {
  main: { label: 'Answers (Ask the books)', help: 'Answers questions about the books.' },
  light: { label: 'Short jobs', help: 'Names chats and other small jobs.' },
  deep: { label: '"Think harder"', help: 'Used when someone asks the assistant to think harder. Uses more AI credits.' },
  reconcile: { label: 'Reconciliation agent', help: 'Suggests bank matches and entries for a person to confirm.' },
} as const;

const AGENT_LABEL: Record<string, string> = { ask_books: 'Ask the books', titles: 'Chat names', reconcile: 'Reconciliation agent' };

/** Company → AI Settings (docs/AI_AGENTS_DESIGN.md section 12). */
export function AiSettingsForm({ view, canWrite, shadow }: { view: CompanyAiView; canWrite: boolean; shadow?: ShadowSummary | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [enabled, setEnabled] = useState(view.enabled ? 'on' : 'off');
  const [ask, setAsk] = useState(view.askBooksEnabled ? 'on' : 'off');
  // Reconciliation agent: off, on when a person starts it, or also after each statement import; shadow keeps it hidden.
  const [recon, setRecon] = useState(!view.reconcileEnabled ? 'off' : view.reconcileAfterImport ? 'import' : 'button');
  const [reconShow, setReconShow] = useState(view.reconcileShadow ? 'shadow' : 'show');
  const [retention, setRetention] = useState(view.retentionDays === null ? 'keep' : String(view.retentionDays));
  const [limit, setLimit] = useState(view.ownerBudgetLkr === null ? '' : String(view.ownerBudgetLkr));
  const [roles, setRoles] = useState<Record<string, string>>(Object.fromEntries(view.roles.map((r) => [r.role, r.chosen[0] ?? ''])));
  const [error, setError] = useState<string | null>(null);
  const why = 'Your job cannot change the AI settings.';

  function nameOf(id: string): string {
    for (const r of view.roles) {
      const m = r.options.find((o) => o.id === id);
      if (m) return m.name;
    }
    return 'a model no longer offered';
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const lkr = limit.trim() === '' ? null : Number(limit.replace(/,/g, ''));
    if (lkr !== null && !Number.isFinite(lkr)) return setError('Enter the monthly limit in LKR, or leave it empty.');
    const input = {
      enabled: enabled === 'on',
      askBooksEnabled: ask === 'on',
      reconcileEnabled: recon !== 'off',
      reconcileAfterImport: recon === 'import',
      reconcileShadow: reconShow === 'shadow',
      retentionDays: retention === 'keep' ? null : Number(retention),
      ownerBudgetLkr: lkr,
      roles: roles as Record<'main' | 'light' | 'deep' | 'reconcile', string>,
      acceptNotice: false,
    };
    start(() => {
      void withFormPending(async () => {
        let r = await saveCompanyAi(input);
        if (r.ok && r.needsNotice) {
          const yes = await askConfirm({
            title: 'Send questions to another AI provider?',
            message: `${r.needsNotice.providers.join(' and ')} will receive the questions and the figures BookOne reads to answer them, and process them in their own country (shown under each model). Sri Lanka's Personal Data Protection Act No. 9 of 2022 covers sending personal data abroad. BookOne sends names and amounts, not phone numbers or ID numbers.`,
            confirmLabel: 'I agree, use it',
          });
          if (!yes) return;
          r = await saveCompanyAi({ ...input, acceptNotice: true });
        }
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: 'AI settings saved.' });
        router.refresh();
      });
    });
  }

  const c = view.credits;
  const pct = c.allowance > 0 ? Math.min(100, Math.round(((c.allowance - c.allowanceLeft) / c.allowance) * 100)) : 100;

  return (
    <div className="ai-settings">
      {!view.platformEnabled ? <p className="cr-ai-banner">BookOne has turned AI off for every company for now. These settings apply when it is back on.</p> : null}
      <section className="ux-card" aria-label="AI credits">
        <div className="ux-card-head">
          <h2>AI credits</h2>
          <span>1 credit = LKR 1 of AI use. {c.trial ? 'The trial includes its own credits.' : 'The allowance starts again on the 1st.'}</span>
        </div>
        <div className="ux-card-body ai-use">
          <p className="ai-use-figure">
            <strong>{fmtCredits(c.available)}</strong> credits left{' '}
            <Badge tone={view.meter.state === 'over' ? 'danger' : view.meter.state === 'near' ? 'warning' : 'neutral'}>
              {view.meter.state === 'over' ? 'Used up' : view.meter.state === 'near' ? 'Running low' : 'Ready'}
            </Badge>
          </p>
          <div className="ai-use-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} className={pct >= 100 ? 'is-over' : pct >= 80 ? 'is-near' : undefined} />
          </div>
          <ul className="ai-use-list">
            <li>
              <span>{c.trial ? 'Trial allowance' : `${view.monthLabel} allowance`}</span>
              <span>{fmtCredits(c.allowance)} given</span>
              <strong>{fmtCredits(c.allowanceLeft)} left</strong>
            </li>
            <li>
              <span>Bought credits</span>
              <span>used oldest first</span>
              <strong>{fmtCredits(c.purchasedLeft)} left</strong>
            </li>
            {c.owed > 0 ? (
              <li>
                <span>Over by the last answer</span>
                <span>paid by the next credits</span>
                <strong>{fmtCredits(c.owed)}</strong>
              </li>
            ) : null}
          </ul>
          {view.meter.message ? <p className="ux-muted cr-ai-note">{view.meter.message}</p> : null}
          <p className="ux-muted cr-ai-note">
            <Link href="/company/subscription">Buy more AI credits in Subscription</Link>
          </p>
        </div>
      </section>

      <section className="ux-card" aria-label={`Use in ${view.monthLabel}`}>
        <div className="ux-card-head">
          <h2>Use in {view.monthLabel}</h2>
          <span>Counted in Sri Lanka time</span>
        </div>
        <div className="ux-card-body ai-use">
          <p className="ai-use-figure">
            <strong>{formatLKR2(view.usedLkr)}</strong> provider cost this month
          </p>
          {view.usage.length ? (
            <ul className="ai-use-list">
              {view.usage.map((u) => (
                <li key={u.agent}>
                  <span>{AGENT_LABEL[u.agent] ?? u.agent}</span>
                  <span>{u.calls} calls</span>
                  <strong>{formatLKR2(u.costLkr)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ux-muted cr-ai-note">No AI use this month yet.</p>
          )}
        </div>
      </section>

      <form className="ux-card" onSubmit={save} aria-label="AI settings">
        <div className="ux-card-head">
          <h2>AI settings</h2>
          <span>The assistant only reads the books; it never posts or changes anything</span>
        </div>
        <div className="ux-card-body ux-form-grid ai-settings-grid">
          <SelectField
            id="ai-on"
            label="AI for this company"
            value={enabled}
            onChange={setEnabled}
            options={[
              { value: 'on', label: 'On' },
              { value: 'off', label: 'Off (no one can use AI)' },
            ]}
            disabled={!canWrite}
            disabledReason={why}
          />
          <SelectField
            id="ai-ask"
            label="Ask the books"
            value={ask}
            onChange={setAsk}
            options={[
              { value: 'on', label: 'On' },
              { value: 'off', label: 'Off' },
            ]}
            help="The assistant in the header (Ctrl+J). Each person sees only what their job can open."
            disabled={!canWrite || enabled === 'off'}
            disabledReason={enabled === 'off' ? 'AI is off for this company.' : why}
          />
          <SelectField
            id="ai-recon"
            label="Reconciliation agent"
            value={recon}
            onChange={setRecon}
            options={[
              { value: 'button', label: 'On, when someone starts it (recommended)' },
              { value: 'import', label: 'On, also after each statement import' },
              { value: 'off', label: 'Off' },
            ]}
            help="Suggests matches, entries and transfers in the reconciliation workbench. A person confirms every one; it never posts."
            disabled={!canWrite || enabled === 'off'}
            disabledReason={enabled === 'off' ? 'AI is off for this company.' : why}
          />
          <SelectField
            id="ai-recon-shadow"
            label="Agent suggestions"
            value={reconShow}
            onChange={setReconShow}
            options={[
              { value: 'show', label: 'Show in the workbench' },
              { value: 'shadow', label: 'Trial: keep hidden and compare' },
            ]}
            help={
              reconShow === 'shadow' && shadow && shadow.suggestions > 0
                ? `Trial so far: of ${shadow.suggestions} hidden suggestions, people decided ${shadow.agreed} the same way and ${shadow.differed} differently; ${shadow.open} are not decided yet.`
                : 'A trial runs the agent without showing its suggestions, to compare them with what your team confirms.'
            }
            disabled={!canWrite || enabled === 'off' || recon === 'off'}
            disabledReason={enabled === 'off' ? 'AI is off for this company.' : recon === 'off' ? 'The reconciliation agent is off.' : why}
          />
          <SelectField
            id="ai-keep"
            label="Keep chats for"
            value={retention}
            onChange={setRetention}
            options={[
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days (recommended)' },
              { value: '365', label: '1 year' },
              { value: 'keep', label: 'Keep until deleted' },
            ]}
            help="Counted from a chat's last message. Pinned chats stay. Chats are private to the person who asked."
            disabled={!canWrite}
            disabledReason={why}
          />
          <TextField
            id="ai-limit"
            label="Monthly limit (LKR)"
            inputMode="decimal"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="No limit"
            help="Optional. AI stops for the month once its use costs this much, even with credits left. Empty means no limit of your own."
            disabled={!canWrite}
          />
        </div>
        <div className="ux-card-head ai-settings-sub">
          <h2>Models</h2>
          <span>From the models BookOne has tested and approved for each job</span>
        </div>
        <div className="ux-card-body ux-form-grid ai-settings-grid">
          {view.roles.map((r) => {
            const chosen = r.options.find((o) => o.id === roles[r.role]);
            const defaultName = r.defaults.length ? nameOf(r.defaults[0]!) : 'none';
            const info = ROLE_LABEL[r.role as keyof typeof ROLE_LABEL];
            const shownModel = chosen ?? r.options.find((o) => o.id === r.defaults[0]);
            return (
              <SelectField
                key={r.role}
                id={`ai-role-${r.role}`}
                label={info?.label ?? r.role}
                value={roles[r.role] ?? ''}
                onChange={(v) => setRoles((x) => ({ ...x, [r.role]: v }))}
                options={[
                  { value: '', label: `BookOne's choice (${defaultName})` },
                  ...r.options.map((o) => ({ value: o.id, label: `${o.name} · ${o.providerName}` })),
                ]}
                help={`${info?.help ?? ''}${shownModel ? ` Data goes to: ${shownModel.dataLocation}.` : ''}`}
                disabled={!canWrite}
                disabledReason={why}
              />
            );
          })}
        </div>
        {view.providerNoticeAt ? (
          <p className="ux-muted cr-ai-note ai-settings-notice">
            The notice about other AI providers was accepted on {new Date(view.providerNoticeAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.
          </p>
        ) : null}
        {error ? (
          <p className="field-error ai-settings-msg" role="alert">
            {error}
          </p>
        ) : null}
        {canWrite ? (
          <div className="ux-card-foot">
            <Button type="submit" variant="primary" disabled={pending}>
              Save AI settings
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
