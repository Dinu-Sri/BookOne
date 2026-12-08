'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { saveCaAnswer } from '@/app/actions/review-portal';
import { CitationsEditor, type CitationDraft } from '@/components/review/citations-editor';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import type { SelectOption } from '@/components/ui/select-field';
import { TextAreaField } from '@/components/ui/text-field';

export function CaAnswerForm({ code, questionId, sources }: { code: string; questionId: string; sources: SelectOption[] }) {
  const router = useRouter();
  const [answer, setAnswer] = useState('');
  const [citations, setCitations] = useState<CitationDraft[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res = await withFormPending(() => saveCaAnswer({ code, questionId, answer, citations }));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setAnswer('');
    setCitations([]);
    router.refresh();
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
      <TextAreaField id={`ca-${questionId}`} label="Your answer" rows={3} required value={answer} onChange={(e) => setAnswer(e.target.value)} />
      <CitationsEditor idPrefix={`ca-${questionId}-cite`} sources={sources} value={citations} onChange={setCitations} />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="review-form-actions">
        <Button type="submit" variant="primary" disabled={busy}>
          Save answer
        </Button>
      </div>
    </form>
  );
}
