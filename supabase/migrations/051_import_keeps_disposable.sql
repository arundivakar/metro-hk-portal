-- =============================================================================
-- 051_import_keeps_disposable.sql
-- The master list upload saved every item that is not a Chemical as Consumable,
-- so Disposable items would enter Asset Lifecycle again after an upload.
-- This changes only that line of the live function. If the line is not found
-- exactly once, nothing is changed and an error is shown.
-- The permission check from 048 is not touched. Requires 048. Safe to run again.
-- =============================================================================
DO $do$
DECLARE
  v_oid   oid := 'private.fn_import_master_list(jsonb)'::regprocedure;
  v_def   text := pg_get_functiondef(v_oid);
  v_line  text := $re$ELSE\s+v_cat\s*:=\s*'Consumable'\s*;$re$;
  v_count int;
BEGIN
  IF v_def ILIKE '%disposable%' THEN
    RETURN;  -- already fixed
  END IF;
  SELECT count(*) INTO v_count FROM regexp_matches(v_def, v_line, 'gi');
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Category line found % times, expected 1. Nothing was changed.', v_count;
  END IF;
  EXECUTE regexp_replace(v_def, v_line,
    $new$ELSIF v_cat ILIKE '%disposable%' THEN v_cat := 'Disposable'; ELSE v_cat := 'Consumable';$new$, 'i');
END;
$do$;

-- Check: import_keeps_disposable must be true
SELECT prosrc ILIKE '%disposable%' AS import_keeps_disposable
  FROM pg_proc WHERE oid = 'private.fn_import_master_list(jsonb)'::regprocedure;
