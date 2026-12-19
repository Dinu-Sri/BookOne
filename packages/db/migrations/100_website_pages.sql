-- Website pages and pictures (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18). A website's own pages (title, address,
-- page document, published or draft, where they are linked) and the pictures uploaded for its pages and its home page.
-- Page bodies are a structured document checked by the server (packages/commerce/src/rich-page.ts), never HTML. Content
-- only: nothing here moves money, stock or tax. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS storefront_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES storefront_sites(id),
  slug text NOT NULL,
  title text NOT NULL,
  body jsonb NOT NULL DEFAULT '{"v":1,"blocks":[]}'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  placement text NOT NULL DEFAULT 'footer',
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  CONSTRAINT storefront_pages_slug_ck CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 60),
  CONSTRAINT storefront_pages_title_ck CHECK (length(title) BETWEEN 1 AND 120),
  CONSTRAINT storefront_pages_status_ck CHECK (status IN ('draft', 'published')),
  CONSTRAINT storefront_pages_placement_ck CHECK (placement IN ('menu', 'footer', 'both', 'none')),
  CONSTRAINT storefront_pages_body_ck CHECK (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 200000)
);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_pages_slug_uq ON storefront_pages (site_id, slug) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS storefront_pages_site_idx ON storefront_pages (tenant_id, site_id, sort_order);

CREATE TABLE IF NOT EXISTS storefront_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES storefront_sites(id),
  storage_key varchar(500) NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  CONSTRAINT storefront_media_size_ck CHECK (width BETWEEN 1 AND 4000 AND height BETWEEN 1 AND 4000)
);
CREATE INDEX IF NOT EXISTS storefront_media_site_idx ON storefront_media (tenant_id, site_id);

ALTER TABLE storefront_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE storefront_media ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'storefront_pages' AND policyname = 'storefront_pages_isolation') THEN
    CREATE POLICY storefront_pages_isolation ON storefront_pages FOR ALL
      USING (tenant_id::text = current_setting('app.current_tenant_id', true))
      WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id', true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'storefront_media' AND policyname = 'storefront_media_isolation') THEN
    CREATE POLICY storefront_media_isolation ON storefront_media FOR ALL
      USING (tenant_id::text = current_setting('app.current_tenant_id', true))
      WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- A page or picture belongs to a website of the same company, and keeps its website. Pages and pictures are marked deleted,
-- never removed, so history stays.
CREATE OR REPLACE FUNCTION public.storefront_content_site_ck() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- The CoreGuard maintenance window (a company restore) may write as a whole, like the G25 triggers on websites.
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'website pages and pictures are kept for history; mark them deleted instead' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.site_id IS DISTINCT FROM OLD.site_id) THEN
    RAISE EXCEPTION 'a website page or picture keeps its website' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM public.storefront_sites s WHERE s.id = NEW.site_id AND s.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'a website page or picture belongs to a website of the same company' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS storefront_pages_site_ck ON public.storefront_pages;
CREATE TRIGGER storefront_pages_site_ck BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_pages
  FOR EACH ROW EXECUTE FUNCTION public.storefront_content_site_ck();
DROP TRIGGER IF EXISTS storefront_media_site_ck ON public.storefront_media;
CREATE TRIGGER storefront_media_site_ck BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_media
  FOR EACH ROW EXECUTE FUNCTION public.storefront_content_site_ck();
