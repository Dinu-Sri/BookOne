import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { day } from '@/components/support/use-write';
import type { PartnerQuality, QualityReview } from '@/lib/support-share';

export const REVIEW_OUTCOME: Record<QualityReview['outcome'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  ok: { label: 'Full share', tone: 'success' },
  warning: { label: 'Warning', tone: 'warning' },
  reduced: { label: 'Lower share', tone: 'danger' },
};
const quarterName = (d: string) => `${{ '01': 'January to March', '04': 'April to June', '07': 'July to September', '10': 'October to December' }[d.slice(5, 7)]} ${d.slice(0, 4)}`;
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)} %` : '—');

/** Partner Hub → Tickets → Quality (docs/PARTNER_PROGRAMME_DESIGN.md 10.3): this quarter's levels and what they do to the share. */
export function QualityPanel({ quality, canSeeMoney }: { quality: PartnerQuality; canSeeMoney: boolean }) {
  const { now } = quality;
  const last = quality.reviews[0];
  const reduced = last?.outcome === 'reduced';
  const judged = (n: number) => (n < quality.minTickets ? `Not judged below ${quality.minTickets}` : null);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="support-quality-now stack" style={{ gap: 12 }}>
        <div className="hub-stats">
          <div className="hub-stat">
            <span>First answers on time</span>
            <strong>{pct(now.answersOnTime, now.answersDue)}</strong>
            <span>
              {now.answersOnTime} of {now.answersDue}. {judged(now.answersDue) ?? `At least ${quality.minOnTimePct} %`}
            </span>
          </div>
          <div className="hub-stat">
            <span>Rated 4 or 5</span>
            <strong>{pct(now.ratingsGood, now.ratings)}</strong>
            <span>
              {now.ratingsGood} of {now.ratings}. {judged(now.ratings) ?? `At least ${quality.minCsatPct} %`}
            </span>
          </div>
          {canSeeMoney ? (
            <div className="hub-stat">
              <span>Your support share</span>
              <strong>{reduced ? quality.reducedPct : quality.sharePct} %</strong>
              <span>{quality.shareFrom ? `From ${day(quality.shareFrom)}` : 'Not started yet'}</span>
            </div>
          ) : null}
        </div>
        <p className="muted-line">
          {quarterName(quality.quarterStart)} so far. BookOne reviews each quarter once it ends: the first quarter below either level is a warning, a second in a row lowers the support share from {quality.sharePct} % to {quality.reducedPct} % until a quarter meets both.
          {canSeeMoney ? ` The share is earned for each month of service that begins while you support the company, and is payable ${quality.holdDays} days later.` : ''}
        </p>
      </div>
      <section className="ux-card" aria-label="Past quarters">
        <div className="ux-card-head">
          <h2>Past quarters</h2>
        </div>
        <div className="ux-card-body">
          {quality.reviews.length === 0 ? (
            <p className="muted-line">No quarter reviewed yet.</p>
          ) : (
            <PagedTable
              head={
                <tr>
                  <th>Quarter</th>
                  <th className="td-num">Answers on time</th>
                  <th className="td-num">Rated 4 or 5</th>
                  <th>Result</th>
                </tr>
              }
              rows={quality.reviews.map((r) => (
                <tr key={r.quarter}>
                  <td>{quarterName(r.quarter)}</td>
                  <td className="td-num">
                    {r.answersOnTime} of {r.answersDue}
                  </td>
                  <td className="td-num">
                    {r.ratingsGood} of {r.ratings}
                  </td>
                  <td>
                    <Badge tone={REVIEW_OUTCOME[r.outcome].tone}>{REVIEW_OUTCOME[r.outcome].label}</Badge>
                  </td>
                </tr>
              ))}
            />
          )}
        </div>
      </section>
    </div>
  );
}
