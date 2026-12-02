import Link from 'next/link';
import type { Finding } from '@/lib/coreguard-health';
import { Badge } from '@/components/ui/bookone-ui';
import { RefreshWhileChecking } from '@/components/control-room/coreguard-actions';
import { lkrFromCents, severityWord, shortIds } from '@/lib/coreguard-labels';
import { shortDateTime } from '@/lib/platform-labels';

export function FindingBadge({ finding: f }: { finding: Finding }) {
  if (f.status === 'resolved') return <Badge tone="success">Resolved</Badge>;
  if (f.status === 'waived') return <Badge tone="warning">{`Known gap — waived until ${f.waiverExpires}`}</Badge>;
  const severity = severityWord(f.severity);
  return <Badge tone={severity.tone}>{severity.label}</Badge>;
}

/** One finding as a row: what is wrong, the amount, since when, and who is on it. */
export function FindingRow({ finding: f }: { finding: Finding }) {
  return (
    <Link href={`/control-room/health-check/findings/${f.id}`} className="ux-row cr-row">
      <div className="ux-row-text">
        <strong>{f.explain}</strong>
        <span>{shortIds(f.message)}</span>
        <span>
          {f.resolvedAt
            ? `Resolved ${shortDateTime(f.resolvedAt)}`
            : `First seen ${shortDateTime(f.firstSeenAt)} · seen ${f.occurrences} ${f.occurrences === 1 ? 'time' : 'times'}`}
          {f.acknowledgedBy && !f.resolvedAt ? ` · Being handled by ${f.acknowledgedBy}` : ''}
        </span>
      </div>
      <div className="ux-row-side">
        {f.differenceCents ? <span className="cg-amount">{lkrFromCents(f.differenceCents)}</span> : null}
        <FindingBadge finding={f} />
      </div>
    </Link>
  );
}

/** Progress of a requested or running check. Says so when the worker is not there to pick it up. */
export function CheckActivity({
  activity,
  workerOk,
}: {
  activity: { waiting: boolean; total: number; done: number } | null;
  workerOk: boolean;
}) {
  if (!activity) return null;
  const next = activity.waiting
    ? 'The worker picks it up within a few seconds. This page updates by itself.'
    : `${activity.done} of ${activity.total} ${activity.total === 1 ? 'company' : 'companies'} done. This page updates by itself.`;
  return (
    <div className="ux-next" role="status">
      <div className={workerOk ? 'ux-next-row' : 'ux-next-row is-warn'}>
        <div>
          <strong>{activity.waiting ? 'Check waiting to start' : 'Check running'}</strong>
          <span>
            {workerOk
              ? next
              : 'The CoreGuard worker is not running, so this check cannot go on. Look at the bookone-coreguard container in Portainer.'}
          </span>
        </div>
      </div>
      <RefreshWhileChecking />
    </div>
  );
}

/** Shown when the CoreGuard tables can't be read, for example before this version's migrations have run. */
export function HealthUnavailable() {
  return (
    <div className="ux-empty">
      <h2>The health data can&apos;t be read</h2>
      <p>The CoreGuard tables may not be ready yet. Look for a failed migration in the web container&apos;s startup log, then reload this page.</p>
    </div>
  );
}
