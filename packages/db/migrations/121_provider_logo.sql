-- 121: the logo a provider shows on its services (docs/PARTNER_PROGRAMME_DESIGN.md 12.2). A picture BookOne re-made as WebP; the
-- column holds the key of the private file. Platform data, no money. Idempotent: runs on every start.
ALTER TABLE public.service_provider_settings ADD COLUMN IF NOT EXISTS logo_key varchar(120);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_provider_settings_logo_ck') THEN
    ALTER TABLE public.service_provider_settings ADD CONSTRAINT service_provider_settings_logo_ck
      CHECK (logo_key ~ ('^partners/' || partner_id::text || '/logo/[0-9a-f-]{36}\.webp$'));
  END IF;
END $$;
