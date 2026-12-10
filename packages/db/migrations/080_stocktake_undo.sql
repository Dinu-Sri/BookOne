-- Inventory stocktake, Release C: undo a posted count (docs/STOCKTAKE_DESIGN.md section 12, owner decision 2026-12-10).
-- A posted stocktake can be undone once: its stock documents are mirrored, its lots restored and its entry reversed in one
-- operation, and the stocktake becomes 'reversed' (final). Guard G15 extended; check CG-I08 revision 2 compares the undo.
-- Additive and idempotent (runs on every start).

ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS reversed_at timestamptz;
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES users(id);
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS reversal_operation_key varchar(120);
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS reversal_reason varchar(500);
ALTER TABLE stocktake_sessions DROP CONSTRAINT IF EXISTS stocktake_sessions_state_ck;
ALTER TABLE stocktake_sessions ADD CONSTRAINT stocktake_sessions_state_ck
  CHECK (state IN ('counting', 'in_review', 'awaiting_posting', 'posted', 'reversed', 'closed', 'cancelled'));
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_sessions_reversal_key_uq ON stocktake_sessions (tenant_id, reversal_operation_key)
  WHERE reversal_operation_key IS NOT NULL;

ALTER TABLE stocktake_postings DROP CONSTRAINT IF EXISTS stocktake_postings_purpose_ck;
ALTER TABLE stocktake_postings ADD CONSTRAINT stocktake_postings_purpose_ck
  CHECK (purpose IN ('difference', 'damaged_move', 'write_down', 'undo_difference', 'undo_damaged_move', 'undo_write_down'));

-- ── Guard G15, extended: posted → reversed ──
CREATE OR REPLACE FUNCTION coreguard.trg_g15_stocktake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_state text;
  v_current integer;
  v_undo boolean;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_TABLE_NAME IN ('stocktake_baselines', 'stocktake_count_attempts', 'stocktake_events', 'stocktake_postings', 'stocktake_write_downs') THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM coreguard.fail('G15', format('%s rows are permanent records; add a new row instead of %s', TG_TABLE_NAME, lower(TG_OP)));
    END IF;
    IF TG_TABLE_NAME = 'stocktake_count_attempts' THEN
      SELECT s.state, l.current_baseline INTO v_state, v_current
        FROM stocktake_lines l JOIN stocktake_sessions s ON s.id = l.session_id
       WHERE l.id = NEW.line_id AND l.tenant_id = NEW.tenant_id;
      IF v_state IS DISTINCT FROM 'counting' THEN
        PERFORM coreguard.fail('G15', 'counts are entered only while the stocktake is counting');
      END IF;
      IF NEW.baseline_revision <> v_current THEN
        PERFORM coreguard.fail('G15', format('a count is for the line''s current baseline (%s)', v_current));
      END IF;
    END IF;
    IF TG_TABLE_NAME IN ('stocktake_postings', 'stocktake_write_downs') THEN
      SELECT s.state INTO v_state FROM stocktake_sessions s WHERE s.id = NEW.session_id AND s.tenant_id = NEW.tenant_id;
      -- stocktake_write_downs has no purpose column: read it only on stocktake_postings (plpgsql does not short-circuit AND).
      v_undo := false;
      IF TG_TABLE_NAME = 'stocktake_postings' THEN
        v_undo := NEW.purpose LIKE 'undo\_%';
      END IF;
      IF v_undo THEN
        IF v_state IS DISTINCT FROM 'posted' THEN
          PERFORM coreguard.fail('G15', 'undo links belong to a posted stocktake, written in the same step that undoes it');
        END IF;
      ELSIF v_state IS DISTINCT FROM 'awaiting_posting' THEN
        PERFORM coreguard.fail('G15', 'postings belong to a stocktake that is awaiting posting, written in the same step that posts it');
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'stocktake_holds' THEN
    IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a count hold is released, never deleted'); END IF;
    IF TG_OP = 'UPDATE' AND (OLD.released_at IS NOT NULL OR NEW.session_id <> OLD.session_id OR NEW.location_id IS DISTINCT FROM OLD.location_id
       OR NEW.tenant_id <> OLD.tenant_id OR NEW.acquired_at <> OLD.acquired_at) THEN
      PERFORM coreguard.fail('G15', 'a count hold only changes once, when it is released');
    END IF;
    RETURN NEW;
  END IF;

  -- stocktake_sessions
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a stocktake is cancelled, never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'counting' THEN PERFORM coreguard.fail('G15', 'a new stocktake starts counting'); END IF;
    IF NEW.posted_at IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.posting_operation_key IS NOT NULL
       OR NEW.reversed_at IS NOT NULL OR NEW.reversed_by IS NOT NULL OR NEW.reversal_operation_key IS NOT NULL OR NEW.reversal_reason IS NOT NULL THEN
      PERFORM coreguard.fail('G15', 'a new stocktake is not posted');
    END IF;
    RETURN NEW;
  END IF;
  -- A posted stocktake changes once more: when it is undone (Release C, design section 12). Nothing else about it changes.
  IF OLD.state = 'posted' AND NEW.state = 'reversed' THEN
    IF NEW.posted_at IS DISTINCT FROM OLD.posted_at OR NEW.posted_by IS DISTINCT FROM OLD.posted_by
       OR NEW.posting_operation_key IS DISTINCT FROM OLD.posting_operation_key THEN
      PERFORM coreguard.fail('G15', 'the posting details of a stocktake never change');
    END IF;
    IF NEW.reversed_at IS NULL OR NEW.reversed_by IS NULL OR coalesce(trim(NEW.reversal_operation_key), '') = ''
       OR coalesce(trim(NEW.reversal_reason), '') = '' THEN
      PERFORM coreguard.fail('G15', 'undoing a stocktake records when, by whom, its operation key and a reason');
    END IF;
    IF (to_jsonb(NEW) - ARRAY['state', 'reversed_at', 'reversed_by', 'reversal_operation_key', 'reversal_reason', 'version', 'updated_at'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state', 'reversed_at', 'reversed_by', 'reversal_operation_key', 'reversal_reason', 'version', 'updated_at']) THEN
      PERFORM coreguard.fail('G15', 'undoing a stocktake changes nothing else about it');
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF OLD.state IN ('closed', 'cancelled', 'posted', 'reversed') THEN
    PERFORM coreguard.fail('G15', format('a %s stocktake is final', OLD.state));
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.count_type <> OLD.count_type
     OR NEW.cut_off_at <> OLD.cut_off_at OR NEW.reference <> OLD.reference OR NEW.scope <> OLD.scope THEN
    PERFORM coreguard.fail('G15', 'the location, type, scope and cut-off of a stocktake are fixed when it starts');
  END IF;
  IF NEW.state <> 'posted' AND (NEW.posted_at IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.posting_operation_key IS NOT NULL) THEN
    PERFORM coreguard.fail('G15', 'posting details are written only when a stocktake is posted');
  END IF;
  IF NEW.state <> 'reversed' AND (NEW.reversed_at IS NOT NULL OR NEW.reversed_by IS NOT NULL OR NEW.reversal_operation_key IS NOT NULL OR NEW.reversal_reason IS NOT NULL) THEN
    PERFORM coreguard.fail('G15', 'undo details are written only when a posted stocktake is undone');
  END IF;
  IF NEW.state <> OLD.state THEN
    IF NOT (
      (OLD.state = 'counting' AND NEW.state IN ('in_review', 'cancelled'))
      OR (OLD.state = 'in_review' AND NEW.state IN ('counting', 'awaiting_posting', 'closed', 'cancelled'))
      OR (OLD.state = 'awaiting_posting' AND NEW.state IN ('posted', 'cancelled'))
    ) THEN
      PERFORM coreguard.fail('G15', format('a stocktake that is %s cannot become %s', OLD.state, NEW.state));
    END IF;
    IF OLD.state = 'counting' AND EXISTS (SELECT 1 FROM stocktake_holds WHERE session_id = NEW.id AND released_at IS NULL) THEN
      PERFORM coreguard.fail('G15', 'release the count hold before leaving counting');
    END IF;
    IF NEW.state = 'in_review' AND OLD.state = 'counting' AND NEW.finished_at IS NULL THEN
      PERFORM coreguard.fail('G15', 'finishing counting records when it finished');
    END IF;
    IF NEW.state = 'closed' AND (NEW.closed_at IS NULL OR NEW.closed_by IS NULL) THEN
      PERFORM coreguard.fail('G15', 'closing a stocktake records when and by whom');
    END IF;
    IF NEW.state = 'awaiting_posting' AND NEW.handed_over_at IS NULL THEN
      PERFORM coreguard.fail('G15', 'handing over differences records when');
    END IF;
    IF NEW.state = 'posted' AND (NEW.posted_at IS NULL OR NEW.posted_by IS NULL OR coalesce(trim(NEW.posting_operation_key), '') = '') THEN
      PERFORM coreguard.fail('G15', 'posting a stocktake records when, by whom and its operation key');
    END IF;
    IF NEW.state = 'cancelled' AND (NEW.cancelled_at IS NULL OR coalesce(trim(NEW.cancel_reason), '') = '') THEN
      PERFORM coreguard.fail('G15', 'a cancelled stocktake needs the time and a reason');
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

