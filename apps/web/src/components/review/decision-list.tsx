import { Badge } from '@/components/ui/bookone-ui';
import { qualificationLabel, type EventDecision } from '@/lib/golden-review';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });

/** Earlier experts' decisions, newest first, with their qualifications and citations. */
export function DecisionList({ decisions }: { decisions: EventDecision[] }) {
  if (!decisions.length) return <p className="ux-muted" style={{ margin: 0, padding: '0 16px 16px' }}>No expert has decided on this event yet.</p>;
  return (
    <div className="ux-rows">
      {decisions.map((d) => (
        <article key={d.id} className={`review-decision${d.superseded || !d.current ? ' is-old' : ''}`}>
          <header>
            <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
              <strong>{d.expert.fullName}</strong>
              <span className="ux-muted">
                {d.expert.qualifications.map((q) => `${q.title} (${qualificationLabel(q.kind)}${q.membershipNo ? `, ${q.membershipNo}` : ''})`).join(' · ')}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {d.superseded ? <Badge tone="neutral">Replaced by a later decision</Badge> : null}
              {!d.current ? <Badge tone="warning">Answer key changed since</Badge> : null}
              <Badge tone={d.decision === 'approved' ? 'success' : 'danger'}>{d.decision === 'approved' ? 'Approved' : 'Not approved'}</Badge>
              <span className="ux-muted">{when(d.createdAt)}</span>
            </div>
          </header>
          <p>{d.reasoning}</p>
          {d.proposedEntry ? (
            <>
              <strong style={{ fontSize: 13 }}>The entry should be</strong>
              <pre className="review-pre">{d.proposedEntry}</pre>
            </>
          ) : null}
          <ul>
            {d.citations.map((c, i) => (
              <li key={i}>
                <a href={`/review/library/${c.sourceId}/file`} target="_blank" rel="noreferrer">
                  {c.sourceTitle}
                </a>
                , pages {c.pages}, {c.section}
                {c.note ? ` — ${c.note}` : ''}
              </li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );
}
