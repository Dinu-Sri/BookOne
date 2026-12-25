-- How a company presents its financial statements (roadmap item 20, SLFRS 18, release FS1; docs/SLFRS18_PRESENTATION_DESIGN.md).
-- Presentation only: no entry, balance or tax figure moves. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS public.statement_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  -- slfrs_sme: SLFRS for SMEs. slfrs: full SLFRS. slfrs_smaller: SLFRS for Smaller Entities. No row: slfrs_sme.
  standard varchar(20) NOT NULL DEFAULT 'slfrs_sme',
  -- First day of the year a company chose to apply SLFRS 18 before it has to. Empty: from the first year that begins on or after 1 January 2027.
  early_from date,
  -- Its main business is lending or investing: SLFRS 18 has other rules for it, which BookOne does not present.
  finance_business boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The category a person confirmed for an income or expense account. Empty: BookOne proposes one.
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS statement_category varchar(20);

-- Added by name: on a real installation the schema push has made the table and the column already, without checks.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('statement_settings', 'statement_settings_standard_check', $c$standard IN ('slfrs_sme', 'slfrs', 'slfrs_smaller')$c$),
    ('statement_settings', 'statement_settings_early_check', $c$early_from IS NULL OR (standard = 'slfrs' AND early_from < DATE '2027-01-01' AND extract(day FROM early_from) = 1)$c$),
    ('accounts', 'accounts_statement_category_check', $c$statement_category IS NULL OR (statement_category IN ('operating', 'investing', 'financing', 'income_tax', 'discontinued') AND type IN ('revenue', 'income', 'expense'))$c$)
  ) AS v(tab, con, rule) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || c.tab)::regclass AND conname = c.con) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s)', c.tab, c.con, c.rule);
    END IF;
  END LOOP;
END $$;

-- Company data: each company sees only its own.
ALTER TABLE public.statement_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS statement_settings_isolation ON public.statement_settings;
CREATE POLICY statement_settings_isolation ON public.statement_settings USING (tenant_id::text = current_setting('app.current_tenant_id', true));
