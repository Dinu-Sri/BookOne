'use client';

import { useState } from 'react';
import { TICKET_CATEGORY, TICKET_PRIORITY, ticketStatus } from '@bookone/partners';
import { openBooksAction } from '@/app/actions/access-grants';
import { openAsBookOneAction, ticketAction } from '@/app/actions/support';
import { TicketFiles } from '@/components/support/ticket-files';
import { DueText, type TicketSide } from '@/components/support/ticket-list';
import { day, dayTime, useSupportWrite } from '@/components/support/use-write';
import { askConfirm, askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import type { TicketDetail } from '@/lib/support-tickets';

const WHO: Record<string, string> = { company: 'Company', partner: 'Support partner', bookone: 'BookOne', system: 'BookOne' };

type Act = (op: string, body: string, extra?: Record<string, string>, after?: () => void) => void;

function Reply({ t, side, act, busy, canWrite }: { t: TicketDetail; side: TicketSide; act: (fd: FormData, after: () => void) => void; busy: boolean; canWrite: boolean }) {
  const [body, setBody] = useState('');
  const [mode, setMode] = useState('customer');
  const [files, setFiles] = useState<File[]>([]);
  if (!canWrite) return null;
  const staff = side !== 'company';
  const options = [
    { value: 'customer', label: 'Answer, and wait for the company' },
    { value: 'working', label: 'Answer, still working on it' },
    ...(side === 'bookone' && t.partnerName ? [{ value: 'partner', label: 'Ask the support partner (the company does not see it)' }] : []),
    ...(t.partnerName ? [{ value: 'note', label: side === 'partner' ? 'Note for BookOne (the company does not see it)' : 'Note for the partner (the company does not see it)' }] : []),
  ];
  // BookOne asked the partner: its answer goes to BookOne, not to the company.
  const answeringBookOne = side === 'partner' && t.handler === 'bookone';
  return (
    <form
      className="ux-card"
      aria-label="Reply"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.set('op', 'reply');
        fd.set('body', body);
        fd.set('internal', staff && (answeringBookOne || mode === 'note' || mode === 'partner') ? 'yes' : 'no');
        fd.set('waitFor', !staff || answeringBookOne ? '' : mode === 'customer' || mode === 'partner' ? mode : '');
        for (const f of files) fd.append('files', f);
        act(fd, () => {
          setBody('');
          setFiles([]);
        });
      }}
    >
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <TextAreaField id="reply-body" label={answeringBookOne ? 'Your answer to BookOne' : 'Your message'} value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={8000} />
        {staff && !answeringBookOne ? <SelectField id="reply-mode" label="Send as" value={mode} onChange={setMode} options={options} /> : null}
        <TicketFiles id="reply-files" files={files} onPick={setFiles} />
        <div className="support-actions">
          <Button variant="primary" type="submit" disabled={busy || !body.trim()}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}

function Rate({ act, busy }: { act: Act; busy: boolean }) {
  const [score, setScore] = useState('5');
  const [comment, setComment] = useState('');
  return (
    <form
      className="ux-card"
      aria-label="Rate the help"
      onSubmit={(e) => {
        e.preventDefault();
        act('rate', comment, { score });
      }}
    >
      <div className="ux-card-head">
        <h2>How was the help?</h2>
        <span>Your support partner and BookOne see it</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <SelectField
          id="rate-score"
          label="Rating"
          value={score}
          onChange={setScore}
          options={[
            { value: '5', label: '5 · Very good' },
            { value: '4', label: '4 · Good' },
            { value: '3', label: '3 · All right' },
            { value: '2', label: '2 · Poor' },
            { value: '1', label: '1 · Very poor' },
          ]}
        />
        <TextField id="rate-comment" label="Anything to add? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        <div className="support-actions">
          <Button variant="primary" type="submit" disabled={busy}>
            Send rating
          </Button>
        </div>
      </div>
    </form>
  );
}

function AskAccess({ t, side, act, busy, onDone }: { t: TicketDetail; side: TicketSide; act: Act; busy: boolean; onDone: () => void }) {
  const [roleId, setRoleId] = useState((t.jobs.find((j) => j.slug === 'viewer') ?? t.jobs.find((j) => !j.write) ?? t.jobs[0])?.id ?? '');
  const [days, setDays] = useState('1');
  const [note, setNote] = useState('');
  return (
    <form
      className="ux-card"
      aria-label="Ask for access"
      onSubmit={(e) => {
        e.preventDefault();
        act('access', note, { roleId, days }, onDone);
      }}
    >
      <div className="ux-card-head">
        <h2>Ask for access to the books</h2>
        <span>It ends when the ticket closes</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <SelectField
          id="ticket-job"
          label="Job"
          value={roleId}
          onChange={setRoleId}
          options={t.jobs.map((j) => ({ value: j.id, label: j.name, description: j.sensitive ? 'Can change team, settings, banking or payments' : j.write ? 'Can add and change entries' : 'Can only look' }))}
          help="Ask for the least you need."
        />
        <SelectField
          id="ticket-days"
          label="For"
          value={days}
          onChange={setDays}
          options={(side === 'bookone' ? [1, 2, 3] : [1, 3, 7]).map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))}
        />
        <TextField id="ticket-why" label="What you need to see" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        <div className="support-actions">
          <Button variant="ghost" type="button" onClick={onDone}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !note.trim() || !roleId}>
            Ask
          </Button>
        </div>
      </div>
    </form>
  );
}

/**
 * One ticket, for the side that reads it (design 10.4): the conversation, what to do next, the times it is held to and,
 * for the partner and BookOne, access to the books asked for from it.
 */
export function TicketView({ ticket: t, side, backHref, partnerId }: { ticket: TicketDetail; side: TicketSide; backHref: string; partnerId?: string }) {
  const { write, busy } = useSupportWrite();
  const [asking, setAsking] = useState(false);
  const send = (fd: FormData, after?: () => void) => {
    fd.set('side', side);
    fd.set('ticketId', t.id);
    void write(ticketAction, fd, after);
  };
  const act: Act = (op, body, extra, after) => {
    const fd = new FormData();
    fd.set('op', op);
    fd.set('body', body);
    for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v);
    send(fd, after);
  };
  async function ask(op: string, o: { title: string; message: string; label: string; confirmLabel: string }) {
    const text = await askText(o);
    if (text !== null) act(op, text);
  }

  const status = ticketStatus(t.status, side);
  const done = t.status === 'resolved' || t.status === 'closed';
  const mine = side === 'company' || (side === 'partner' ? t.handler === 'partner' : t.handler === 'bookone');
  const canReply = t.status !== 'closed' && (mine || (side === 'partner' && t.status === 'waiting_partner'));
  const myAccess = t.access.find((a) => a.mine && a.status !== 'ended');
  return (
    <div className="stack support-ticket" style={{ gap: 16 }}>
      <div className="party-form-top support-top">
        <FormBackLink href={backHref} parent="Tickets" />
        <div className="support-title">
          <h1>
            {t.number} {t.subject}
          </h1>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <div className="screen-tabs-actions">
          {mine && !done && side !== 'company' ? (
            <Button
              variant="primary"
              type="button"
              disabled={busy}
              onClick={() => void ask('resolve', { title: `Resolve ${t.number}?`, message: 'The company gets your message and can open the ticket again.', label: 'What solved it', confirmLabel: 'Resolve' })}
            >
              Resolve
            </Button>
          ) : null}
          {side === 'partner' && mine && !done ? (
            <Button
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => void ask('escalate', { title: `Pass ${t.number} to BookOne?`, message: 'BookOne works on it from here. The company sees that it moved, not what you write.', label: 'What you tried', confirmLabel: 'Pass to BookOne' })}
            >
              Pass to BookOne
            </Button>
          ) : null}
          {side === 'bookone' && mine && t.partnerName && !done ? (
            <Button
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() => void ask('handback', { title: `Hand ${t.number} back to ${t.partnerName}?`, message: 'The partner works on it from here.', label: 'What the partner should do', confirmLabel: 'Hand back' })}
            >
              Hand back
            </Button>
          ) : null}
          {side === 'company' && !done ? (
            <Button
              variant="secondary"
              type="button"
              disabled={busy}
              onClick={() =>
                void askConfirm({ title: 'Is it solved?', message: 'The ticket closes. You can open it again for a few days.', confirmLabel: 'Close ticket' }).then((ok) => {
                  if (ok) act('resolve', '');
                })
              }
            >
              It is solved
            </Button>
          ) : null}
          {side === 'company' && done && t.canReopen ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void ask('reopen', { title: `Open ${t.number} again?`, message: 'Whoever helped you works on it again.', label: 'What is still wrong', confirmLabel: 'Open again' })}>
              Open again
            </Button>
          ) : null}
        </div>
      </div>

      <div className="support-columns">
        <div className="stack" style={{ gap: 16 }}>
          <section className="ux-card" aria-label="Conversation">
            <ol className="support-thread">
              <li>
                <p className="support-who">
                  <strong>{t.raisedByName}</strong> <span className="muted-line">{t.raisedByKind === 'partner' ? 'Support partner' : 'Company'} · {dayTime(t.createdAt)}</span>
                </p>
                <p className="support-body">{t.description}</p>
              </li>
              {t.messages.map((m) =>
                m.kind === 'event' ? (
                  <li key={m.id} className="is-event">
                    <span className="muted-line">
                      {m.body} {dayTime(m.at)}
                    </span>
                  </li>
                ) : (
                  <li key={m.id} className={m.internal ? 'is-internal' : undefined}>
                    <p className="support-who">
                      <strong>{m.authorName}</strong> <span className="muted-line">{WHO[m.authorKind]} · {dayTime(m.at)}</span>
                      {m.internal ? <Badge tone="warning">Not shown to the company</Badge> : null}
                    </p>
                    <p className="support-body">{m.body}</p>
                  </li>
                ),
              )}
            </ol>
          </section>
          {side === 'company' && done && t.csat === null ? <Rate act={act} busy={busy} /> : null}
          {asking ? <AskAccess t={t} side={side} act={act} busy={busy} onDone={() => setAsking(false)} /> : null}
          <Reply t={t} side={side} act={send} busy={busy} canWrite={canReply} />
          {!canReply && t.status !== 'closed' ? (
            <p className="muted-line">{side === 'partner' ? 'BookOne has this ticket now. You can answer when BookOne asks you.' : 'The support partner has this ticket. It comes to BookOne when the partner passes it on.'}</p>
          ) : null}
        </div>

        <aside className="ux-card support-facts" aria-label="About this ticket">
          <dl>
            <dt>Company</dt>
            <dd>{t.tenantName}</dd>
            <dt>Helped by</dt>
            <dd>{t.handler === 'bookone' ? `BookOne${t.partnerName && side !== 'company' ? `, with ${t.partnerName}` : ''}` : t.partnerName}</dd>
            <dt>About</dt>
            <dd>{TICKET_CATEGORY[t.category] ?? t.category}</dd>
            <dt>Priority</dt>
            <dd>{TICKET_PRIORITY[t.priority]?.label ?? t.priority}</dd>
            {t.dueAt ? (
              <>
                <dt>Next</dt>
                <dd>
                  <DueText t={t} />
                </dd>
              </>
            ) : null}
            {t.page ? (
              <>
                <dt>Screen</dt>
                <dd>{t.page}</dd>
              </>
            ) : null}
            {t.browser ? (
              <>
                <dt>Browser</dt>
                <dd>
                  {t.browser}
                  {t.appVersion ? ` · BookOne ${t.appVersion}` : ''}
                </dd>
              </>
            ) : null}
            {t.recordingUrl ? (
              <>
                <dt>Recording</dt>
                <dd>
                  <a href={t.recordingUrl} target="_blank" rel="noreferrer noopener">
                    Open the recording
                  </a>
                </dd>
              </>
            ) : null}
            {t.files.length ? (
              <>
                <dt>Files</dt>
                <dd>
                  {t.files.map((f) => (
                    <a key={f.id} href={`/api/support/files/${f.id}?side=${side}`} target="_blank" rel="noreferrer">
                      {f.name}
                    </a>
                  ))}
                </dd>
              </>
            ) : null}
            {t.csat !== null ? (
              <>
                <dt>Rating</dt>
                <dd>
                  {t.csat} of 5{t.csatComment ? `: ${t.csatComment}` : ''}
                </dd>
              </>
            ) : null}
            {side !== 'company' ? (
              <>
                <dt>Access to the books</dt>
                <dd>
                  {myAccess ? (
                    <>
                      <span>{myAccess.status === 'active' ? `${myAccess.job}, until ${day(myAccess.endsAt)}` : `Asked: ${myAccess.job}`}</span>
                      {myAccess.status === 'active' ? (
                        <Button
                          variant="secondary"
                          type="button"
                          disabled={busy}
                          onClick={() => void (side === 'bookone' ? write(openAsBookOneAction, { grantId: myAccess.id }) : write(openBooksAction, { partnerId: partnerId ?? '', grantId: myAccess.id }))}
                        >
                          Open books
                        </Button>
                      ) : null}
                    </>
                  ) : mine && t.status !== 'closed' ? (
                    <Button variant="secondary" type="button" disabled={busy || asking} onClick={() => setAsking(true)}>
                      Ask for access
                    </Button>
                  ) : (
                    'None'
                  )}
                </dd>
              </>
            ) : t.access.some((a) => a.status === 'requested') ? (
              <>
                <dt>Access to the books</dt>
                <dd>
                  <a href="/company/access">Someone asks to look at your books</a>
                </dd>
              </>
            ) : null}
          </dl>
        </aside>
      </div>
    </div>
  );
}
