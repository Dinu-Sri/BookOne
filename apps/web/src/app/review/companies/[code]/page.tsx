import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ReviewShell } from '@/components/review/review-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { companyEventStatuses, goldenCompany, STATUS_WORDS } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Expert review · BookOne' };

export default async function ReviewCompanyPage({ params }: { params: Promise<{ code: string }> }) {
  const expert = await requireReviewExpert();
  const { code } = await params;
  const company = goldenCompany(code);
  if (!company) notFound();
  const statuses = new Map(((await companyEventStatuses(company.code, expert.id)) ?? []).map((s) => [s.id, s]));
  return (
    <ReviewShell expert={expert} active="companies">
      <FormBackLink href="/review" parent="Golden companies" />
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">
              {company.code} {company.name}
            </h1>
            <p>
              Answer key version {company.keyVersion} ({company.keyStatus}). Financial year {company.financialYear}.{' '}
              {company.vatRegistered ? 'VAT-registered.' : 'Not VAT-registered.'}
            </p>
          </div>
        </div>
        <div className="ux-head-actions">
          <Link className="button secondary" href={`/review/companies/${company.code}/questions`}>
            Questions for the CA ({company.caQuestions.length})
          </Link>
        </div>
      </header>
      <div className="ux-split">
        <div className="ux-main">
          <section className="ux-card" aria-label="Events">
            <div className="ux-card-head">
              <h2>Events</h2>
              <span>Open an event to see the expected entry and decide</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Date</th>
                    <th>What happens</th>
                    <th>Status</th>
                    <th>Your decision</th>
                  </tr>
                </thead>
                <tbody>
                  {company.events.map((e) => {
                    const s = statuses.get(e.id);
                    const word = STATUS_WORDS[s?.status ?? 'not_reviewed'];
                    return (
                      <tr key={e.id}>
                        <td>
                          <Link href={`/review/companies/${company.code}/events/${e.id}`}>
                            <strong>{e.id}</strong>
                          </Link>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{e.date}</td>
                        <td>
                          <Link href={`/review/companies/${company.code}/events/${e.id}`}>{e.summary}</Link>
                        </td>
                        <td>
                          <Badge tone={word.tone}>{word.label}</Badge>
                        </td>
                        <td className="ux-muted">
                          {s?.mine ? (s.mine.current ? (s.mine.decision === 'approved' ? 'Approved' : 'Not approved') : 'Key changed since') : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <aside className="ux-card" aria-label="About the company">
          <div className="ux-card-head">
            <h2>About the company</h2>
          </div>
          <div className="ux-card-body">
            <dl className="ux-statement">
              {Object.entries(company.profile).map(([k, v]) => (
                <div key={k} style={{ display: 'grid', gap: 2, justifyContent: 'stretch' }}>
                  <dt>{k}</dt>
                  <dd style={{ textAlign: 'left', fontWeight: 500 }}>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </aside>
      </div>
    </ReviewShell>
  );
}
