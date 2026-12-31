-- =============================================================================
-- 050_lifecycle_consumables_only.sql
-- Asset Lifecycle quantities (in use, damaged, disposed, scrapped) apply only to
-- items with inventory_items.category = 'Consumable'. Consumption of Chemical and
-- Disposable items was also being added to quantity_in_use.
--
-- 1. A rule on station_inventory keeps those four quantities at 0 for every other
--    category, whichever function or screen writes the row. No existing function is
--    replaced, so the permission checks from 048 stay in place.
-- 2. The wrong quantities already stored are copied to
--    private.lifecycle_cleanup_050 and then set to 0.
--
-- current_stock, consumption, receipts, transfers, bills and history entries are
-- not changed. Use this INSTEAD of 041, which must not be run after 048.
-- Requires 048. Safe to run again.
-- Rollback: supabase/rollback/050_lifecycle_consumables_only_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION fn_lifecycle_consumables_only()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM inventory_items WHERE id = NEW.item_id AND category = 'Consumable'
  ) THEN
    NEW.quantity_in_use   := 0;
    NEW.quantity_damaged  := 0;
    NEW.quantity_disposed := 0;
    NEW.quantity_scrapped := 0;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION fn_lifecycle_consumables_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_lifecycle_consumables_only ON station_inventory;
CREATE TRIGGER trg_lifecycle_consumables_only
  BEFORE INSERT OR UPDATE ON station_inventory
  FOR EACH ROW
  WHEN (COALESCE(NEW.quantity_in_use, 0)   <> 0 OR COALESCE(NEW.quantity_damaged, 0)  <> 0
     OR COALESCE(NEW.quantity_disposed, 0) <> 0 OR COALESCE(NEW.quantity_scrapped, 0) <> 0)
  EXECUTE FUNCTION fn_lifecycle_consumables_only();

-- Copy of the quantities being cleared
CREATE TABLE IF NOT EXISTS private.lifecycle_cleanup_050 (
  station_inventory_id uuid        NOT NULL,
  station_id           uuid        NOT NULL,
  item_id              uuid        NOT NULL,
  category             text,
  quantity_in_use      numeric,
  quantity_damaged     numeric,
  quantity_disposed    numeric,
  quantity_scrapped    numeric,
  cleared_at           timestamptz NOT NULL DEFAULT now()
);

WITH wrong AS (
  SELECT si.id, si.station_id, si.item_id, ii.category,
         si.quantity_in_use, si.quantity_damaged, si.quantity_disposed, si.quantity_scrapped
    FROM station_inventory si
    JOIN inventory_items ii ON ii.id = si.item_id
   WHERE ii.category IS DISTINCT FROM 'Consumable'
     AND (COALESCE(si.quantity_in_use, 0)   <> 0 OR COALESCE(si.quantity_damaged, 0)  <> 0
       OR COALESCE(si.quantity_disposed, 0) <> 0 OR COALESCE(si.quantity_scrapped, 0) <> 0)
     FOR UPDATE OF si
), saved AS (
  INSERT INTO private.lifecycle_cleanup_050
    (station_inventory_id, station_id, item_id, category,
     quantity_in_use, quantity_damaged, quantity_disposed, quantity_scrapped)
  SELECT * FROM wrong
  RETURNING station_inventory_id
)
UPDATE station_inventory si
   SET quantity_in_use = 0, quantity_damaged = 0, quantity_disposed = 0, quantity_scrapped = 0
  FROM saved
 WHERE si.id = saved.station_inventory_id;

COMMIT;

-- Check: wrong_rows_left must be 0
SELECT
  (SELECT count(*) FROM private.lifecycle_cleanup_050) AS rows_cleared,
  (SELECT count(*) FROM station_inventory si JOIN inventory_items ii ON ii.id = si.item_id
    WHERE ii.category IS DISTINCT FROM 'Consumable'
      AND (si.quantity_in_use <> 0 OR si.quantity_damaged <> 0
        OR si.quantity_disposed <> 0 OR si.quantity_scrapped <> 0)) AS wrong_rows_left,
  (SELECT bool_or(p.prosrc ILIKE '%disposable%') FROM pg_proc p
    WHERE p.pronamespace = 'private'::regnamespace AND p.proname = 'fn_import_master_list') AS import_keeps_disposable;
