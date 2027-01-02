-- =============================================================================
-- 055_no_near_zero_quantities.sql
--
-- Litre and kg items are stored in ml / g and shown with two decimals, so a
-- quantity below 10 ml / 10 g shows as 0.00. Such entries were made by typing
-- litres into the old edit window, which expected ml (0.5 Ltr became 0.5 ml).
--
-- Consumption and receipt entries below 10 ml / 10 g are now refused, except when
-- the entry uses up the last few ml / g a station has. Existing rows are not
-- changed. Safe to run again.
-- Rollback: supabase/rollback/055_no_near_zero_quantities_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION fn_no_near_zero_quantity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name text;
  v_unit text;
BEGIN
  SELECT name, lower(COALESCE(unit, 'nos')) INTO v_name, v_unit
    FROM inventory_items WHERE id = NEW.item_id;
  IF v_unit NOT IN ('ml', 'ltr', 'l', 'g', 'kg') THEN
    RETURN NEW;
  END IF;

  -- Nested, because stock_received has no quantity_used column
  IF TG_TABLE_NAME = 'consumption_logs' AND TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM station_inventory
       WHERE station_id = NEW.station_id AND item_id = NEW.item_id AND current_stock = NEW.quantity_used
    ) THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'The quantity for "%" is too small. Enter at least 0.01 %.', v_name,
    CASE WHEN v_unit IN ('g', 'kg') THEN 'Kg' ELSE 'Ltr' END
    USING ERRCODE = 'check_violation';
END;
$$;
REVOKE ALL ON FUNCTION fn_no_near_zero_quantity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_a_near_zero ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_near_zero_edit ON consumption_logs;
CREATE TRIGGER trg_a_near_zero BEFORE INSERT ON consumption_logs
  FOR EACH ROW WHEN (NEW.quantity_used < 10)
  EXECUTE FUNCTION fn_no_near_zero_quantity();
CREATE TRIGGER trg_a_near_zero_edit BEFORE UPDATE ON consumption_logs
  FOR EACH ROW WHEN (NEW.quantity_used IS DISTINCT FROM OLD.quantity_used AND NEW.quantity_used < 10)
  EXECUTE FUNCTION fn_no_near_zero_quantity();

DROP TRIGGER IF EXISTS trg_a_near_zero ON stock_received;
DROP TRIGGER IF EXISTS trg_a_near_zero_edit ON stock_received;
CREATE TRIGGER trg_a_near_zero BEFORE INSERT ON stock_received
  FOR EACH ROW WHEN (NEW.quantity < 10)
  EXECUTE FUNCTION fn_no_near_zero_quantity();
CREATE TRIGGER trg_a_near_zero_edit BEFORE UPDATE ON stock_received
  FOR EACH ROW WHEN (NEW.quantity IS DISTINCT FROM OLD.quantity AND NEW.quantity < 10)
  EXECUTE FUNCTION fn_no_near_zero_quantity();

COMMIT;

-- Check: must be true and 0
SELECT (SELECT count(*) = 4 FROM pg_trigger WHERE tgname IN ('trg_a_near_zero', 'trg_a_near_zero_edit')) AS near_zero_refused,
       (SELECT count(*) FROM consumption_logs c JOIN inventory_items i ON i.id = c.item_id
         WHERE lower(i.unit) IN ('ml', 'ltr', 'l', 'g', 'kg') AND c.quantity_used < 10)
     + (SELECT count(*) FROM stock_received r JOIN inventory_items i ON i.id = r.item_id
         WHERE lower(i.unit) IN ('ml', 'ltr', 'l', 'g', 'kg') AND r.quantity < 10) AS near_zero_entries_left;
