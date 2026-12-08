'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { EXPERTISE_AREAS, MIN_PASSWORD_LENGTH, QUALIFICATION_TYPES } from '@bookone/coreguard/src/golden/review-constants';
import { completeReviewerSetup } from '@/app/actions/review-portal';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

type Qual = { kind: string; title: string; institution: string; year: string; membershipNo: string };
const blank = (): Qual => ({ kind: '', title: '', institution: '', year: '', membershipNo: '' });
const KIND_OPTIONS = Object.entries(QUALIFICATION_TYPES).map(([value, label]) => ({ value, label }));

export function ReviewerSetupForm({
  editing,
  initial,
}: {
  editing: boolean;
  initial?: { fullName: string; mobile: string; expertise: string[]; qualifications: Qual[] };
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  const [mobile, setMobile] = useState(initial?.mobile ?? '');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [expertise, setExpertise] = useState<string[]>(initial?.expertise ?? []);
  const [quals, setQuals] = useState<Qual[]>(initial?.qualifications.length ? initial.qualifications : [blank()]);
  const [declaration, setDeclaration] = useState(editing);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  const setQual = (i: number, patch: Partial<Qual>) => setQuals((q) => q.map((row, j) => (j === i ? { ...row, ...patch } : row)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaved('');
    setBusy(true);
    const res = await withFormPending(() =>
      completeReviewerSetup({
        fullName,
        mobile,
        password,
        password2,
        expertise,
        declaration,
        qualifications: quals.map((q) => ({
          kind: q.kind,
          title: q.title,
          institution: q.institution,
          year: q.year ? Number(q.year) : null,
          membershipNo: q.membershipNo,
        })),
      }),
    );
    setBusy(false);
    if (!res.ok) return setError(res.error);
    if (editing) {
      setSaved(res.message);
      setPassword('');
      setPassword2('');
      router.refresh();
    } else {
      router.replace('/review');
      router.refresh();
    }
  }

  return (
    <form className="ux-main" onSubmit={submit} data-testid="reviewer-setup-form">
      <section className="ux-card">
        <div className="ux-card-head">
          <h2>About you</h2>
        </div>
        <div className="ux-card-body">
          <div className="review-grid2">
            <TextField id="rv-name" label="Full name" required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
            <TextField
              id="rv-mobile"
              label="Mobile"
              required
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              autoComplete="tel"
              placeholder="+94 77 123 4567"
            />
            <TextField
              id="rv-pw"
              label={editing ? 'New password (leave blank to keep)' : 'Your own password'}
              type="password"
              required={!editing}
              autoComplete="new-password"
              help={`At least ${MIN_PASSWORD_LENGTH} characters. The temporary password stops working.`}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <TextField
              id="rv-pw2"
              label="Password again"
              type="password"
              required={!editing}
              autoComplete="new-password"
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Qualifications</h2>
          <span>Later reviewers see these next to your decisions</span>
        </div>
        <div className="ux-card-body">
          <div className="review-quals">
            {quals.map((q, i) => (
              <div className="review-qual" key={i}>
                <SelectField id={`rv-q${i}-kind`} label="Type" required value={q.kind} onChange={(v) => setQual(i, { kind: v })} options={KIND_OPTIONS} />
                <TextField
                  id={`rv-q${i}-title`}
                  label="Title"
                  required
                  placeholder="ACA, BSc Accounting"
                  value={q.title}
                  onChange={(e) => setQual(i, { title: e.target.value })}
                />
                <TextField id={`rv-q${i}-inst`} label="Institution" value={q.institution} onChange={(e) => setQual(i, { institution: e.target.value })} />
                <TextField
                  id={`rv-q${i}-year`}
                  label="Year"
                  inputMode="numeric"
                  maxLength={4}
                  value={q.year}
                  onChange={(e) => setQual(i, { year: e.target.value.replace(/\D/g, '') })}
                />
                <TextField
                  id={`rv-q${i}-no`}
                  label="Membership no."
                  value={q.membershipNo}
                  onChange={(e) => setQual(i, { membershipNo: e.target.value })}
                />
                <Button variant="ghost" onClick={() => setQuals((all) => all.filter((_, j) => j !== i))} disabled={quals.length === 1} aria-label={`Remove qualification ${i + 1}`}>
                  Remove
                </Button>
              </div>
            ))}
          </div>
          <div>
            <Button onClick={() => setQuals((all) => [...all, blank()])}>Add another qualification</Button>
          </div>
        </div>
      </section>

      <section className="ux-card">
        <div className="ux-card-head">
          <h2>Areas of expertise</h2>
        </div>
        <div className="ux-card-body">
          <div className="review-checks">
            {Object.entries(EXPERTISE_AREAS).map(([value, label]) => (
              <label key={value}>
                <input
                  type="checkbox"
                  checked={expertise.includes(value)}
                  onChange={(e) => setExpertise((all) => (e.target.checked ? [...all, value] : all.filter((x) => x !== value)))}
                />
                {label}
              </label>
            ))}
          </div>
          {!editing ? (
            <label className="review-declare">
              <input type="checkbox" checked={declaration} onChange={(e) => setDeclaration(e.target.checked)} />
              <span>
                I review these fictional companies in my own professional judgement. Each decision I make is recorded under my name with my
                qualifications and cannot be changed afterwards; I can only add a newer decision. I have no conflict of interest with BookOne
                that I have not told the owner about.
              </span>
            </label>
          ) : null}
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          {saved ? <p className="ux-muted" role="status">{saved}</p> : null}
          <div className="review-form-actions">
            <Button type="submit" variant="primary" disabled={busy}>
              {editing ? 'Save profile' : 'Finish setting up'}
            </Button>
          </div>
        </div>
      </section>
    </form>
  );
}
