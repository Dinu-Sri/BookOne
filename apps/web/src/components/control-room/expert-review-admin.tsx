'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { INVITE_VALIDITY } from '@bookone/coreguard/src/golden/review-constants';
import {
  addReviewSource,
  archiveReviewSource,
  inviteExpert,
  resolveDispute,
  revokeInvite,
  setExpertAccess,
  signOffAnswerKey,
  suggestTemporaryPassword,
} from '@/app/actions/expert-review-admin';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';

const VALIDITY_OPTIONS = Object.entries(INVITE_VALIDITY).map(([value, v]) => ({ value, label: v.label }));

function Feedback({ error, ok }: { error: string; ok: string }) {
  if (error) {
    return (
      <p className="form-error" role="alert">
        {error}
      </p>
    );
  }
  return ok ? (
    <p className="ux-muted" role="status">
      {ok}
    </p>
  ) : null;
}

/** Invite form: email, a temporary password (suggested, editable) and how long it works. */
export function InviteExpertForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [validity, setValidity] = useState('7d');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [sent, setSent] = useState<{ link: string; password: string; emailSent: boolean; email: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  async function suggest() {
    setPassword(await suggestTemporaryPassword());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setOk('');
    setSent(null);
    setBusy(true);
    const res = await withFormPending(() => inviteExpert({ email, tempPassword: password, validity }));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setOk(res.message);
    setSent({ link: res.link, password, emailSent: res.emailSent, email });
    setEmail('');
    setPassword('');
    setCopied(false);
    router.refresh();
  }

  async function copy() {
    if (!sent) return;
    const v = INVITE_VALIDITY[validity as keyof typeof INVITE_VALIDITY]?.label.toLowerCase() ?? '';
    await navigator.clipboard.writeText(`BookOne expert review\nOpen: ${sent.link}\nEmail: ${sent.email}\nTemporary password: ${sent.password}\nValid for: ${v}, once.`);
    setCopied(true);
  }

  return (
    <form className="ux-card" onSubmit={submit} aria-label="Invite an expert" data-testid="invite-expert-form">
      <div className="ux-card-head">
        <h2>Invite an expert</h2>
        <span>They get a sign-in link and a one-time password</span>
      </div>
      <div className="ux-card-body">
        <div className="review-grid2">
          <TextField id="inv-email" label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          <SelectField id="inv-validity" label="Temporary password works for" value={validity} onChange={setValidity} options={VALIDITY_OPTIONS} />
        </div>
        <div className="review-cite" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', background: 'none', border: 0, padding: 0 }}>
          <TextField
            id="inv-password"
            label="Temporary password"
            required
            minLength={12}
            autoComplete="off"
            help="At least 12 characters. It works once; the expert then sets their own."
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button onClick={suggest} style={{ alignSelf: 'start', marginTop: 24 }}>
            Suggest one
          </Button>
        </div>
        <Feedback error={error} ok={ok} />
        {sent && !sent.emailSent ? (
          <div className="ux-copy">
            <code>
              {sent.link} · {sent.email}
            </code>
            <Button onClick={copy}>{copied ? 'Copied' : 'Copy link and password'}</Button>
          </div>
        ) : null}
        <div className="review-form-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            Send invitation
          </Button>
        </div>
      </div>
    </form>
  );
}

export function ExpertActions({ expertId, status, inviteOpen }: { expertId: string; status: string; inviteOpen: boolean }) {
  const router = useRouter();
  const [error, setError] = useState('');
  async function run(work: () => Promise<{ ok: boolean; error?: string }>) {
    setError('');
    const res = await withFormPending(work);
    if (!res.ok) setError(res.error ?? 'That did not work.');
    router.refresh();
  }
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
      {inviteOpen ? (
        <Button variant="ghost" onClick={() => run(() => revokeInvite(expertId))}>
          Revoke invitation
        </Button>
      ) : null}
      {status === 'suspended' ? (
        <Button variant="ghost" onClick={() => run(() => setExpertAccess(expertId, false))}>
          Restore access
        </Button>
      ) : (
        <Button
          variant="ghost"
          onClick={async () => {
            if (await askConfirm({ title: 'Suspend this expert?', message: 'They are signed out and cannot sign in. Their decisions stay.', confirmLabel: 'Suspend', tone: 'danger' }))
              await run(() => setExpertAccess(expertId, true));
          }}
        >
          Suspend
        </Button>
      )}
      {error ? (
        <span className="form-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Adds a standard: title, issuer, version, effective date, and a PDF and/or a link. */
export function AddSourceForm({ storage }: { storage: boolean }) {
  const router = useRouter();
  const [effectiveDate, setEffectiveDate] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    data.set('effectiveDate', effectiveDate);
    setError('');
    setOk('');
    setBusy(true);
    const res = await withFormPending(() => addReviewSource(data));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setOk(res.message);
    form.reset();
    setEffectiveDate('');
    router.refresh();
  }
  return (
    <form className="ux-card" onSubmit={submit} aria-label="Add a standard" data-testid="add-source-form">
      <div className="ux-card-head">
        <h2>Add a standard</h2>
        <span>Experts cite these and can download them</span>
      </div>
      <div className="ux-card-body">
        <div className="review-grid2">
          <TextField id="src-title" name="title" label="Title" required placeholder="LKAS 2 Inventories" />
          <TextField id="src-issuer" name="issuer" label="Issued by" placeholder="CA Sri Lanka, Inland Revenue" />
          <TextField id="src-version" name="versionLabel" label="Version" placeholder="2024 edition, amended by Act No. 4 of 2025" />
          <DateField id="src-date" label="Effective from" value={effectiveDate} onChange={setEffectiveDate} allowBlank />
          <TextField id="src-url" name="url" label="Link" type="url" placeholder="https://" />
          <div className="field">
            <label htmlFor="src-file">PDF file</label>
            <input id="src-file" name="file" type="file" accept="application/pdf,.pdf" className="input" disabled={!storage} />
            <p className="field-help">{storage ? 'Up to 25 MB.' : 'File storage is not set up on this server. Give a link instead.'}</p>
          </div>
        </div>
        <Feedback error={error} ok={ok} />
        <div className="review-form-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            Add to library
          </Button>
        </div>
      </div>
    </form>
  );
}

export function SourceArchiveButton({ sourceId, archived }: { sourceId: string; archived: boolean }) {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      onClick={async () => {
        await withFormPending(() => archiveReviewSource(sourceId, !archived));
        router.refresh();
      }}
    >
      {archived ? 'Restore' : 'Archive'}
    </Button>
  );
}

export function ResolveDisputeForm({ code, eventId }: { code: string; eventId: string }) {
  const router = useRouter();
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const res = await withFormPending(() => resolveDispute({ code, eventId, decision, reason }));
    if (!res.ok) return setError(res.error);
    router.refresh();
  }
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
      <SelectField
        id={`res-${code}-${eventId}`}
        label="How to settle it"
        required
        value={decision}
        onChange={setDecision}
        options={[
          { value: 'accept_approvals', label: 'Keep the answer key (the approvals stand)' },
          { value: 'key_corrected', label: 'Correct the answer key (it is reviewed again)' },
        ]}
      />
      <TextAreaField id={`res-${code}-${eventId}-why`} label="Why" rows={2} required value={reason} onChange={(e) => setReason(e.target.value)} />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="review-form-actions">
        <Button type="submit" variant="primary">
          Settle
        </Button>
      </div>
    </form>
  );
}

export function SignOffButton({ code, ready }: { code: string; ready: boolean }) {
  const router = useRouter();
  const [error, setError] = useState('');
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <Button
        disabled={!ready}
        title={ready ? undefined : 'Every event must be certified first'}
        onClick={async () => {
          if (!(await askConfirm({ title: `Sign off the ${code} answer key?`, message: 'This records that this version is certified by the experts who approved it.', confirmLabel: 'Sign off' }))) return;
          const res = await withFormPending(() => signOffAnswerKey(code));
          if (!res.ok) setError(res.error);
          router.refresh();
        }}
      >
        Sign off
      </Button>
      {error ? <span className="form-error">{error}</span> : null}
    </span>
  );
}
