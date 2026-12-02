import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { AcknowledgeForm, LinkWaiverForm, RequestCheckButton } from '@/components/control-room/coreguard-actions';
import { CheckActivity, FindingBadge } from '@/components/control-room/coreguard-parts';
import { requireControlRoomPage } from '@/lib/control-room-gate';
import { getCheckActivity, getFinding, getWorkerOk, usableWaivers } from '@/lib/coreguard-health';
import { lkrFromCents, shortIds } from '@/lib/coreguard-labels';
import { shortDateTime } from '@/lib/platform-labels';

export const dynamic = 'force-dynamic';

const OUTCOME: Record<string, string> = { passed: 'Passed', violations: 'Did not add up', error: 'Could not run' };

function words(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export default async function FindingPage({ params }: { params: Promise<{ findingId: string }> }) {
  const tenant = await requireControlRoomPage();
  const { findingId } = await params;
  const found = await getFinding(findingId);
  if (!found) notFound();
  const { finding: f, history } = found;
  const activity = await getCheckActivity(f.tenantId);
  const workerOk = await getWorkerOk();
  const waivers = f.status === 'open' ? usableWaivers(f.checkId) : [];
  const details: Array<[string, string]> = [
    ...Object.entries(f.subject).map(([k, v]): [string, string] => [words(k), typeof v === 'object' ? JSON.stringify(v) : String(v)]),
    ['Full message', f.message],
    ['Check', `${f.checkId}, revision ${f.revision}`],
    ['Check title', f.title],
    ['Rule book', 'docs/coreguard/IMPLEMENTATION_GUIDE.md, section 6.2'],
  ];
  return (
    <BookOneShell active="ERP Health Check" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <Link
              href={f.tenantId ? `/control-room/health-check/companies/${f.tenantId}` : '/control-room/health-check'}
              className="ux-back"
              aria-label={`Back to ${f.companyName ?? 'Health check'}`}
            >
              <ArrowLeft size={16} />
            </Link>
            <div>
              <h1 className="page-title">{f.companyName ?? 'System'}</h1>
              <p>{f.explain}</p>
            </div>
          </div>
          {f.status !== 'resolved' ? (
            <div className="ux-head-actions">
              <RequestCheckButton tenantId={f.tenantId} label="Recheck now" disabled={Boolean(activity)} />
            </div>
          ) : null}
        </header>
        <CheckActivity activity={activity} workerOk={workerOk} />
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="What was found">
              <div className="ux-card-head">
                <h2>What was found</h2>
                <div>
                  <FindingBadge finding={f} />
                </div>
              </div>
              <div className="ux-card-body">
                <p>{shortIds(f.message)}</p>
                <dl className="ux-statement">
                  <div>
                    <dt>First seen </dt>
                    <dd>{shortDateTime(f.firstSeenAt)}</dd>
                  </div>
                  <div>
                    <dt>Last seen </dt>
                    <dd>{shortDateTime(f.lastSeenAt)}</dd>
                  </div>
                  <div>
                    <dt>Times seen </dt>
                    <dd>{f.occurrences}</dd>
                  </div>
                  {f.resolvedAt ? (
                    <div>
                      <dt>Resolved </dt>
                      <dd>{shortDateTime(f.resolvedAt)}</dd>
                    </div>
                  ) : null}
                  {f.waiverId ? (
                    <div>
                      <dt>Waiver </dt>
                      <dd>{f.waiverId}</dd>
                    </div>
                  ) : null}
                  {f.differenceCents ? (
                    <div className="is-total">
                      <dt>Difference </dt>
                      <dd>{lkrFromCents(f.differenceCents)}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </section>
            {f.remediation ? (
              <section className="ux-card" aria-label="What to look at">
                <div className="ux-card-head">
                  <h2>What to look at</h2>
                </div>
                <div className="ux-card-body">
                  <p>{f.remediation}</p>
                </div>
              </section>
            ) : null}
            <details className="ux-disclosure">
              <summary>Records and technical details</summary>
              <dl className="ux-statement">
                {details.map(([name, value]) => (
                  <div key={name}>
                    <dt>{name} </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </details>
            <details className="ux-disclosure">
              <summary>
                Earlier results of this check <span>{history.length}</span>
              </summary>
              <dl className="ux-statement">
                {history.map((h) => (
                  <div key={h.at}>
                    <dt>{shortDateTime(h.at)} </dt>
                    <dd>
                      {OUTCOME[h.outcome] ?? h.outcome}
                      {h.found ? ` · ${h.found} ${h.found === 1 ? 'finding' : 'findings'}` : ''}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>
          <div className="ux-main">
            {f.status !== 'resolved' ? (
              <section className="ux-card" aria-label="Handling">
                <div className="ux-card-head">
                  <h2>{f.acknowledgedBy ? `Being handled by ${f.acknowledgedBy}` : 'Nobody is handling this yet'}</h2>
                </div>
                <AcknowledgeForm findingId={f.id} note={f.acknowledgeNote} />
              </section>
            ) : null}
            {waivers.length ? (
              <section className="ux-card" aria-label="Accept for a limited time">
                <div className="ux-card-head">
                  <h2>Accept for a limited time</h2>
                </div>
                <LinkWaiverForm findingId={f.id} waivers={waivers.map(({ id, reason, expires }) => ({ id, reason, expires }))} />
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </BookOneShell>
  );
}
