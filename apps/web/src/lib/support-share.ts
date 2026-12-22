import 'server-only';
import { platformSql } from '@bookone/db';
import { tellPartnerSide } from '@/lib/support-links';

/**
 * The support share and its quality gate (docs/PARTNER_PROGRAMME_DESIGN.md 10.3; migration 108, guard G26 part 5, CG-R08).
 * The database earns, holds, takes back and reviews; this module reads the state, sets the day it starts and tells partners.
 */
const sqlp = () => platformSql();
const missing = (error: unknown) => error instanceof Error && /support_quality_|support_share_|terms_id/.test(error.message) && /does not exist/.test(error.message);
const day = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export type QualityReview = {
  partnerId: string;
  quarter: string;
  effectiveFrom: string;
  answersDue: number;
  answersOnTime: number;
  ratings: number;
  ratingsGood: number;
  outcome: 'ok' | 'warning' | 'reduced';
};
const toReview = (r: Record<string, unknown>): QualityReview => ({
  partnerId: String(r.partner_id),
  quarter: day(r.quarter)!,
  effectiveFrom: day(r.effective_from)!,
  answersDue: Number(r.answers_due),
  answersOnTime: Number(r.answers_on_time),
  ratings: Number(r.ratings),
  ratingsGood: Number(r.ratings_good),
  outcome: r.outcome as QualityReview['outcome'],
});

/** The latest review of every partner (Control Room → Support → Service levels). */
export async function latestReviews(): Promise<QualityReview[]> {
  try {
    const rows = await sqlp()`SELECT DISTINCT ON (partner_id) * , quarter::text AS quarter, effective_from::text AS effective_from FROM support_quality_reviews ORDER BY partner_id, support_quality_reviews.quarter DESC`;
    return rows.map(toReview);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export type PartnerQuality = {
  /** The day the support share starts, or null while BookOne has not set it. */
  shareFrom: string | null;
  sharePct: number;
  reducedPct: number;
  holdDays: number;
  minOnTimePct: number;
  minCsatPct: number;
  minTickets: number;
  /** This quarter so far. */
  now: { answersDue: number; answersOnTime: number; ratings: number; ratingsGood: number };
  quarterStart: string;
  reviews: QualityReview[];
};

/** A support partner's own service levels and what they do to its share (Hub → Tickets → Quality). */
export async function partnerQuality(partnerId: string): Promise<PartnerQuality | null> {
  try {
    const [t] = await sqlp()`
      SELECT t.rates, t.settings, (SELECT support_share_from::text FROM partner_programme_settings WHERE id = 1) AS share_from
        FROM programme_terms t WHERE t.id = public.support_partner_terms(${partnerId}::uuid)`;
    if (!t) return null;
    const rates = t.rates as Record<string, number>;
    const settings = t.settings as Record<string, number>;
    const [f] = await sqlp()`
      SELECT q.start::date::text AS start, x.* FROM (SELECT date_trunc('quarter', now() AT TIME ZONE 'Asia/Colombo') AS start) q
       CROSS JOIN LATERAL public.support_quality_figures(${partnerId}::uuid, q.start AT TIME ZONE 'Asia/Colombo', (q.start + interval '3 months') AT TIME ZONE 'Asia/Colombo') x`;
    const reviews = await sqlp()`SELECT *, quarter::text AS quarter, effective_from::text AS effective_from FROM support_quality_reviews WHERE partner_id = ${partnerId}::uuid ORDER BY support_quality_reviews.quarter DESC LIMIT 40`;
    return {
      shareFrom: day(t.share_from),
      sharePct: (rates.support_share_bp ?? 0) / 100,
      reducedPct: (rates.reduced_share_bp ?? 0) / 100,
      holdDays: settings.hold_days ?? 45,
      minOnTimePct: (settings.first_response_min_bp ?? 8500) / 100,
      minCsatPct: (settings.csat_min_bp ?? 8000) / 100,
      minTickets: settings.quality_min_tickets ?? 5,
      now: { answersDue: Number(f!.answers_due), answersOnTime: Number(f!.answers_on_time), ratings: Number(f!.ratings), ratingsGood: Number(f!.ratings_good) },
      quarterStart: String(f!.start),
      reviews: reviews.map(toReview),
    };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

// ---------- The day it starts (Control Room → Partners → Settings) ----------

export type ShareStart = { from: string | null; started: boolean };

export async function shareStart(): Promise<ShareStart> {
  try {
    const [r] = await sqlp()`SELECT support_share_from::text AS d, support_share_from <= (now() AT TIME ZONE 'Asia/Colombo')::date AS started FROM partner_programme_settings WHERE id = 1`;
    return { from: day(r?.d), started: Boolean(r?.started) };
  } catch (error) {
    if (missing(error)) return { from: null, started: false };
    throw error;
  }
}

/** Sets, moves or (before it started) clears the day the share starts, and tells every live support partner. */
export async function saveShareStart(from: string | null, operatorId: string): Promise<void> {
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error('Choose the day the support share starts.');
  const before = await shareStart();
  if (before.from === from) return;
  await sqlp()`UPDATE partner_programme_settings SET support_share_from = ${from}::date, updated_at = now(), updated_by = ${operatorId} WHERE id = 1`;
  const partners = await sqlp()`SELECT o.id FROM partner_orgs o WHERE public.is_support_partner(o.id)`;
  for (const p of partners) {
    await tellPartnerSide(
      String(p.id),
      from ? `The support share starts on ${longDay(from)}` : 'The support share does not start yet',
      from
        ? 'From that day you earn a share of what the companies you support pay BookOne, for every month of service that begins while you support them. See Tickets → Quality and Payouts in the Partner Hub.'
        : 'The day you were told of no longer stands. BookOne will tell you the new one.',
      `support_share_from:${from ?? 'none'}:${Date.now()}`,
      '/hub/tickets',
    );
  }
}

// ---------- Telling a partner its review ----------

/** Each review that changes something is told once: the first quarter below, a lower share, and the full share again. */
export async function tellQualityReviews(): Promise<number> {
  try {
    const rows = await sqlp()`
      WITH fresh AS (UPDATE support_quality_reviews SET told_at = now() WHERE told_at IS NULL RETURNING *)
      SELECT f.*, f.quarter::text AS quarter, f.effective_from::text AS effective_from, t.rates,
             (SELECT v.outcome FROM support_quality_reviews v WHERE v.partner_id = f.partner_id AND v.quarter < f.quarter ORDER BY v.quarter DESC LIMIT 1) AS before
        FROM fresh f JOIN programme_terms t ON t.id = f.terms_id`;
    let told = 0;
    for (const row of rows) {
      const r = toReview(row);
      if (r.outcome === 'ok' && (!row.before || row.before === 'ok')) continue;
      const rates = row.rates as Record<string, number>;
      const full = `${(rates.support_share_bp ?? 0) / 100} %`;
      const low = `${(rates.reduced_share_bp ?? 0) / 100} %`;
      const figures = `Last quarter: ${r.answersOnTime} of ${r.answersDue} first answers on time, ${r.ratingsGood} of ${r.ratings} ratings of 4 or 5.`;
      const [title, body] =
        r.outcome === 'warning'
          ? ['Your support was below the agreed level last quarter', `${figures}\n\nNothing changes yet. If this quarter is below too, your support share falls from ${full} to ${low}.`]
          : r.outcome === 'reduced'
            ? [`Your support share is ${low} this quarter`, `${figures}\n\nThat is the second quarter in a row below the agreed level. It returns to ${full} after a quarter that meets both levels.`]
            : ['Your support meets the agreed level again', `${figures}\n\nYour support share is ${full}.`];
      await tellPartnerSide(r.partnerId, title!, body!, `support_quality:${r.partnerId}:${r.quarter}`, '/hub/tickets');
      told += 1;
    }
    return told;
  } catch (error) {
    if (missing(error)) return 0;
    throw error;
  }
}
