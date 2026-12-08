'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { saveEventDecision } from '@/app/actions/review-portal';
import { CitationsEditor, blankCitation, type CitationDraft } from '@/components/review/citations-editor';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import type { SelectOption } from '@/components/ui/select-field';
import { TextAreaField } from '@/components/ui/text-field';

export function DecisionForm({ code, eventId, fingerprint, sources }: { code: string; eventId: string; fingerprint: string; sources: SelectOption[] }) {
  const router = useRouter();
  const [decision, setDecision] = useState<'' | 'approved' | 'not_approved'>('');
  const [reasoning, setReasoning] = useState('');
  const [proposedEntry, setProposedEntry] = useState('');
  const [citations, setCitations] = useState<CitationDraft[]>([blankCitation()]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaved('');
    setBusy(true);
    const res = await withFormPending(() => saveEventDecision({ code, eventId, fingerprint, decision, reasoning, proposedEntry, citations }));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setSaved(res.message);
    setDecision('');
    setReasoning('');
    setProposedEntry('');
    setCitations([blankCitation()]);
    router.refresh();
  }

  return (
    <form className="ux-card" onSubmit={submit} aria-label="Your decision" data-testid="review-decision-form">
      <div className="ux-card-head">
        <h2>Your decision</h2>
        <span>Recorded under your name; a later decision replaces it but both stay visible</span>
      </div>
      <div className="ux-card-body">
        <div className="review-choice" role="group" aria-label="Decision">
          <Button className="is-yes" aria-pressed={decision === 'approved'} onClick={() => setDecision('approved')}>
            Approve
          </Button>
          <Button className="is-no" aria-pressed={decision === 'not_approved'} onClick={() => setDecision('not_approved')}>
            Do not approve
          </Button>
        </div>
        <TextAreaField
          id="rv-reasoning"
          label="Reasoning"
          required
          rows={4}
          help="Why the entry is right or wrong, in your own words."
          value={reasoning}
          onChange={(e) => setReasoning(e.target.value)}
        />
        {decision === 'not_approved' ? (
          <TextAreaField
            id="rv-proposed"
            label="What the entry should be"
            required
            rows={4}
            help="Accounts, debit and credit amounts, and anything else that should change."
            value={proposedEntry}
            onChange={(e) => setProposedEntry(e.target.value)}
          />
        ) : null}
        <CitationsEditor idPrefix="rv-cite" sources={sources} value={citations} onChange={setCitations} required />
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p className="ux-muted" role="status">
            {saved}
          </p>
        ) : null}
        <div className="review-form-actions">
          <Button type="submit" variant="primary" disabled={busy || !decision}>
            Record decision
          </Button>
        </div>
      </div>
    </form>
  );
}
