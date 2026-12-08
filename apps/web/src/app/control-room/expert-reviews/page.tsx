import Link from 'next/link';
import { BookOneShell } from '@/components/layout/bookone-shell';
import {
  AddSourceForm,
  ExpertActions,
  InviteExpertForm,
  ResolveDisputeForm,
  SignOffButton,
  SourceArchiveButton,
} from '@/components/control-room/expert-review-admin';
import { DecisionList } from '@/components/review/decision-list';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { requireControlRoomPage } from '@/lib/control-room-gate';
import { disputedEvents, eventDecisions, expertList, librarySources, reviewOverview, STATUS_WORDS } from '@/lib/golden-review';
import { storageReady } from '@/lib/review-storage';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expert reviews · Control Room · BookOne' };

type Tab = 'companies' | 'experts' | 'library' | 'disputes';
const TABS: { key: Tab; label: string }[] = [
  { key: 'companies', label: 'Companies' },
  { key: 'experts', label: 'Experts' },
  { key: 'library', label: 'Standards library' },
  { key: 'disputes', label: 'Disputes' },
];
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Colombo' }) : '—');

function inviteWord(i: Awaited<ReturnType<typeof expertList>>[number]['invite']): string {
  if (!i) return 'No invitation';
  if (i.revokedAt) return 'Invitation revoked';
  if (i.usedAt) return `Signed in ${date(i.usedAt)}`;
  if (i.validUntil && new Date(i.validUntil) <= new Date()) return 'Invitation expired';
  return `Invited ${date(i.createdAt)}, ${i.validUntil ? `until ${date(i.validUntil)}` : 'no time limit'}${i.emailSent ? '' : ' (link copied, not emailed)'}`;
}

export default async function ExpertReviewsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tenant = await requireControlRoomPage();
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'companies';
  const disputes = await disputedEvents();
  return (
    <BookOneShell active="ERP Health Check" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/control-room/health-check" parent="Health check" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">Expert reviews</h1>
              <p>Accounting experts check the golden companies&apos; answer keys event by event. One approval certifies an event.</p>
            </div>
          </div>
        </header>
        <nav className="ux-tabs" aria-label="Expert reviews">
          {TABS.map((t) => (
            <Link key={t.key} href={`/control-room/expert-reviews?tab=${t.key}`} aria-current={tab === t.key ? 'page' : undefined}>
              {t.label}
              {t.key === 'disputes' && disputes.length ? <span className="ux-count">{disputes.length}</span> : null}
            </Link>
          ))}
        </nav>
        {tab === 'companies' ? <Companies /> : null}
        {tab === 'experts' ? <Experts /> : null}
        {tab === 'library' ? <Library /> : null}
        {tab === 'disputes' ? <Disputes list={disputes} /> : null}
      </div>
    </BookOneShell>
  );
}

async function Companies() {
  const rows = await reviewOverview();
  return (
    <section className="ux-card" aria-label="Companies">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Company</th>
              <th className="review-num">Events</th>
              <th className="review-num">Certified</th>
              <th className="review-num">In review</th>
              <th className="review-num">Disputed</th>
              <th className="review-num">Not reviewed</th>
              <th className="review-num">CA questions</th>
              <th>Status</th>
              <th aria-label="Sign off" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.code}>
                <td>
                  <strong>{c.code}</strong> {c.name}
                </td>
                <td className="review-num">{c.events}</td>
                <td className="review-num">{c.counts.certified}</td>
                <td className="review-num">{c.counts.in_review}</td>
                <td className="review-num">{c.counts.disputed}</td>
                <td className="review-num">{c.counts.not_reviewed + c.counts.changed}</td>
                <td className="review-num">
                  {c.caAnswered} / {c.caTotal}
                </td>
                <td>
                  <Badge tone={c.signedOff ? 'success' : STATUS_WORDS[c.status].tone}>{c.signedOff ? 'Signed off' : STATUS_WORDS[c.status].label}</Badge>
                </td>
                <td style={{ textAlign: 'right' }}>
                  {!c.signedOff && c.counts.certified === c.events && c.caAnswered >= c.caTotal ? <SignOffButton code={c.code} ready /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

async function Experts() {
  const people = await expertList();
  return (
    <div className="ux-main">
      <InviteExpertForm />
      <section className="ux-card" aria-label="Experts">
        <div className="ux-card-head">
          <h2>Experts</h2>
          <span>{people.length} invited</span>
        </div>
        {people.length ? (
          <div className="ux-rows">
            {people.map((p) => (
              <div className="ux-row" key={p.id}>
                <div className="ux-row-text">
                  <strong>
                    {p.fullName ?? p.email}{' '}
                    <Badge tone={p.status === 'active' ? 'success' : p.status === 'suspended' ? 'danger' : 'neutral'}>
                      {p.status === 'active' ? 'Active' : p.status === 'suspended' ? 'Suspended' : 'Invited'}
                    </Badge>
                  </strong>
                  <span>
                    {p.email}
                    {p.mobile ? ` · ${p.mobile}` : ''} · {p.decisions} decision{p.decisions === 1 ? '' : 's'}
                  </span>
                  <span>{inviteWord(p.invite)}</span>
                </div>
                <div className="ux-row-side">
                  <ExpertActions
                    expertId={p.id}
                    status={p.status}
                    inviteOpen={Boolean(p.invite && !p.invite.usedAt && !p.invite.revokedAt && (!p.invite.validUntil || new Date(p.invite.validUntil) > new Date()))}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="ux-muted" style={{ margin: 0, padding: '0 16px 16px' }}>
            No one invited yet.
          </p>
        )}
      </section>
    </div>
  );
}

async function Library() {
  const sources = await librarySources(true);
  return (
    <div className="ux-main">
      <AddSourceForm storage={storageReady()} />
      <section className="ux-card" aria-label="Standards">
        <div className="ux-card-head">
          <h2>Standards library</h2>
          <span>{sources.filter((s) => !s.archived).length} in use</span>
        </div>
        {sources.length ? (
          <div className="ux-rows">
            {sources.map((s) => (
              <div className="ux-row" key={s.id}>
                <div className="ux-row-text">
                  <strong>
                    {s.title} {s.archived ? <Badge tone="neutral">Archived</Badge> : null}
                  </strong>
                  <span>
                    {[s.issuer, s.versionLabel, s.effectiveDate ? `effective ${s.effectiveDate}` : null, s.hasFile ? s.fileName : null, s.url ? 'link' : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <div className="ux-row-side">
                  {s.hasFile || s.url ? (
                    <a className="button ghost" href={`/review/library/${s.id}/file`} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  ) : null}
                  <SourceArchiveButton sourceId={s.id} archived={s.archived} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="ux-muted" style={{ margin: 0, padding: '0 16px 16px' }}>
            Add the standards experts will cite: VAT Act, Inland Revenue Act, LKAS / SLFRS, SLFRS for SMEs.
          </p>
        )}
      </section>
    </div>
  );
}

async function Disputes({ list }: { list: Awaited<ReturnType<typeof disputedEvents>> }) {
  if (!list.length) {
    return (
      <div className="ux-empty">
        <h2>No disputes</h2>
        <p>When an expert does not approve an event, it shows here for you to settle.</p>
      </div>
    );
  }
  const details = await Promise.all(list.map((d) => eventDecisions(d.code, d.eventId)));
  return (
    <div className="ux-main">
      {list.map((d, i) => (
        <section className="ux-card" key={`${d.code}-${d.eventId}`} aria-label={`${d.code} ${d.eventId}`}>
          <div className="ux-card-head">
            <h2>
              {d.code} · {d.eventId}
            </h2>
            <span>
              {d.approvals} approved · {d.notApproved} not approved
            </span>
          </div>
          <div className="ux-card-body">
            <p>{d.summary}</p>
          </div>
          <DecisionList decisions={details[i]?.decisions ?? []} />
          <div className="ux-card-body" style={{ paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <ResolveDisputeForm code={d.code} eventId={d.eventId} />
          </div>
        </section>
      ))}
    </div>
  );
}
