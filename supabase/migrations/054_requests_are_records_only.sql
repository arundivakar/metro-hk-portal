-- =============================================================================
-- 054_requests_are_records_only.sql
--
-- 1. Consumable requests and their approval are a record only. The old trigger
--    that deducted stock when a request was marked completed is removed, so stock
--    and billing change only through consumption, receipt and transfer entries.
-- 2. A request is accepted only when the station has that quantity in stock.
--    Request quantities are in Ltr / Kg / Nos; stock is kept in ml / g / Nos.
-- 3. fn_unused_item_ids: items with no stock and no entry at any station, so the
--    inventory lists can leave them out. Nothing is deleted or deactivated.
-- 4. Verification drafts can be used only for the user's own stations (ALS: all),
--    and a verification can be saved only through fn_save_stock_verification.
--
-- No existing row is changed. Requires 052. Safe to run again.
-- Rollback: supabase/rollback/054_requests_are_records_only_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1.
DROP TRIGGER IF EXISTS trg_on_request_completed ON consumable_requests;
DROP FUNCTION IF EXISTS fn_on_request_completed();

-- 2.
CREATE OR REPLACE FUNCTION fn_request_needs_stock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name  text;
  v_unit  text;
  v_stock numeric;
BEGIN
  SELECT i.name, lower(COALESCE(i.unit, 'nos')), COALESCE(si.current_stock, 0)
    INTO v_name, v_unit, v_stock
    FROM inventory_items i
    LEFT JOIN station_inventory si ON si.item_id = i.id AND si.station_id = NEW.station_id
   WHERE i.id = NEW.item_id;

  IF COALESCE(NEW.quantity, 0) <= 0 THEN
    RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.quantity * (CASE WHEN v_unit IN ('ml', 'ltr', 'l', 'g', 'kg') THEN 1000 ELSE 1 END) > COALESCE(v_stock, 0) THEN
    RAISE EXCEPTION 'Not enough stock of "%" at this station for this request.', v_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION fn_request_needs_stock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_needs_stock ON consumable_requests;
CREATE TRIGGER trg_request_needs_stock
  BEFORE INSERT ON consumable_requests
  FOR EACH ROW EXECUTE FUNCTION fn_request_needs_stock();

-- 3.
CREATE OR REPLACE FUNCTION fn_unused_item_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.id FROM inventory_items i
   WHERE NOT EXISTS (SELECT 1 FROM station_inventory s WHERE s.item_id = i.id
                      AND (s.current_stock > 0 OR s.quantity_in_use > 0 OR s.quantity_damaged > 0
                           OR s.quantity_disposed > 0 OR s.quantity_scrapped > 0))
     AND NOT EXISTS (SELECT 1 FROM stock_received r WHERE r.item_id = i.id)
     AND NOT EXISTS (SELECT 1 FROM consumption_logs c WHERE c.item_id = i.id);
$$;
REVOKE ALL ON FUNCTION fn_unused_item_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_unused_item_ids() TO authenticated, service_role;

-- 4.
DROP POLICY IF EXISTS "Authenticated users can manage verification drafts" ON verification_drafts;
DROP POLICY IF EXISTS verification_drafts_own_stations ON verification_drafts;
CREATE POLICY verification_drafts_own_stations ON verification_drafts
  FOR ALL TO authenticated
  USING (
    (SELECT role FROM users_profile WHERE id = auth.uid()) = 'ALS'
    OR station_id IN (SELECT station_id FROM user_stations WHERE user_id = auth.uid())
  )
  WITH CHECK (
    (SELECT role FROM users_profile WHERE id = auth.uid()) = 'ALS'
    OR station_id IN (SELECT station_id FROM user_stations WHERE user_id = auth.uid())
  );
DROP POLICY IF EXISTS "Allow insert access for authenticated users" ON stock_verifications;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Check: all three must be true
SELECT NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_on_request_completed') AS approvals_never_touch_stock,
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_request_needs_stock')      AS requests_need_stock,
       (SELECT count(*) = 1 FROM pg_policies WHERE tablename = 'verification_drafts')  AS drafts_protected;
