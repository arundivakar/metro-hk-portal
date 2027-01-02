-- =============================================================================
-- 053_master_list_corrections.sql
-- Master list corrections approved on 2 Jan 2027, matching portal v2.
--
-- 1. Sink brush (MEDIUM) 2025-26: billed per Nos. "2 Nos per Kg" halved the bill.
-- 2. URINAL CUBES(PKT) 2025-26: 56.64 per packet (6 x 9.44), also on its receipts.
-- 3. Tissue Roll (100 gm.) and Rat pad 2025-26: Disposable, so their lifecycle
--    quantities are cleared (rule from 050).
-- 4. Items counted in Nos accept whole numbers only. Ltr and Kg items are not
--    affected. Existing entries are not changed.
--
-- Bills of months that are not finalised use the corrected rates. Stock and
-- consumption quantities are not changed. Old values are kept in
-- private.master_fix_053. Requires 050. Safe to run again.
-- Rollback: supabase/rollback/053_master_list_corrections_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS private.master_fix_053 (
  source_table text        NOT NULL,
  row_id       uuid        NOT NULL,
  old_row      jsonb       NOT NULL,
  saved_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_table, row_id)
);

CREATE TEMP TABLE fix_053 ON COMMIT DROP AS
SELECT i.id AS item_id, i.rate_master_id, f.fix
  FROM (VALUES
    ('19a64997-5381-41ce-b837-aadc093ef511'::uuid, 'Sink brush',             'per_nos'),
    ('233ae94f-4020-4e6b-9f50-51df2b2acab0'::uuid, 'URINAL CUBES(PKT)',      'packet_rate'),
    ('07eadc47-46f1-438f-ab7a-9b9d4c44c7b3'::uuid, 'Tissue Roll (100 gm.)',  'disposable'),
    ('77142c69-c033-4ade-8ba9-821b1db08203'::uuid, 'Rat pad (Regular Size)', 'disposable')
  ) AS f(id, name, fix)
  JOIN inventory_items i ON i.id = f.id AND i.name = f.name
  JOIN rate_master rm ON rm.id = i.rate_master_id AND rm.tender_year = '2025-26';

DO $$
BEGIN
  IF (SELECT count(*) FROM fix_053) <> 4 THEN
    RAISE EXCEPTION 'Found % of the 4 items. Nothing was changed.', (SELECT count(*) FROM fix_053);
  END IF;
END;
$$;

-- Keep the old values (the first run only)
INSERT INTO private.master_fix_053 (source_table, row_id, old_row)
SELECT 'rate_master', rm.id, to_jsonb(rm) FROM rate_master rm JOIN fix_053 f ON f.rate_master_id = rm.id
UNION ALL
SELECT 'inventory_items', i.id, to_jsonb(i) FROM inventory_items i JOIN fix_053 f ON f.item_id = i.id
UNION ALL
SELECT 'stock_received', r.id, to_jsonb(r) FROM stock_received r JOIN fix_053 f ON f.item_id = r.item_id
 WHERE f.fix = 'packet_rate' AND r.unit_rate = 9.44
UNION ALL
SELECT 'station_inventory', s.id, to_jsonb(s) FROM station_inventory s JOIN fix_053 f ON f.item_id = s.item_id
 WHERE f.fix = 'disposable'
   AND (s.quantity_in_use <> 0 OR s.quantity_damaged <> 0 OR s.quantity_disposed <> 0 OR s.quantity_scrapped <> 0)
ON CONFLICT DO NOTHING;

UPDATE rate_master rm SET nos_per_kg = NULL
  FROM fix_053 f WHERE f.rate_master_id = rm.id AND f.fix = 'per_nos';

UPDATE rate_master rm SET base_rate = 48, unit_rate = 56.64
  FROM fix_053 f WHERE f.rate_master_id = rm.id AND f.fix = 'packet_rate';
UPDATE stock_received r SET unit_rate = 56.64
  FROM fix_053 f WHERE f.item_id = r.item_id AND f.fix = 'packet_rate' AND r.unit_rate = 9.44;

UPDATE rate_master rm SET category = 'Disposable'
  FROM fix_053 f WHERE f.rate_master_id = rm.id AND f.fix = 'disposable';
UPDATE inventory_items i SET category = 'Disposable'
  FROM fix_053 f WHERE f.item_id = i.id AND f.fix = 'disposable';
UPDATE station_inventory s
   SET quantity_in_use = 0, quantity_damaged = 0, quantity_disposed = 0, quantity_scrapped = 0
  FROM fix_053 f WHERE f.item_id = s.item_id AND f.fix = 'disposable'
   AND (s.quantity_in_use <> 0 OR s.quantity_damaged <> 0 OR s.quantity_disposed <> 0 OR s.quantity_scrapped <> 0);

-- Whole numbers only for items counted in Nos
CREATE OR REPLACE FUNCTION fn_whole_numbers_for_nos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_name text;
  v_unit text;
BEGIN
  SELECT name, unit INTO v_name, v_unit FROM inventory_items WHERE id = NEW.item_id;
  IF lower(COALESCE(v_unit, 'Nos')) NOT IN ('ml', 'ltr', 'l', 'g', 'kg') THEN
    RAISE EXCEPTION 'Enter a whole number for "%". Items counted in Nos cannot have decimals.', v_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION fn_whole_numbers_for_nos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a_whole_numbers ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_whole_numbers_edit ON consumption_logs;
CREATE TRIGGER trg_a_whole_numbers BEFORE INSERT ON consumption_logs
  FOR EACH ROW WHEN (NEW.quantity_used <> trunc(NEW.quantity_used))
  EXECUTE FUNCTION fn_whole_numbers_for_nos();
CREATE TRIGGER trg_a_whole_numbers_edit BEFORE UPDATE ON consumption_logs
  FOR EACH ROW WHEN (NEW.quantity_used IS DISTINCT FROM OLD.quantity_used AND NEW.quantity_used <> trunc(NEW.quantity_used))
  EXECUTE FUNCTION fn_whole_numbers_for_nos();

DROP TRIGGER IF EXISTS trg_a_whole_numbers ON stock_received;
DROP TRIGGER IF EXISTS trg_a_whole_numbers_edit ON stock_received;
CREATE TRIGGER trg_a_whole_numbers BEFORE INSERT ON stock_received
  FOR EACH ROW WHEN (NEW.quantity <> trunc(NEW.quantity))
  EXECUTE FUNCTION fn_whole_numbers_for_nos();
CREATE TRIGGER trg_a_whole_numbers_edit BEFORE UPDATE ON stock_received
  FOR EACH ROW WHEN (NEW.quantity IS DISTINCT FROM OLD.quantity AND NEW.quantity <> trunc(NEW.quantity))
  EXECUTE FUNCTION fn_whole_numbers_for_nos();

COMMIT;

-- Check: all four must be true
SELECT
  (SELECT rm.nos_per_kg IS NULL FROM inventory_items i JOIN rate_master rm ON rm.id = i.rate_master_id
    WHERE i.id = '19a64997-5381-41ce-b837-aadc093ef511') AS sink_brush_ok,
  (SELECT rm.unit_rate = 56.64 FROM inventory_items i JOIN rate_master rm ON rm.id = i.rate_master_id
    WHERE i.id = '233ae94f-4020-4e6b-9f50-51df2b2acab0') AS urinal_packet_ok,
  (SELECT bool_and(i.category = 'Disposable' AND COALESCE(s.quantity_in_use, 0) = 0)
     FROM inventory_items i LEFT JOIN station_inventory s ON s.item_id = i.id
    WHERE i.id IN ('07eadc47-46f1-438f-ab7a-9b9d4c44c7b3', '77142c69-c033-4ade-8ba9-821b1db08203')) AS disposables_ok,
  (SELECT count(*) = 4 FROM pg_trigger WHERE tgname IN ('trg_a_whole_numbers', 'trg_a_whole_numbers_edit')) AS whole_numbers_ok;
