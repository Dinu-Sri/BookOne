'use client';

import { useState } from 'react';
import { ROLE_STATUS, SUPPORT_LINK_STATUS } from '@bookone/partners';
import { answerLinkAction, applyForSupportAction, inviteCompanyAction, leaveLinkAction, saveSupportProfileAction, withdrawLinkAction } from '@/app/actions/support';
import { day, useSupportWrite } from '@/components/support/use-write';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import type { SupportLink, SupportProfile } from '@/lib/support-links';

const LANGUAGES = ['English', 'Sinhala', 'Tamil'];

/** Partner Hub → Profile → Support: apply for the support role, and what companies see when they choose (design 7, 10.2). */
export function SupportRolePanel({
  status,
  profile,
  terms,
  canEdit,
}: {
  /** The support role's status, or null when not applied. */
  status: string | null;
  profile: SupportProfile | null;
  terms: { id: string; title: string; version: number; body: string } | null;
  canEdit: boolean;
}) {
  const { write, busy } = useSupportWrite();
  const [summary, setSummary] = useState(profile?.summary ?? '');
  const [languages, setLanguages] = useState<string[]>(profile?.languages ?? ['English']);
  const [industries, setIndustries] = useState(profile?.industries.join(', ') ?? '');
  const [listed, setListed] = useState(profile?.listed === false ? 'no' : 'yes');
  const [agree, setAgree] = useState(false);
  const applying = status === null;
  return (
    <form
      className="ux-card support-form"
      aria-label="Support"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.set('side', 'partner');
        fd.set('summary', summary);
        fd.set('industries', industries);
        fd.set('listed', listed);
        for (const l of languages) fd.append('languages', l);
        if (applying) fd.set('termsId', agree && terms ? terms.id : '');
        void write(applying ? applyForSupportAction : saveSupportProfileAction, fd);
      }}
    >
      <div className="ux-card-head">
        <h2>{applying ? 'Become a support partner' : 'Support profile'}</h2>
        <span>{status ? <Badge tone={ROLE_STATUS[status]?.tone ?? 'neutral'}>{ROLE_STATUS[status]?.label ?? status}</Badge> : 'Answer the questions of the companies that choose you'}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <TextAreaField id="support-summary" label="What you help with" value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} maxLength={600} help="Companies read this when they choose a support partner." disabled={!canEdit} />
        <div className="field">
          <span id="support-languages" className="support-group-label">Languages</span>
          <div className="support-checks" role="group" aria-labelledby="support-languages">
            {LANGUAGES.map((l) => (
              <label key={l}>
                <input type="checkbox" checked={languages.includes(l)} disabled={!canEdit} onChange={(e) => setLanguages(e.target.checked ? [...languages, l] : languages.filter((x) => x !== l))} /> {l}
              </label>
            ))}
          </div>
        </div>
        <div className="hub-grid">
          <TextField id="support-industries" label="Trades you know (optional)" value={industries} onChange={(e) => setIndustries(e.target.value)} maxLength={300} help="With commas: retail, restaurants" disabled={!canEdit} />
          <SelectField
            id="support-listed"
            label="In the list companies choose from"
            value={listed}
            onChange={setListed}
            disabled={!canEdit}
            options={[
              { value: 'yes', label: 'Yes' },
              { value: 'no', label: 'No, I invite companies myself' },
            ]}
          />
        </div>
        {applying && terms ? (
          <div className="hub-terms">
            <h3>
              {terms.title} <span className="muted-line">version {terms.version}</span>
            </h3>
            <div className="hub-terms-text" tabIndex={0}>
              {terms.body}
            </div>
            <div className="support-checks">
              <label>
                <input type="checkbox" checked={agree} disabled={!canEdit} onChange={(e) => setAgree(e.target.checked)} /> We accept these terms
              </label>
            </div>
          </div>
        ) : null}
        {canEdit ? (
          <div className="support-actions">
            <Button variant="primary" type="submit" disabled={busy || languages.length === 0 || summary.trim().length < 20 || (applying && !agree)}>
              {applying ? 'Apply' : 'Save'}
            </Button>
          </div>
        ) : (
          <p className="muted-line">An owner or admin of an active partnership, with two-factor sign-in on, changes this.</p>
        )}
      </div>
    </form>
  );
}

/** Partner Hub → Clients: companies that asked this partner for support, invitations sent, and the companies it supports. */
export function SupportCompanies({ links, canDecide }: { links: SupportLink[]; canDecide: boolean }) {
  const { write, busy } = useSupportWrite();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const live = links.filter((l) => ['proposed', 'scheduled', 'active'].includes(l.status));
  async function end(l: SupportLink) {
    const reason = await askText({
      title: `Stop supporting ${l.tenantName}?`,
      message: 'Its tickets go to BookOne. If it pays for a plan, this happens at its next billing period.',
      label: 'Why',
      confirmLabel: 'Stop',
      tone: 'danger',
    });
    if (reason !== null) await write(leaveLinkAction, { side: 'partner', linkId: l.id, reason });
  }
  return (
    <section className="ux-card" aria-label="Companies you support">
      <div className="ux-card-head">
        <h2>Companies you support</h2>
        <span>Their tickets come to you first</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        {live.length ? (
          <PagedTable
            head={
              <tr>
                <th>Company</th>
                <th>Status</th>
                <th>From</th>
                <th aria-label="Actions" />
              </tr>
            }
            rows={live.map((l) => (
              <tr key={l.id}>
                <td className="asset-wrap">
                  {l.tenantName}
                  <div className="muted-line">{l.note ?? (l.proposedByKind === 'company' ? 'It asked you' : 'You invited it')}</div>
                </td>
                <td>
                  <Badge tone={SUPPORT_LINK_STATUS[l.status]?.tone ?? 'neutral'}>{l.status === 'proposed' && l.proposedByKind === 'company' ? 'Asks you' : SUPPORT_LINK_STATUS[l.status]?.label}</Badge>
                </td>
                <td className="billing-nowrap">
                  {l.status === 'proposed' ? `Since ${day(l.createdAt)}` : day(l.startsOn)}
                  {l.endsOn ? ` until ${day(l.endsOn)}` : ''}
                </td>
                <td className="hub-row-actions">
                  {canDecide && l.status === 'proposed' && l.proposedByKind === 'company' ? (
                    <>
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(answerLinkAction, { side: 'partner', linkId: l.id, accept: 'yes' })}>
                        Accept
                      </Button>
                      <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(answerLinkAction, { side: 'partner', linkId: l.id, accept: 'no' })}>
                        Decline
                      </Button>
                    </>
                  ) : null}
                  {canDecide && l.status === 'proposed' && l.proposedByKind === 'partner' ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(withdrawLinkAction, { side: 'partner', linkId: l.id })}>
                      Withdraw
                    </Button>
                  ) : null}
                  {canDecide && l.status === 'active' && !l.endsOn ? (
                    <Button variant="ghost" type="button" disabled={busy} onClick={() => void end(l)}>
                      Stop
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          />
        ) : (
          <p className="muted-line">None yet. Invite a company below, or a company finds you in Company → Support partner.</p>
        )}
        {canDecide ? (
          <form
            className="stack"
            style={{ gap: 12 }}
            aria-label="Invite a company"
            onSubmit={(e) => {
              e.preventDefault();
              void write(inviteCompanyAction, { side: 'partner', email, note }, () => {
                setEmail('');
                setNote('');
              });
            }}
          >
            <div className="hub-grid">
              <TextField id="invite-email" label="Invite a company: its owner's email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} />
              <TextField id="invite-note" label="Message (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </div>
            <div className="support-actions">
              <Button variant="secondary" type="submit" disabled={busy || !email.trim()}>
                Invite
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
