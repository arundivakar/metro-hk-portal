-- =============================================================================
-- 042_pncu_add_catalogue_item.sql
-- Problem: "Add New Catalogue Item" (PNCU SC) inserted only into rate_master.
--          Nothing created the matching inventory_items row, so the new item never
--          appeared in Receive Stock or any other item dropdown.
-- Fix:
--   1. fn_add_catalogue_item: creates rate_master + inventory_items atomically.
--      Allowed for the SC assigned to PNCU, and for ALS.
--   2. Repair: creates the missing inventory_items row for items already added.
-- Existing items, stock quantities and logs are not modified.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION fn_add_catalogue_item(
  p_item_name   text,
  p_category    text,
  p_unit        text,
  p_base_rate   numeric DEFAULT 0,
  p_gst_percent numeric DEFAULT 0,
  p_unit_rate   numeric DEFAULT 0,
  p_tender_year text DEFAULT NULL,
  p_brand       text DEFAULT NULL,
  p_remarks     text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
  v_name    text := TRIM(COALESCE(p_item_name, ''));
  v_brand   text := TRIM(COALESCE(p_brand, ''));
  v_tender  text := TRIM(COALESCE(p_tender_year, ''));
  v_rm_id   uuid;
  v_item_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users_profile up
    WHERE up.id = auth.uid()
      AND (
        up.role = 'ALS'
        OR (up.role = 'SC' AND EXISTS (
          SELECT 1 FROM user_stations us
          JOIN stations s ON s.id = us.station_id
          WHERE us.user_id = up.id AND s.code = 'PNCU'
        ))
      )
  ) THEN
    RAISE EXCEPTION 'Only the PNCU SC or ALS can add new catalogue items.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Item name is required.';
  END IF;

  -- Serialise additions so a double click cannot create the item twice
  PERFORM pg_advisory_xact_lock(hashtext('fn_add_catalogue_item'));

  -- Same identity rule as the ALS master list import: name + brand + tender year
  SELECT rm.id INTO v_rm_id
    FROM rate_master rm
   WHERE LOWER(TRIM(rm.item_name)) = LOWER(v_name)
     AND LOWER(TRIM(COALESCE(rm.brand, ''))) = LOWER(v_brand)
     AND LOWER(TRIM(COALESCE(rm.tender_year, ''))) = LOWER(v_tender)
   LIMIT 1;

  IF v_rm_id IS NOT NULL THEN
    RAISE EXCEPTION 'This item already exists in the catalogue with the same brand and tender year.';
  END IF;

  INSERT INTO rate_master (item_name, category, unit, unit_rate, base_rate, gst_percent, tender_year, brand, remarks)
  VALUES (v_name, p_category, p_unit, COALESCE(p_unit_rate, 0), COALESCE(p_base_rate, 0),
          COALESCE(p_gst_percent, 0), v_tender, v_brand, NULLIF(TRIM(COALESCE(p_remarks, '')), ''))
  RETURNING id INTO v_rm_id;

  -- min_stock_level is held in base units (g / ml / Nos)
  INSERT INTO inventory_items (rate_master_id, name, category, unit, min_stock_level)
  VALUES (v_rm_id, v_name, p_category, p_unit,
          CASE LOWER(p_unit) WHEN 'kg' THEN 1000 WHEN 'g' THEN 1000
                             WHEN 'ltr' THEN 2000 WHEN 'ml' THEN 2000 ELSE 2 END)
  RETURNING id INTO v_item_id;

  RETURN v_item_id;
END;
$func$;

REVOKE ALL ON FUNCTION fn_add_catalogue_item(text, text, text, numeric, numeric, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_add_catalogue_item(text, text, text, numeric, numeric, numeric, text, text, text) TO authenticated;

-- Repair items that were added earlier but never became selectable
INSERT INTO inventory_items (rate_master_id, name, category, unit, min_stock_level)
SELECT rm.id, rm.item_name, rm.category, rm.unit,
       CASE LOWER(rm.unit) WHEN 'kg' THEN 1000 WHEN 'g' THEN 1000
                           WHEN 'ltr' THEN 2000 WHEN 'ml' THEN 2000 ELSE 2 END
  FROM rate_master rm
 WHERE rm.is_active
   AND NOT EXISTS (SELECT 1 FROM inventory_items ii WHERE ii.rate_master_id = rm.id);

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verify: the grass broom should be listed
SELECT id, name, category, unit, is_active FROM inventory_items WHERE name ILIKE '%grass broom%';
