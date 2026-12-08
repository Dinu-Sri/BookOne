import Link from 'next/link';
import { ReviewShell } from '@/components/review/review-shell';
import { Badge } from '@/components/ui/bookone-ui';
import { reviewOverview, STATUS_WORDS } from '@/lib/golden-review';
import { requireReviewExpert } from '@/lib/review-session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Golden companies · Expert review · BookOne' };

export default async function ReviewHomePage() {
  const expert = await requireReviewExpert();
  const companies = await reviewOverview();
  const events = companies.reduce((n, c) => n + c.events, 0);
  const certified = companies.reduce((n, c) => n + c.counts.certified, 0);
  return (
    <ReviewShell expert={expert} active="companies">
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Golden companies</h1>
            <p>
              Twelve fictional Sri Lankan companies with the books BookOne must produce. Approve or do not approve each event, citing the
              standard. One approval certifies an event. {certified} of {events} events are certified.
            </p>
          </div>
        </div>
      </header>
      <section className="ux-card" aria-label="Companies">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Business</th>
                <th className="review-num">Events</th>
                <th className="review-num">Certified</th>
                <th className="review-num">Disputed</th>
                <th className="review-num">Not reviewed</th>
                <th className="review-num">CA questions</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.code}>
                  <td>
                    <Link href={`/review/companies/${c.code}`}>
                      <strong>{c.code}</strong> {c.name}
                    </Link>
                  </td>
                  <td className="ux-muted">{c.business}</td>
                  <td className="review-num">{c.events}</td>
                  <td className="review-num">{c.counts.certified}</td>
                  <td className="review-num">{c.counts.disputed}</td>
                  <td className="review-num">{c.counts.not_reviewed + c.counts.changed}</td>
                  <td className="review-num">
                    {c.caAnswered} / {c.caTotal}
                  </td>
                  <td>
                    <Badge tone={STATUS_WORDS[c.status].tone}>{c.signedOff ? 'Signed off' : STATUS_WORDS[c.status].label}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </ReviewShell>
  );
}
