import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { RequestCheckButton } from '@/components/control-room/coreguard-actions';
import { CheckActivity, FindingRow } from '@/components/control-room/coreguard-parts';
import { Badge } from '@/components/ui/bookone-ui';
import { requireControlRoomPage } from '@/lib/control-room-gate';
import { getCheckActivity, getCompanyHealth, getWorkerOk, listCompanyFindings } from '@/lib/coreguard-health';
import { AREAS, statusWord } from '@/lib/coreguard-labels';
import { shortDateTime } from '@/lib/platform-labels';

export const dynamic = 'force-dynamic';

export default async function CompanyHealthPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const tenant = await requireControlRoomPage();
  const { tenantId } = await params;
  const company = await getCompanyHealth(tenantId);
  if (!company) notFound();
  const findings = await listCompanyFindings(company.id);
  const activity = await getCheckActivity(company.id);
  const workerOk = await getWorkerOk();
  const word = statusWord(company.status);
  return (
    <BookOneShell active="ERP Health Check" tenant={tenant}>
      <div className="workspace ux-page">
        <header className="ux-head">
          <div className="ux-head-text">
            <Link href="/control-room/health-check" className="ux-back" aria-label="Back to Health check">
              <ArrowLeft size={16} />
            </Link>
            <div>
              <h1 className="page-title">{company.name}</h1>
              <p data-testid="cg-company-status">
                <Badge tone={word.tone}>{word.label}</Badge> {word.meaning}{' '}
                {company.lastCompleteAt ? `Last complete check ${shortDateTime(company.lastCompleteAt)}.` : ''}
              </p>
            </div>
          </div>
          <div className="ux-head-actions">
            <RequestCheckButton tenantId={company.id} label="Recheck this company" disabled={Boolean(activity)} />
          </div>
        </header>
        <CheckActivity activity={activity} workerOk={workerOk} />
        {findings.current.length === 0 ? (
          <div className="ux-empty">
            <h2>Nothing to look at</h2>
            <p>
              {company.status === 'green'
                ? 'Every check passed for this company.'
                : 'No finding is open. Use Recheck this company to get a fresh result.'}
            </p>
          </div>
        ) : null}
        {AREAS.map((area) => {
          const inArea = findings.current.filter((f) => f.area === area.key);
          return inArea.length ? (
            <section key={area.key} className="ux-card" aria-label={area.label}>
              <div className="ux-card-head">
                <h2>{area.label}</h2>
                <span>
                  {inArea.length} {inArea.length === 1 ? 'finding' : 'findings'}
                </span>
              </div>
              <div className="ux-rows">
                {inArea.map((f) => (
                  <FindingRow key={f.id} finding={f} />
                ))}
              </div>
            </section>
          ) : null;
        })}
        {findings.resolved.length ? (
          <details className="ux-disclosure">
            <summary>
              Resolved in the last 30 days <span>{findings.resolved.length}</span>
            </summary>
            <div className="ux-rows">
              {findings.resolved.map((f) => (
                <FindingRow key={f.id} finding={f} />
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </BookOneShell>
  );
}
