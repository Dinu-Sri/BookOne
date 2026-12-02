-- 064_coreguard_operations.sql  (Step 7, first PR: posting service foundations)
-- Operation keys bound to request contents, post-once rule for source documents, one stock movement per document line.
-- Requires columns: transactions.source_kind/source_id (Step 1), inventory_movements.source_line_id (Step 7).

-- ── Claim an operation key inside the business transaction ──
-- Returns NULL for a new operation (proceed), the stored result for an identical retry,
-- and raises for a missing key or a key reused with different contents.
CREATE OR REPLACE FUNCTION coreguard.claim_operation(p_tenant uuid, p_key text, p_hash text, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE r public.ledger_operations%ROWTYPE;
BEGIN
  IF p_key IS NULL OR length(p_key) < 16 OR length(p_key) > 80 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'COREGUARD: operation key required (16-80 characters)';
  END IF;
  INSERT INTO public.ledger_operations (tenant_id, operation_key, request_hash, kind)
  VALUES (p_tenant, p_key, p_hash, p_kind)
  ON CONFLICT (tenant_id, operation_key) DO NOTHING;     -- a concurrent claimant waits here until the first commits or aborts
  IF FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.ledger_operations WHERE tenant_id = p_tenant AND operation_key = p_key;
  IF r.request_hash <> p_hash OR r.kind <> p_kind THEN
    RAISE EXCEPTION USING ERRCODE = '23505',
      MESSAGE = format('COREGUARD: operation key %s reused with different contents', p_key);
  END IF;
  RETURN r.result;
END $$;

-- ── A source document has at most one live, unreversed posting. Reversed originals leave the index, so reposting works. ──
CREATE UNIQUE INDEX IF NOT EXISTS cg_post_once_live ON transactions (tenant_id, source_kind, source_id)
  WHERE source_id IS NOT NULL AND reverses_transaction_id IS NULL
    AND reversed_by_transaction_id IS NULL AND voided_at IS NULL;

-- ── One stock movement per document line and movement type ──
CREATE UNIQUE INDEX IF NOT EXISTS cg_movement_once ON inventory_movements
  (tenant_id, reference_type, reference_id, source_line_id, movement_type)
  WHERE reference_id IS NOT NULL AND source_line_id IS NOT NULL;
