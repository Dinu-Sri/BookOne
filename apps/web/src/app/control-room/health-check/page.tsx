import Link from 'next/link';
import type { ReactNode } from 'react';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { RequestCheckButton } from '@/components/control-room/coreguard-actions';
import { CoreguardCompanies } from '@/components/control-room/coreguard-companies';
import { CheckActivity, FindingRow, HealthUnavailable } from '@/components/control-room/coreguard-parts';
import { Badge } from '@/components/ui/bookone-ui';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { bookoneVersionLabel } from '@/lib/build-id';
import { requireControlRoomPage } from '@/lib/control-room-gate';
import { getCheckActivity, getHealthOverview, type HealthOverview } from '@/lib/coreguard-health';
import { nextFullCheck, statusWord } from '@/lib/coreguard-labels';
import { shortDateTime } from '@/lib/platform-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Health check' };

const SUITE: Record<string, string> = {
  migrate: 'Database set-up',
  guards: 'Database guards',
  flows: 'Posting at the same time',
  detectors: 'Every check finds its planted mistake',
  pilot: 'Pilot companies',
  browser: 'Real browser',
  golden: 'Golden companies',
  'restore-agreement': 'Backup and restore',
  properties: 'Random postings',
};

type Activity = Awaited<ReturnType<typeof getCheckActivity>>;

export default async function ControlRoomHealthCheckPage() {
  const tenant = await requireControlRoomPage();
  let data: HealthOverview | null = null;
  let activity: Activity = null;
  try {
    activity = await getCheckActivity(null);
    data = await getHealthOverview();
  } catch (error) {
    console.error('Health check could not read CoreGuard:', error);
  }
  const actions = (
    <>
      <Link className="button secondary" href="/control-room/expert-reviews">
        Expert reviews
      </Link>
      {data ? <RequestCheckButton tenantId={null} label="Run full check now" disabled={Boolean(activity)} /> : null}
    </>
  );
  return (
    <BookOneShell active="ERP Health Check" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">Health check</h1>
        {data ? (
          <Overview data={data} activity={activity} actions={actions} />
        ) : (
          <>
            <p className="ux-muted">Recalculates every company&apos;s books a second way and shows where they do not add up.</p>
            <HealthUnavailable />
          </>
        )}
      </div>
    </BookOneShell>
  );
}

/** One tab per part (owner request 2026-12-10): companies first, the rest one click away instead of one long scroll. */
function Overview({ data, activity, actions }: { data: HealthOverview; activity: Activity; actions: ReactNode }) {
  const worker = data.workers[0];
  const workerOk = Boolean(worker && worker.age < 120);
  const word = statusWord(data.status);
  const missing = data.guards.filter((g) => !g.present).length;
  const certPassed = data.certificateSuites.filter((s) => s.outcome === 'passed').length;
  const toLook = data.companies.filter((c) => c.status === 'red' || c.status === 'amber' || c.status === 'check_failed').length + data.system.length;
  return (
    <ScreenTabs
      label="Health check"
      actions={actions}
      head={
        <div className="screen-head">
          <span data-testid="cg-overall">
            <Badge tone={word.tone}>{word.label}</Badge>
          </span>
          <p>
            {word.meaning} BookOne recalculates every company&apos;s books a second way and shows where they do not add up.
          </p>
        </div>
      }
      tabs={[
        { id: 'companies', label: 'Companies', count: toLook || data.companies.length, tone: toLook ? 'danger' : undefined },
        { id: 'guards', label: 'Database guards', count: missing || undefined, tone: missing ? 'danger' : undefined },
        { id: 'build', label: 'Build and worker', count: workerOk ? undefined : 1, tone: workerOk ? undefined : 'danger' },
        { id: 'golden', label: 'Golden companies', count: data.golden.length },
        ...(data.certificateSuites.length ? [{ id: 'certificate', label: 'Build certificate', count: certPassed }] : []),
        { id: 'developers', label: 'For developers' },
      ]}
      panels={{
        companies: (
          <>
            <CheckActivity activity={activity} workerOk={workerOk} />
            {data.system.length ? (
              <section className="ux-card" aria-label="System findings">
                <div className="ux-card-head">
                  <h2>System</h2>
                  <span>{data.system.length} to look at</span>
                </div>
                <div className="ux-rows">
                  {data.system.map((f) => (
                    <FindingRow key={f.id} finding={f} />
                  ))}
                </div>
              </section>
            ) : null}
            <CoreguardCompanies rows={data.companies} />
          </>
        ),
        guards: <GuardsCard data={data} />,
        build: <StatusAside data={data} workerOk={workerOk} />,
        golden: (
          <section className="ux-card" aria-label="Golden companies">
            <div className="ux-card-head">
              <h2>Golden companies</h2>
              <span>Practice companies with an answer key, compared to the cent before a build is published</span>
            </div>
            <div className="table-wrap">
              <table className="table cg-table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Events</th>
                    <th>Answer key</th>
                  </tr>
                </thead>
                <tbody>
                  {data.golden.map((g) => (
                    <tr key={g.code}>
                      <td>
                        {g.name} ({g.code})
                      </td>
                      <td>
                        {g.events} · {g.result ?? 'not run for this build'}
                      </td>
                      <td>
                        <Badge tone={g.signedBy ? 'success' : 'warning'}>{g.signedBy ? `Signed by ${g.signedBy}` : 'Draft — pending CA sign-off'}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ),
        certificate: (
          <section className="ux-card" aria-label="Build certificate">
            <div className="ux-card-head">
              <h2>Build certificate</h2>
              <span>
                {certPassed} of {data.certificateSuites.length} passed. What was tested before this build was published; &quot;Did not run&quot; does not count as
                passed.
              </span>
            </div>
            <div className="table-wrap">
              <table className="table cg-table" data-testid="cg-certificate">
                <thead>
                  <tr>
                    <th>Test</th>
                    <th>Result</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.certificateSuites.map((s) => (
                    <tr key={s.name}>
                      <td>{SUITE[s.name] ?? s.name}</td>
                      <td>
                        <Badge tone={s.outcome === 'passed' ? 'success' : s.outcome === 'failed' ? 'danger' : 'neutral'}>
                          {s.outcome === 'passed' ? 'Passed' : s.outcome === 'failed' ? 'Failed' : 'Did not run'}
                        </Badge>
                      </td>
                      <td>{s.detail || (s.passed !== null ? `${s.passed} tests` : '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ),
        developers: (
          <section className="ux-card" aria-label="Guardrails for developers">
            <div className="ux-card-head">
              <h2>Guardrails for developers</h2>
            </div>
            <dl className="ux-statement">
              <div>
                <dt>Files that write to the ledger (target 0) </dt>
                <dd>{data.ledgerWriterFiles}</dd>
              </div>
              <div>
                <dt>Active waivers </dt>
                <dd>{data.waivers}</dd>
              </div>
              <div>
                <dt>Next waiver expiry </dt>
                <dd>{data.waiverExpires ?? 'None'}</dd>
              </div>
              <div>
                <dt>Gate result on recent financial changes </dt>
                <dd>Not set up yet</dd>
              </div>
            </dl>
          </section>
        ),
      }}
    />
  );
}

function GuardsCard({ data }: { data: HealthOverview }) {
  const missing = data.guards.filter((g) => !g.present).length;
  return (
    <section className="ux-card" aria-label="Database guards">
      <div className="ux-card-head">
        <h2>Database guards</h2>
        <span>{missing ? `${missing} missing` : 'All in place'}</span>
      </div>
      <div className="ux-card-body">
        <p>
          The database refuses these writes, whoever sends them. Maintenance was used {data.maintenanceUses}{' '}
          {data.maintenanceUses === 1 ? 'time' : 'times'} in the last 24 hours.
        </p>
      </div>
      <div className="table-wrap">
        <table className="table cg-table">
          <thead>
            <tr>
              <th>Refuses</th>
              <th>In place</th>
              <th className="th-num">Refused in 24 hours</th>
            </tr>
          </thead>
          <tbody>
            {data.guards.map((g) => (
              <tr key={g.code}>
                <td>
                  {g.refuses} ({g.code})
                </td>
                <td>
                  <Badge tone={g.present ? 'success' : 'danger'}>{g.present ? 'Yes' : 'No'}</Badge>
                </td>
                <td className="th-num">{g.rejections}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StatusAside({ data, workerOk }: { data: HealthOverview; workerOk: boolean }) {
  const worker = data.workers[0];
  const checked = data.companies.filter((c) => c.status !== 'not_checked' && c.status !== 'check_failed').length;
  return (
    <aside className="ux-guide cg-build" aria-label="Build and worker">
      <h2>This build</h2>
      <dl className="ux-statement">
        <div>
          <dt>Last full check </dt>
          <dd>{data.lastFullAt ? shortDateTime(data.lastFullAt) : 'Never'}</dd>
        </div>
        <div>
          <dt>Next full check </dt>
          <dd>{shortDateTime(nextFullCheck(new Date()))}</dd>
        </div>
        <div>
          <dt>Running build </dt>
          <dd>{bookoneVersionLabel()}</dd>
        </div>
        <div>
          <dt>CoreGuard </dt>
          <dd>{data.coreguardVersion}</dd>
        </div>
        <div>
          <dt>Certificate </dt>
          <dd>
            {data.certified ? <Badge tone="success">Certified</Badge> : <Badge tone="danger">Uncertified build</Badge>}
            {data.certificateUrl ? (
              <>
                {' '}
                <a className="cr-link" href={data.certificateUrl}>
                  CI run
                </a>
              </>
            ) : null}
          </dd>
        </div>
      </dl>
      <h2 className="cg-aside-head">Worker</h2>
      <p data-testid="cg-worker">
        <Badge tone={workerOk ? 'success' : 'danger'}>{workerOk ? 'Running' : worker ? 'Not responding' : 'Never started'}</Badge>
      </p>
      {worker ? (
        <dl className="ux-statement">
          <div>
            <dt>Last sign of life </dt>
            <dd>{worker.age < 120 ? `${Math.max(0, worker.age)} seconds ago` : `${Math.round(worker.age / 60)} minutes ago`}</dd>
          </div>
          <div>
            <dt>Worker build </dt>
            <dd>{worker.build}</dd>
          </div>
          <div>
            <dt>Companies checked </dt>
            <dd>
              {checked} of {data.companies.length}
            </dd>
          </div>
          <div>
            <dt>Jobs waiting </dt>
            <dd>{data.queue.waiting}</dd>
          </div>
          <div>
            <dt>Jobs running </dt>
            <dd>{data.queue.running}</dd>
          </div>
          <div>
            <dt>Jobs to retry </dt>
            <dd>{data.queue.retrying}</dd>
          </div>
          <div>
            <dt>Jobs given up </dt>
            <dd>{data.queue.givenUp}</dd>
          </div>
          <div>
            <dt>Lab database </dt>
            <dd>{worker.lab === 'ready' ? 'Ready' : worker.lab === 'off' ? 'Off' : 'Not set up'}</dd>
          </div>
        </dl>
      ) : (
        <p>Start the bookone-coreguard container in Portainer. It needs the CoreGuard database logins.</p>
      )}
      <h2 className="cg-aside-head">What it can&apos;t see</h2>
      <p>If the wrong customer is picked everywhere for one sale, the books still agree. Customer statements catch that.</p>
    </aside>
  );
}
