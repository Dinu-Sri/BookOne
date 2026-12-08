import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DecisionForm } from '@/components/review/decision-form';
import { GoldenTable, GoldenValues } from '@/components/review/golden-values';
import { DecisionList } from '@/components/review/decision-list';
import { lkr, ReviewShell } from '@/components/review/review-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { eventDecisions, goldenRules, librarySources, STATUS_WORDS } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expert review · BookOne' };

export default async function ReviewEventPage({ params }: { params: Promise<{ code: string; id: string }> }) {
  const expert = await requireReviewExpert();
  const { code, id } = await params;
  const data = await eventDecisions(code, id);
  if (!data) notFound();
  const { company, event, status, decisions } = data;
  const rules = goldenRules();
  const sources = await librarySources();
  const index = company.events.findIndex((e) => e.id === event.id);
  const prev = company.events[index - 1];
  const next = company.events[index + 1];
  const word = STATUS_WORDS[status.status];
  const debit = event.journal.reduce((n, l) => n + l.debit, 0);
  const credit = event.journal.reduce((n, l) => n + l.credit, 0);
  return (
    <ReviewShell expert={expert} active="companies">
      <FormBackLink href={`/review/companies/${company.code}`} parent={`${company.code} ${company.name}`} />
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">
              {company.code} · {event.id} <Badge tone={word.tone}>{word.label}</Badge>
            </h1>
            <p>
              {event.date} · {event.type.replace(/_/g, ' ')} · {event.summary}
            </p>
          </div>
        </div>
        <div className="ux-head-actions">
          {prev ? (
            <Link className="button ghost" href={`/review/companies/${company.code}/events/${prev.id}`}>
              ← {prev.id}
            </Link>
          ) : null}
          {next ? (
            <Link className="button ghost" href={`/review/companies/${company.code}/events/${next.id}`}>
              {next.id} →
            </Link>
          ) : null}
        </div>
      </header>
      <div className="ux-split">
        <div className="ux-main">
          <section className="ux-card" aria-label="Expected outcome">
            <div className="ux-card-head">
              <h2>{event.outcome === 'rejected' ? 'BookOne must refuse this' : 'Expected entry'}</h2>
              {event.requiresModule ? <span>Needs the {event.requiresModule} module</span> : null}
            </div>
            <div className="ux-card-body">
              {event.outcome === 'rejected' ? <p>{event.rejectReason}</p> : null}
              {event.journal.length ? (
                <div className="table-wrap">
                  <table className="table" style={{ minWidth: 560 }}>
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th>Party</th>
                        <th>Memo</th>
                        <th className="review-num">Debit</th>
                        <th className="review-num">Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {event.journal.map((l, i) => (
                        <tr key={i}>
                          <td>
                            <strong>{l.account}</strong> {l.accountName}
                          </td>
                          <td className="ux-muted">{l.party ?? ''}</td>
                          <td className="ux-muted">{l.memo ?? ''}</td>
                          <td className="review-num">{l.debit ? lkr(l.debit) : ''}</td>
                          <td className="review-num">{l.credit ? lkr(l.credit) : ''}</td>
                        </tr>
                      ))}
                      <tr>
                        <td colSpan={3}>
                          <strong>Total</strong>
                        </td>
                        <td className="review-num">
                          <strong>{lkr(debit)}</strong>
                        </td>
                        <td className="review-num">
                          <strong>{lkr(credit)}</strong>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : event.outcome !== 'rejected' ? (
                <p>No journal entry.</p>
              ) : null}
              {event.stock.length ? (
                <>
                  <strong style={{ fontSize: 13 }}>Stock movements</strong>
                  <GoldenTable rows={event.stock} />
                </>
              ) : null}
              {event.computed && Object.keys(event.computed).length ? (
                <>
                  <strong style={{ fontSize: 13 }}>Workings</strong>
                  <GoldenValues data={event.computed} />
                </>
              ) : null}
              <p className="ux-muted">Amounts in LKR.</p>
            </div>
          </section>

          <section className="ux-card" aria-label="What was entered">
            <div className="ux-card-head">
              <h2>What happened</h2>
              <span>The facts given to BookOne</span>
            </div>
            <div className="ux-card-body">
              <GoldenValues data={event.inputs} />
            </div>
          </section>

          <section className="ux-card" aria-label="Decisions">
            <div className="ux-card-head">
              <h2>Decisions so far</h2>
              <span>
                {status.approvals} approved · {status.notApproved} not approved
              </span>
            </div>
            <DecisionList decisions={decisions} />
          </section>

          <DecisionForm code={company.code} eventId={event.id} fingerprint={event.fingerprint} sources={sources.map((s) => ({ value: s.id, label: s.title }))} />
        </div>

        <aside className="ux-card" aria-label="Rules this event follows">
          <div className="ux-card-head">
            <h2>Rules applied</h2>
          </div>
          <div className="ux-rows">
            {event.rules.map((r) => {
              const rule = rules.get(r);
              return (
                <div className="review-rule" key={r}>
                  <strong>
                    {r}
                    {rule ? ` · ${rule.title}` : ''}
                  </strong>
                  <p>{rule?.text ?? (r.startsWith('BR-') ? 'A BookOne business rule.' : 'A BookOne design decision.')}</p>
                  {rule?.source ? <small>Source: {rule.source}</small> : null}
                </div>
              );
            })}
            {!event.rules.length ? <p className="ux-muted" style={{ padding: '0 16px 16px' }}>No rule listed.</p> : null}
          </div>
        </aside>
      </div>
    </ReviewShell>
  );
}
