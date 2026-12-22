-- 108: the support share, its quality gate and the partner notices (docs/PARTNER_PROGRAMME_DESIGN.md 10.3, 9.4-9.7, 13.1, 17;
-- release P2b-2). A support partner earns a share (20 %) of what a client pays BookOne for its licence and add-ons, for each
-- month of service that starts while it is the client's support partner. The share is in the commission ledger beside
-- referral commission: the same hold, clawback, monthly booking and payout, with its own programme, bill and expense account.
-- The rate falls to 10 % after two quarters under the quality levels, and gives way to referral commission at the cap.
-- Nothing is earned until BookOne sets the date it starts. Guard G26 part 5. Platform data. Idempotent: runs on every start.

-- A support share row names the link that earned it and the first day of the month of service it is for.
ALTER TABLE public.partner_commission_entries ADD COLUMN IF NOT EXISTS support_link_id uuid REFERENCES public.support_links(id);
ALTER TABLE public.partner_commission_entries ADD COLUMN IF NOT EXISTS service_month date;

-- ---------- When it starts, and where it is booked ----------

ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS support_share_from date;
ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS support_share_account_code varchar(20) NOT NULL DEFAULT '6055';

CREATE OR REPLACE FUNCTION coreguard.trg_g26_support_share_start() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Colombo')::date;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL OR NEW.support_share_from IS NOT DISTINCT FROM OLD.support_share_from THEN
    RETURN NEW;
  END IF;
  IF OLD.support_share_from <= today THEN
    PERFORM coreguard.fail('G26', 'the support share has started; its start date no longer changes');
  END IF;
  IF NEW.support_share_from < today THEN
    PERFORM coreguard.fail('G26', 'the support share starts today or later, never in the past');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_support_share_start ON public.partner_programme_settings;
CREATE TRIGGER cg_g26_support_share_start BEFORE UPDATE ON public.partner_programme_settings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_support_share_start();

-- ---------- A link keeps the terms it started under ----------

ALTER TABLE public.support_links ADD COLUMN IF NOT EXISTS terms_id uuid REFERENCES public.programme_terms(id);

-- The newest support terms in force that the partner accepted.
CREATE OR REPLACE FUNCTION public.support_partner_terms(p_partner uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id FROM programme_terms t JOIN partner_terms_acceptances a ON a.terms_id = t.id AND a.partner_id = p_partner
   WHERE t.role = 'support' AND t.effective_from <= (now() AT TIME ZONE 'Asia/Colombo')::date
   ORDER BY t.version DESC LIMIT 1
$$;

-- An owner of the company is a member of the partner: supporting it would only be a discount on its own bill. An
-- accountant who is an ordinary member of a client's team is not refused.
CREATE OR REPLACE FUNCTION public.partner_owns_company(p_partner uuid, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM tenant_memberships tm
      LEFT JOIN tenant_roles tr ON tr.id = tm.primary_role_id
      JOIN users u ON u.id = tm.user_id
      JOIN auth_users au ON lower(au.email) = lower(u.email)
      JOIN partner_members pm ON pm.user_id = au.id
     WHERE tm.tenant_id = p_tenant AND tm.kind = 'member' AND tm.status = 'active' AND tm.voided_at IS NULL
       AND coalesce(tr.template_key, tr.slug, tm.role) = 'owner'
       AND pm.partner_id = p_partner AND pm.status = 'active');
END $$;

UPDATE public.support_links SET terms_id = public.support_partner_terms(partner_id)
 WHERE terms_id IS NULL AND status IN ('active', 'ended') AND public.support_partner_terms(partner_id) IS NOT NULL;

CREATE OR REPLACE FUNCTION coreguard.trg_g26_support_link_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.terms_id := NULL;
    IF public.partner_owns_company(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a partner is not the support partner of its own company');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'active' AND OLD.status <> 'active' THEN
    IF public.partner_owns_company(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a partner is not the support partner of its own company');
    END IF;
    NEW.terms_id := public.support_partner_terms(NEW.partner_id);
    IF NEW.terms_id IS NULL THEN
      PERFORM coreguard.fail('G26', 'a support partner has accepted the support terms in force');
    END IF;
  ELSIF OLD.terms_id IS NOT NULL AND NEW.terms_id IS DISTINCT FROM OLD.terms_id THEN
    PERFORM coreguard.fail('G26', 'a support partner link keeps the terms it started under');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_support_link_terms ON public.support_links;
CREATE TRIGGER cg_g26_support_link_terms BEFORE INSERT OR UPDATE ON public.support_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_support_link_terms();

-- ---------- The quality gate (10.3): one review per partner per calendar quarter ----------

CREATE TABLE IF NOT EXISTS public.support_quality_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- The quarter reviewed (its first day), and the day the outcome takes effect: the first day of the next one.
  quarter date NOT NULL CHECK (extract(day FROM quarter) = 1 AND extract(month FROM quarter) IN (1, 4, 7, 10)),
  effective_from date NOT NULL,
  terms_id uuid NOT NULL REFERENCES public.programme_terms(id),
  answers_due integer NOT NULL CHECK (answers_due >= 0),
  answers_on_time integer NOT NULL CHECK (answers_on_time BETWEEN 0 AND answers_due),
  ratings integer NOT NULL CHECK (ratings >= 0),
  ratings_good integer NOT NULL CHECK (ratings_good BETWEEN 0 AND ratings),
  met boolean NOT NULL,
  -- ok: the full share. warning: the first quarter below. reduced: the second in a row, until a quarter meets both.
  outcome varchar(8) NOT NULL CHECK (outcome IN ('ok', 'warning', 'reduced')),
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_quality_reviews_uq UNIQUE (partner_id, quarter),
  CONSTRAINT support_quality_reviews_effective_ck CHECK (effective_from = (quarter + interval '3 months')::date)
);

-- First answers that fell due, and ratings given, between two moments. A ticket counts for whoever gave its first answer;
-- one still unanswered counts for the partner that has it. A good rating is 4 or 5.
CREATE OR REPLACE FUNCTION public.support_quality_figures(p_partner uuid, p_from timestamptz, p_to timestamptz,
  OUT answers_due integer, OUT answers_on_time integer, OUT ratings integer, OUT ratings_good integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH t AS (
    SELECT * FROM support_tickets
     WHERE CASE WHEN first_responded_at IS NOT NULL THEN first_response_partner_id ELSE partner_id END = p_partner)
  SELECT count(*) FILTER (WHERE due)::integer, count(*) FILTER (WHERE due AND first_responded_at <= first_due)::integer,
         count(*) FILTER (WHERE rated)::integer, count(*) FILTER (WHERE rated AND csat_score >= 4)::integer
    FROM (SELECT t.*, first_due >= p_from AND first_due < p_to AND (first_responded_at IS NOT NULL OR first_due < now()) AS due,
                 csat_score IS NOT NULL AND csat_at >= p_from AND csat_at < p_to AS rated FROM t) x
$$;

-- Both levels are met; a level with fewer than five tickets (or ratings) behind it is not judged.
CREATE OR REPLACE FUNCTION public.support_quality_met(p_terms uuid, p_due integer, p_on_time integer, p_ratings integer, p_good integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (p_due < n OR p_on_time * 10000::bigint >= p_due * answers::bigint) AND (p_ratings < n OR p_good * 10000::bigint >= p_ratings * csat::bigint)
    FROM (SELECT coalesce((settings->>'quality_min_tickets')::integer, 5) AS n,
                 coalesce((settings->>'first_response_min_bp')::integer, 8500) AS answers,
                 coalesce((settings->>'csat_min_bp')::integer, 8000) AS csat
            FROM programme_terms WHERE id = p_terms) s
$$;

CREATE OR REPLACE FUNCTION public.support_quality_outcome(p_partner uuid, p_quarter date, p_met boolean) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_met THEN 'ok'
              WHEN (SELECT outcome FROM support_quality_reviews WHERE partner_id = p_partner AND quarter < p_quarter ORDER BY quarter DESC LIMIT 1)
                   IN ('warning', 'reduced') THEN 'reduced'
              ELSE 'warning' END
$$;

CREATE OR REPLACE FUNCTION coreguard.trg_g26_quality_reviews() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  f record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.told_at IS NULL AND NEW.told_at IS NOT NULL
     AND to_jsonb(NEW) - 'told_at' = to_jsonb(OLD) - 'told_at' THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a quality review is never changed or deleted; the next quarter''s review replaces it');
  END IF;
  IF NEW.effective_from > (now() AT TIME ZONE 'Asia/Colombo')::date THEN
    PERFORM coreguard.fail('G26', 'a quarter is reviewed once it has ended');
  END IF;
  IF EXISTS (SELECT 1 FROM support_quality_reviews WHERE partner_id = NEW.partner_id AND quarter > NEW.quarter) THEN
    PERFORM coreguard.fail('G26', 'quarters are reviewed in order');
  END IF;
  SELECT * INTO f FROM public.support_quality_figures(NEW.partner_id, NEW.quarter::timestamp AT TIME ZONE 'Asia/Colombo',
                                                      NEW.effective_from::timestamp AT TIME ZONE 'Asia/Colombo');
  IF (NEW.answers_due, NEW.answers_on_time, NEW.ratings, NEW.ratings_good) IS DISTINCT FROM (f.answers_due, f.answers_on_time, f.ratings, f.ratings_good)
     OR NEW.terms_id IS DISTINCT FROM public.support_partner_terms(NEW.partner_id) THEN
    PERFORM coreguard.fail('G26', 'a quality review has the figures of the partner''s tickets in the quarter');
  END IF;
  IF NEW.met IS DISTINCT FROM public.support_quality_met(NEW.terms_id, NEW.answers_due, NEW.answers_on_time, NEW.ratings, NEW.ratings_good)
     OR NEW.outcome IS DISTINCT FROM public.support_quality_outcome(NEW.partner_id, NEW.quarter, NEW.met) THEN
    PERFORM coreguard.fail('G26', 'a quality review''s outcome follows from its figures and the quarter before');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_quality_reviews ON public.support_quality_reviews;
CREATE TRIGGER cg_g26_quality_reviews BEFORE INSERT OR UPDATE OR DELETE ON public.support_quality_reviews
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_quality_reviews();

-- Reviews the quarter that has just ended for every partner that supported a company during it. Returns how many.
CREATE OR REPLACE FUNCTION public.support_quality_review_run() RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  q_end date := date_trunc('quarter', now() AT TIME ZONE 'Asia/Colombo')::date;
  q date := (date_trunc('quarter', now() AT TIME ZONE 'Asia/Colombo') - interval '3 months')::date;
  r record;
  f record;
  v_met boolean;
  n integer := 0;
BEGIN
  FOR r IN SELECT DISTINCT l.partner_id, public.support_partner_terms(l.partner_id) AS terms FROM support_links l
            WHERE l.status IN ('active', 'ended') AND l.started_at < q_end::timestamp AT TIME ZONE 'Asia/Colombo'
              AND (l.ended_at IS NULL OR l.ended_at >= q::timestamp AT TIME ZONE 'Asia/Colombo')
              AND NOT EXISTS (SELECT 1 FROM support_quality_reviews v WHERE v.partner_id = l.partner_id AND v.quarter >= q) LOOP
    CONTINUE WHEN r.terms IS NULL;
    SELECT * INTO f FROM public.support_quality_figures(r.partner_id, q::timestamp AT TIME ZONE 'Asia/Colombo', q_end::timestamp AT TIME ZONE 'Asia/Colombo');
    v_met := public.support_quality_met(r.terms, f.answers_due, f.answers_on_time, f.ratings, f.ratings_good);
    INSERT INTO support_quality_reviews (partner_id, quarter, effective_from, terms_id, answers_due, answers_on_time, ratings, ratings_good, met, outcome)
    VALUES (r.partner_id, q, q_end, r.terms, f.answers_due, f.answers_on_time, f.ratings, f.ratings_good, v_met,
            public.support_quality_outcome(r.partner_id, q, v_met));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ---------- What a payment earns the support partner ----------

-- The rate for one month of service: the link's full share, or its reduced share while the partner's last review in
-- effect says so; never more than the cap leaves after the referral commission of the same payment.
CREATE OR REPLACE FUNCTION public.support_share_rate(p_link uuid, p_payment uuid, p_month date) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT least(
           CASE WHEN (SELECT v.outcome FROM support_quality_reviews v WHERE v.partner_id = l.partner_id AND v.effective_from <= p_month
                       ORDER BY v.effective_from DESC LIMIT 1) = 'reduced'
                THEN (t.rates->>'reduced_share_bp')::integer ELSE (t.rates->>'support_share_bp')::integer END,
           greatest(0, (t.rates->>'partner_share_cap_bp')::integer
             - coalesce((SELECT max(a.rate_bp) FROM referral_attributions a JOIN platform_payments p ON p.id = p_payment
                          WHERE a.tenant_id = l.tenant_id AND a.status IN ('active', 'ended')
                            AND p.cleared_on >= (a.started_at AT TIME ZONE 'Asia/Colombo')::date
                            AND (a.ended_at IS NULL OR p.cleared_on < (a.ended_at AT TIME ZONE 'Asia/Colombo')::date)), 0)))
    FROM support_links l JOIN programme_terms t ON t.id = l.terms_id WHERE l.id = p_link
$$;

-- The months an invoice pays for (one for a monthly invoice, twelve for a yearly one), by their first day.
CREATE OR REPLACE FUNCTION public.platform_invoice_months(p_start date, p_end date) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_start IS NULL OR p_end IS NULL OR p_end <= p_start THEN 0
              ELSE w + CASE WHEN (p_start + make_interval(months => w))::date < p_end THEN 1 ELSE 0 END END
    FROM (SELECT (extract(year FROM age(p_end, p_start)) * 12 + extract(month FROM age(p_end, p_start)))::integer AS w) x
$$;

-- Every support share a cleared payment has earned by now: for each month it pays for that has begun, on or after the day
-- the share starts, the partner whose link was in force on the month's first day. The months' parts add up to the
-- payment's commissionable amount to the cent. Nothing more once the invoice's commissionable amount is all refunded.
CREATE OR REPLACE FUNCTION public.support_share_due(p_payment uuid)
RETURNS TABLE (link_id uuid, partner_id uuid, service_month date, basis numeric, rate_bp integer, amount numeric, release_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH pay AS (
    SELECT p.tenant_id, p.cleared_on, i.id AS invoice_id, i.period_start, public.platform_invoice_months(i.period_start, i.period_end) AS months,
           round(public.platform_payment_commissionable(p.id) * 100) AS cents
      FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id
     WHERE p.id = p_payment AND p.kind = 'payment' AND p.cleared_on IS NOT NULL AND i.kind = 'subscription'
  ),
  parts AS (
    SELECT pay.*, (pay.period_start + make_interval(months => k))::date AS m,
           (coreguard.half_up_share(pay.cents, k + 1, pay.months) - coreguard.half_up_share(pay.cents, k, pay.months)) / 100 AS part
      FROM pay CROSS JOIN LATERAL generate_series(0, pay.months - 1) AS k
     WHERE pay.cents > 0
       AND coalesce((SELECT sum(public.platform_payment_commissionable(r.id)) FROM platform_payments r WHERE r.invoice_id = pay.invoice_id AND r.kind IN ('refund', 'chargeback')), 0)
         < (SELECT sum(public.platform_payment_commissionable(c.id)) FROM platform_payments c WHERE c.invoice_id = pay.invoice_id AND c.kind = 'payment' AND c.cleared_on IS NOT NULL)
  ),
  linked AS (
    SELECT l.id, l.partner_id, x.m, x.part, public.support_share_rate(l.id, p_payment, x.m) AS rate,
           greatest(x.cleared_on, x.m) + coalesce((t.settings->>'hold_days')::integer, 45) AS release_on
      FROM parts x
      JOIN support_links l ON l.tenant_id = x.tenant_id AND l.status IN ('active', 'ended')
                          AND (l.started_at AT TIME ZONE 'Asia/Colombo')::date <= x.m
                          AND (l.ended_at IS NULL OR (l.ended_at AT TIME ZONE 'Asia/Colombo')::date > x.m)
      JOIN programme_terms t ON t.id = l.terms_id
     WHERE x.m <= (now() AT TIME ZONE 'Asia/Colombo')::date
       AND x.m >= (SELECT support_share_from FROM partner_programme_settings WHERE id = 1)
  )
  SELECT id, linked.partner_id, m, part, rate, coreguard.half_up_share(round(part * 100), rate, 10000) / 100, linked.release_on
    FROM linked WHERE rate > 0 AND part > 0
$$;

-- What the refunds of an invoice take back of one month's support share: the refunded part of its commissionable amount.
CREATE OR REPLACE FUNCTION public.support_share_refunded(p_invoice uuid, p_month date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN paid.c <= 0 THEN 0 ELSE coreguard.half_up_share(earned.e, least(refunded.r, paid.c), paid.c) / 100 END
    FROM (SELECT coalesce(sum(round(public.platform_payment_commissionable(id) * 100)), 0) AS c FROM platform_payments
           WHERE invoice_id = p_invoice AND kind = 'payment' AND cleared_on IS NOT NULL) paid,
         (SELECT coalesce(sum(round(public.platform_payment_commissionable(id) * 100)), 0) AS r FROM platform_payments
           WHERE invoice_id = p_invoice AND kind IN ('refund', 'chargeback')) refunded,
         (SELECT coalesce(sum(round(e.amount * 100)), 0) AS e FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
           WHERE p.invoice_id = p_invoice AND e.kind = 'accrue' AND e.programme = 'support' AND e.service_month = p_month) earned
$$;

-- ---------- The commission ledger: the support programme ----------

ALTER TABLE public.partner_commission_entries DROP CONSTRAINT IF EXISTS partner_commission_entries_programme_check;
ALTER TABLE public.partner_commission_entries ADD CONSTRAINT partner_commission_entries_programme_check CHECK (programme IN ('referral', 'support'));
-- Migration 104 leaves this constraint alone once support_link_id is there.
ALTER TABLE public.partner_commission_entries DROP CONSTRAINT IF EXISTS partner_commission_entries_shape_ck;
ALTER TABLE public.partner_commission_entries ADD CONSTRAINT partner_commission_entries_shape_ck CHECK (
  ((kind = 'accrue' AND payment_id IS NOT NULL AND accrue_id IS NULL AND basis IS NOT NULL AND rate_bp IS NOT NULL AND release_on IS NOT NULL AND amount >= 0 AND payout_line_id IS NULL)
   OR (kind = 'release' AND accrue_id IS NOT NULL AND payment_id IS NULL AND amount > 0 AND payout_line_id IS NULL)
   OR (kind = 'clawback' AND accrue_id IS NOT NULL AND payment_id IS NOT NULL AND amount > 0 AND payout_line_id IS NULL)
   OR (kind = 'adjust' AND accrue_id IS NULL AND payment_id IS NULL AND amount <> 0 AND payout_line_id IS NULL)
   OR (kind IN ('payout', 'payout_return') AND payout_line_id IS NOT NULL AND accrue_id IS NULL AND payment_id IS NULL AND attribution_id IS NULL AND amount > 0))
  AND CASE WHEN programme = 'support'
           THEN attribution_id IS NULL AND kind IN ('accrue', 'release', 'clawback', 'adjust')
                AND (kind = 'adjust' OR (support_link_id IS NOT NULL AND service_month IS NOT NULL))
           ELSE support_link_id IS NULL AND service_month IS NULL AND (kind <> 'accrue' OR attribution_id IS NOT NULL) END
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_support_accrue_uq ON public.partner_commission_entries (payment_id, service_month)
  WHERE kind = 'accrue' AND programme = 'support';

-- 104's guard, plus the support programme (part 5).
CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  a record;
  p record;
  acc record;
  t record;
  pl record;
  sh record;
  v_basis numeric;
  v_done numeric;
  v_paid_invoice uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'the commission ledger is never changed or deleted; add an adjustment');
  END IF;

  IF NEW.kind IN ('payout', 'payout_return') THEN
    SELECT * INTO pl FROM partner_payout_lines WHERE id = NEW.payout_line_id;
    IF pl.partner_id IS DISTINCT FROM NEW.partner_id OR NEW.amount IS DISTINCT FROM pl.gross THEN
      PERFORM coreguard.fail('G26', 'a payout entry is the gross of a payout line of the same partner');
    END IF;
    IF NEW.kind = 'payout' AND pl.status IS DISTINCT FROM 'paid' THEN
      PERFORM coreguard.fail('G26', 'a payout entry names a paid line');
    END IF;
    IF NEW.kind = 'payout_return' AND (pl.status IS DISTINCT FROM 'returned'
       OR NOT EXISTS (SELECT 1 FROM partner_commission_entries WHERE payout_line_id = pl.id AND kind = 'payout')) THEN
      PERFORM coreguard.fail('G26', 'a returned payout entry names a returned line that was paid');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'accrue' AND NEW.programme = 'support' THEN
    SELECT * INTO sh FROM public.support_share_due(NEW.payment_id) d WHERE d.service_month = NEW.service_month;
    IF sh.link_id IS NULL OR sh.link_id IS DISTINCT FROM NEW.support_link_id OR sh.partner_id IS DISTINCT FROM NEW.partner_id THEN
      PERFORM coreguard.fail('G26', 'a support share is for a month the client paid for, to the support partner on the first day of that month, once the share has started');
    END IF;
    IF NEW.rate_bp IS DISTINCT FROM sh.rate_bp THEN
      PERFORM coreguard.fail('G26', format('the support share is at the link''s rate, the quality review and the cap (%s)', sh.rate_bp));
    END IF;
    IF NEW.basis IS DISTINCT FROM sh.basis OR NEW.amount IS DISTINCT FROM sh.amount THEN
      PERFORM coreguard.fail('G26', format('the support share is the month''s part of the commissionable amount times the rate (%s)', sh.amount));
    END IF;
    IF NEW.release_on IS DISTINCT FROM sh.release_on THEN
      PERFORM coreguard.fail('G26', 'the support share is released the hold after the payment cleared and the month began');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'accrue' THEN
    SELECT * INTO a FROM referral_attributions WHERE id = NEW.attribution_id;
    SELECT * INTO p FROM platform_payments WHERE id = NEW.payment_id;
    IF a.partner_id IS DISTINCT FROM NEW.partner_id OR a.status NOT IN ('active', 'ended') THEN
      PERFORM coreguard.fail('G26', 'commission accrues to the partner of a locked attribution');
    END IF;
    IF p.kind IS DISTINCT FROM 'payment' OR p.cleared_on IS NULL OR p.tenant_id IS DISTINCT FROM a.tenant_id THEN
      PERFORM coreguard.fail('G26', 'commission accrues on a cleared payment of the attributed company');
    END IF;
    IF p.cleared_on < (a.started_at AT TIME ZONE 'Asia/Colombo')::date
       OR (a.ended_at IS NOT NULL AND p.cleared_on >= (a.ended_at AT TIME ZONE 'Asia/Colombo')::date) THEN
      PERFORM coreguard.fail('G26', 'the payment cleared while the attribution was not in force');
    END IF;
    v_basis := public.platform_payment_commissionable(NEW.payment_id);
    IF NEW.basis IS DISTINCT FROM v_basis THEN
      PERFORM coreguard.fail('G26', format('the basis is the commissionable amount of the payment (%s)', v_basis));
    END IF;
    IF NEW.rate_bp IS DISTINCT FROM a.rate_bp THEN
      PERFORM coreguard.fail('G26', 'commission uses the attribution''s locked rate');
    END IF;
    IF NEW.amount IS DISTINCT FROM coreguard.half_up_share(round(NEW.basis * 100), NEW.rate_bp, 10000) / 100 THEN
      PERFORM coreguard.fail('G26', 'commission is the basis times the rate, half a cent up');
    END IF;
    SELECT * INTO t FROM programme_terms WHERE id = a.terms_id;
    IF NEW.release_on IS DISTINCT FROM p.cleared_on + coalesce((t.settings->>'hold_days')::integer, 45) THEN
      PERFORM coreguard.fail('G26', 'commission is released the hold after the payment cleared');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'adjust' THEN
    IF coalesce(trim(NEW.reason), '') = '' OR NEW.approved_by IS NULL OR NEW.approved_by = NEW.created_by THEN
      PERFORM coreguard.fail('G26', 'an adjustment has a reason and a second operator''s approval');
    END IF;
    IF NEW.attribution_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referral_attributions WHERE id = NEW.attribution_id AND partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the attribution is not this partner''s');
    END IF;
    IF NEW.support_link_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM support_links WHERE id = NEW.support_link_id AND partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the support link is not this partner''s');
    END IF;
    RETURN NEW;
  END IF;

  -- release and clawback act on one accrual of the same partner; lock it so two writes cannot both pass.
  SELECT * INTO acc FROM partner_commission_entries WHERE id = NEW.accrue_id AND kind = 'accrue' FOR UPDATE;
  IF acc.id IS NULL OR acc.partner_id IS DISTINCT FROM NEW.partner_id OR NEW.attribution_id IS DISTINCT FROM acc.attribution_id
     OR NEW.programme IS DISTINCT FROM acc.programme OR NEW.support_link_id IS DISTINCT FROM acc.support_link_id OR NEW.service_month IS DISTINCT FROM acc.service_month THEN
    PERFORM coreguard.fail('G26', 'a release or clawback names an accrual of the same partner and attribution');
  END IF;

  IF NEW.kind = 'release' THEN
    IF (now() AT TIME ZONE 'Asia/Colombo')::date < acc.release_on THEN
      PERFORM coreguard.fail('G26', format('commission is not released before %s', acc.release_on));
    END IF;
    SELECT coalesce(sum(amount) FILTER (WHERE kind IN ('release', 'clawback')), 0) INTO v_done
      FROM partner_commission_entries WHERE accrue_id = acc.id;
    IF NEW.amount > acc.amount - v_done THEN
      PERFORM coreguard.fail('G26', 'a release is never more than is accrued and not yet released or clawed back');
    END IF;
    RETURN NEW;
  END IF;

  -- clawback: a refund or chargeback on the invoice the accrual's payment paid; never more than the accrual less earlier clawbacks.
  SELECT * INTO p FROM platform_payments WHERE id = NEW.payment_id;
  SELECT invoice_id INTO v_paid_invoice FROM platform_payments WHERE id = acc.payment_id;
  IF p.kind NOT IN ('refund', 'chargeback') OR p.invoice_id IS DISTINCT FROM v_paid_invoice THEN
    PERFORM coreguard.fail('G26', 'a clawback names a refund or chargeback of the payment that earned the commission');
  END IF;
  SELECT coalesce(sum(amount), 0) INTO v_done FROM partner_commission_entries WHERE accrue_id = acc.id AND kind = 'clawback';
  IF NEW.amount > acc.amount - v_done THEN
    PERFORM coreguard.fail('G26', 'a clawback never takes back more than the payment earned');
  END IF;
  RETURN NEW;
END $$;

-- ---------- The commission job: 103's, plus the support programme ----------

-- The quality reviews first (they set the rate), then every support share earned and not yet in the ledger.
CREATE OR REPLACE FUNCTION public.support_share_accrue_run() RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  n integer := 0;
BEGIN
  PERFORM public.support_quality_review_run();
  INSERT INTO partner_commission_entries (partner_id, kind, programme, support_link_id, service_month, payment_id, basis, rate_bp, amount, release_on, created_by)
  SELECT d.partner_id, 'accrue', 'support', d.link_id, d.service_month, p.id, d.basis, d.rate_bp, d.amount, d.release_on, 'commission-job'
    FROM platform_payments p CROSS JOIN LATERAL public.support_share_due(p.id) d
   WHERE p.kind = 'payment' AND p.cleared_on IS NOT NULL
     AND p.tenant_id IN (SELECT tenant_id FROM support_links WHERE status IN ('active', 'ended'))
     AND NOT EXISTS (SELECT 1 FROM partner_commission_entries e WHERE e.kind = 'accrue' AND e.programme = 'support' AND e.payment_id = p.id AND e.service_month = d.service_month)
   ORDER BY d.service_month, p.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Each month's support share gives back what the invoice's refunds call for, less what it gave back before: from the
-- month's newest accrual first, naming the newest refund.
CREATE OR REPLACE FUNCTION public.support_share_clawback_run() RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  acc record;
  v_due numeric;
  v_take numeric;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT p.invoice_id, e.service_month,
           coalesce(sum((SELECT sum(c.amount) FROM partner_commission_entries c WHERE c.accrue_id = e.id AND c.kind = 'clawback')), 0) AS taken
      FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
     WHERE e.kind = 'accrue' AND e.programme = 'support'
       AND EXISTS (SELECT 1 FROM platform_payments f WHERE f.invoice_id = p.invoice_id AND f.kind IN ('refund', 'chargeback'))
     GROUP BY p.invoice_id, e.service_month LOOP
    v_due := public.support_share_refunded(r.invoice_id, r.service_month) - r.taken;
    -- Each clawback names a refund this accrual has not named yet, the newest first: two refunds can have the same day, and
    -- one can be entered late with an earlier date.
    FOR acc IN SELECT e.*, e.amount - coalesce((SELECT sum(c.amount) FROM partner_commission_entries c WHERE c.accrue_id = e.id AND c.kind = 'clawback'), 0) AS room,
                      (SELECT f.id FROM platform_payments f
                        WHERE f.invoice_id = r.invoice_id AND f.kind IN ('refund', 'chargeback')
                          AND NOT EXISTS (SELECT 1 FROM partner_commission_entries c WHERE c.accrue_id = e.id AND c.kind = 'clawback' AND c.payment_id = f.id)
                        ORDER BY f.received_on DESC, f.id DESC LIMIT 1) AS refund
                 FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
                WHERE e.kind = 'accrue' AND e.programme = 'support' AND p.invoice_id = r.invoice_id AND e.service_month = r.service_month
                ORDER BY e.created_at DESC, e.id DESC LOOP
      EXIT WHEN v_due <= 0;
      v_take := least(v_due, acc.room);
      CONTINUE WHEN v_take <= 0 OR acc.refund IS NULL;
      INSERT INTO partner_commission_entries (partner_id, kind, programme, support_link_id, service_month, accrue_id, payment_id, amount, created_by)
      VALUES (acc.partner_id, 'clawback', 'support', acc.support_link_id, acc.service_month, acc.id, acc.refund, v_take, 'commission-job');
      v_due := v_due - v_take;
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.referral_run_once() RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  acc record;
  n_lock integer := 0;
  n_void integer := 0;
  n_acc integer := 0;
  n_support integer := 0;
  n_rel integer := 0;
  n_claw integer := 0;
  n_exp integer := 0;
  n_purge integer := 0;
  v_rate integer;
  v_earned numeric;
  v_before numeric;
  v_due numeric;
  v_take numeric;
BEGIN
  FOR r IN SELECT a.id, a.partner_id, a.tenant_id FROM referral_attributions a
            WHERE a.status = 'pending'
              AND EXISTS (SELECT 1 FROM platform_payments p WHERE p.tenant_id = a.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL)
            FOR UPDATE SKIP LOCKED LOOP
    IF public.partner_shares_member(r.partner_id, r.tenant_id) THEN
      UPDATE referral_attributions SET status = 'void', end_reason = 'self_referral' WHERE id = r.id;
      n_void := n_void + 1;
    ELSE
      UPDATE referral_attributions SET status = 'active', locked_at = now() WHERE id = r.id;
      n_lock := n_lock + 1;
    END IF;
  END LOOP;

  FOR r IN SELECT a.id AS att, a.partner_id, a.rate_bp, p.id AS pay, p.cleared_on,
                  coalesce((t.settings->>'hold_days')::integer, 45) AS hold, public.platform_payment_commissionable(p.id) AS basis
             FROM referral_attributions a
             JOIN programme_terms t ON t.id = a.terms_id
             JOIN platform_payments p ON p.tenant_id = a.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL
                                     AND p.cleared_on >= (a.started_at AT TIME ZONE 'Asia/Colombo')::date
                                     AND (a.ended_at IS NULL OR p.cleared_on < (a.ended_at AT TIME ZONE 'Asia/Colombo')::date)
            WHERE a.status IN ('active', 'ended')
              AND NOT EXISTS (SELECT 1 FROM partner_commission_entries e WHERE e.kind = 'accrue' AND e.attribution_id = a.id AND e.payment_id = p.id) LOOP
    CONTINUE WHEN r.basis <= 0;
    INSERT INTO partner_commission_entries (partner_id, kind, attribution_id, payment_id, basis, rate_bp, amount, release_on, created_by)
    VALUES (r.partner_id, 'accrue', r.att, r.pay, r.basis, r.rate_bp,
            coreguard.half_up_share(round(r.basis * 100), r.rate_bp, 10000) / 100, r.cleared_on + r.hold, 'commission-job');
    n_acc := n_acc + 1;
  END LOOP;

  -- After the attributions lock: the cap looks at the referral commission of the same payment.
  n_support := public.support_share_accrue_run();

  FOR r IN SELECT e.id, e.partner_id, e.programme, e.attribution_id, e.support_link_id, e.service_month, e.amount, i.billing_period,
                  coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'release'), 0) AS released,
                  coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'clawback'), 0) AS clawed,
                  least(12, 1 + (extract(year FROM age((now() AT TIME ZONE 'Asia/Colombo')::date, e.release_on)) * 12 + extract(month FROM age((now() AT TIME ZONE 'Asia/Colombo')::date, e.release_on)))::integer) AS months
             FROM partner_commission_entries e
             JOIN platform_payments p ON p.id = e.payment_id
             JOIN platform_invoices i ON i.id = p.invoice_id
            WHERE e.kind = 'accrue' AND e.release_on <= (now() AT TIME ZONE 'Asia/Colombo')::date LOOP
    -- A yearly payment's referral commission is released one twelfth a month from the release day (9.4). A support share
    -- is already one month's part, so it is released whole.
    v_take := least(
      CASE WHEN r.billing_period = 'year' AND r.programme = 'referral' THEN coreguard.half_up_share(round(r.amount * 100), r.months, 12) / 100 ELSE r.amount END - r.released,
      r.amount - r.released - r.clawed);
    CONTINUE WHEN v_take <= 0;
    INSERT INTO partner_commission_entries (partner_id, kind, programme, attribution_id, support_link_id, service_month, accrue_id, amount, created_by)
    VALUES (r.partner_id, 'release', r.programme, r.attribution_id, r.support_link_id, r.service_month, r.id, v_take, 'commission-job');
    n_rel := n_rel + 1;
  END LOOP;

  FOR r IN SELECT rf.id, rf.invoice_id, rf.received_on FROM platform_payments rf
            WHERE rf.kind IN ('refund', 'chargeback')
              AND NOT EXISTS (SELECT 1 FROM partner_commission_entries c WHERE c.kind = 'clawback' AND c.programme = 'referral' AND c.payment_id = rf.id)
              AND EXISTS (SELECT 1 FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
                           WHERE e.kind = 'accrue' AND e.programme = 'referral' AND p.invoice_id = rf.invoice_id)
            ORDER BY rf.received_on, rf.id LOOP
    SELECT max(e.rate_bp), sum(e.amount) * 100 INTO v_rate, v_earned
      FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
     WHERE e.kind = 'accrue' AND e.programme = 'referral' AND p.invoice_id = r.invoice_id;
    SELECT coalesce(sum(coreguard.half_up_share(round(public.platform_payment_commissionable(b.id) * 100), v_rate, 10000)), 0) INTO v_before
      FROM platform_payments b
     WHERE b.invoice_id = r.invoice_id AND b.kind IN ('refund', 'chargeback') AND (b.received_on, b.id) < (r.received_on, r.id);
    v_due := greatest(0, least(coreguard.half_up_share(round(public.platform_payment_commissionable(r.id) * 100), v_rate, 10000), v_earned - v_before)) / 100;
    FOR acc IN SELECT e.id, e.partner_id, e.attribution_id,
                      e.amount - coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'clawback'), 0) AS room
                 FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
                WHERE e.kind = 'accrue' AND e.programme = 'referral' AND p.invoice_id = r.invoice_id
                ORDER BY e.created_at DESC, e.id DESC LOOP
      EXIT WHEN v_due <= 0;
      v_take := least(v_due, acc.room);
      CONTINUE WHEN v_take <= 0;
      INSERT INTO partner_commission_entries (partner_id, kind, attribution_id, accrue_id, payment_id, amount, created_by)
      VALUES (acc.partner_id, 'clawback', acc.attribution_id, acc.id, r.id, v_take, 'commission-job');
      v_due := v_due - v_take;
      n_claw := n_claw + 1;
    END LOOP;
  END LOOP;
  n_claw := n_claw + public.support_share_clawback_run();

  UPDATE referral_leads SET status = 'expired' WHERE status = 'active' AND expires_at < now();
  GET DIAGNOSTICS n_exp = ROW_COUNT;
  DELETE FROM referral_clicks WHERE landed_at < now() - interval '120 days';
  GET DIAGNOSTICS n_purge = ROW_COUNT;
  RETURN jsonb_build_object('locked', n_lock, 'void', n_void, 'accrued', n_acc, 'support_accrued', n_support, 'released', n_rel,
                            'clawed_back', n_claw, 'leads_expired', n_exp, 'clicks_deleted', n_purge);
END $$;

-- ---------- The monthly booking: one bill per partner, month and programme ----------

CREATE OR REPLACE FUNCTION public.partner_month_commission(p_partner uuid, p_month date, p_programme text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(CASE kind WHEN 'clawback' THEN -amount ELSE amount END), 0)
    FROM partner_commission_entries
   WHERE partner_id = p_partner AND programme = p_programme
     AND kind IN ('accrue', 'clawback', 'adjust')
     AND date_trunc('month', created_at AT TIME ZONE 'Asia/Colombo')::date = p_month
$$;

ALTER TABLE public.partner_commission_bookings ADD COLUMN IF NOT EXISTS programme varchar(10) NOT NULL DEFAULT 'referral';
ALTER TABLE public.partner_commission_bookings DROP CONSTRAINT IF EXISTS partner_commission_bookings_programme_ck;
ALTER TABLE public.partner_commission_bookings ADD CONSTRAINT partner_commission_bookings_programme_ck CHECK (programme IN ('referral', 'support'));
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_bookings_uq_programme ON public.partner_commission_bookings (partner_id, month, programme);
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_bookings_uq_document ON public.partner_commission_bookings (document_id);
ALTER TABLE public.partner_commission_bookings DROP CONSTRAINT IF EXISTS partner_commission_bookings_uq;

CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_bookings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_net numeric;
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a commission booking is never changed or deleted; the next month corrects it');
  END IF;
  IF NEW.month >= date_trunc('month', now() AT TIME ZONE 'Asia/Colombo')::date THEN
    PERFORM coreguard.fail('G26', 'a month is booked once it has ended');
  END IF;
  v_net := public.partner_month_commission(NEW.partner_id, NEW.month, NEW.programme);
  IF NEW.amount IS DISTINCT FROM abs(v_net) OR NEW.kind IS DISTINCT FROM (CASE WHEN v_net > 0 THEN 'bill' ELSE 'debit_note' END) THEN
    PERFORM coreguard.fail('G26', format('the booking is the month''s net commission (%s)', v_net));
  END IF;
  SELECT bd.* INTO d FROM business_documents bd WHERE bd.id = NEW.document_id;
  IF d.id IS NULL OR d.tenant_id IS DISTINCT FROM NEW.billing_tenant_id OR d.posted_at IS NULL
     OR d.document_type IS DISTINCT FROM (CASE NEW.kind WHEN 'bill' THEN 'purchase' ELSE 'purchase_return' END)
     OR d.total IS DISTINCT FROM NEW.amount
     OR d.party_id IS DISTINCT FROM (SELECT party_id FROM partner_billing_parties WHERE partner_id = NEW.partner_id AND billing_tenant_id = NEW.billing_tenant_id) THEN
    PERFORM coreguard.fail('G26', 'the booking names a posted bill (or debit note) of the partner, for the same amount, in the billing company');
  END IF;
  RETURN NEW;
END $$;

-- ---------- Adjustments name their programme ----------

ALTER TABLE public.partner_commission_adjustments ADD COLUMN IF NOT EXISTS programme varchar(10) NOT NULL DEFAULT 'referral';
ALTER TABLE public.partner_commission_adjustments DROP CONSTRAINT IF EXISTS partner_commission_adjustments_programme_ck;
ALTER TABLE public.partner_commission_adjustments ADD CONSTRAINT partner_commission_adjustments_programme_ck
  CHECK (programme = 'referral' OR (programme = 'support' AND attribution_id IS NULL));

CREATE OR REPLACE FUNCTION coreguard.trg_g26_adjustment_programme() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.programme IS DISTINCT FROM OLD.programme
     OR (NEW.entry_id IS NOT NULL AND NEW.programme IS DISTINCT FROM (SELECT programme FROM partner_commission_entries WHERE id = NEW.entry_id)) THEN
    PERFORM coreguard.fail('G26', 'an adjustment and its ledger entry are for the same programme');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_adjustment_programme ON public.partner_commission_adjustments;
CREATE TRIGGER cg_g26_adjustment_programme BEFORE UPDATE ON public.partner_commission_adjustments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_adjustment_programme();

-- ---------- Notices about access (17): what was told, and how a company wants to hear of changes ----------

CREATE TABLE IF NOT EXISTS public.access_notices (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  -- Changes a partner's person made: a summary the next day, or as they happen. Never off.
  changes varchar(8) NOT NULL DEFAULT 'daily' CHECK (changes IN ('daily', 'instant')),
  -- The last change (external_access_log) the owners were told of.
  told_log_id bigint NOT NULL DEFAULT 0,
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- A grant whose end was announced (once, three days before).
CREATE TABLE IF NOT EXISTS public.access_ending_notices (
  grant_id uuid PRIMARY KEY REFERENCES public.access_grants(id),
  told_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_access_log_writes_idx ON public.external_access_log (tenant_id, id) WHERE kind = 'write';

-- ---------- Row-level security: platform login only; a Hub connection reads its own reviews ----------

ALTER TABLE public.support_quality_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_ending_notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_quality_reviews_hub_read ON public.support_quality_reviews;
CREATE POLICY support_quality_reviews_hub_read ON public.support_quality_reviews FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
