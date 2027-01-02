-- Undo 054_requests_are_records_only.sql
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS trg_request_needs_stock ON consumable_requests;
DROP FUNCTION IF EXISTS fn_request_needs_stock();
DROP FUNCTION IF EXISTS fn_unused_item_ids();

CREATE OR REPLACE FUNCTION fn_on_request_completed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    UPDATE station_inventory
       SET current_stock = current_stock - NEW.quantity,
           last_updated  = now()
     WHERE station_id = NEW.station_id
       AND item_id    = NEW.item_id;

    INSERT INTO consumable_assets
      (station_id, item_id, request_id, quantity, status, issued_date)
    VALUES
      (NEW.station_id, NEW.item_id, NEW.id, NEW.quantity, 'in_use', CURRENT_DATE);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_on_request_completed ON consumable_requests;
CREATE TRIGGER trg_on_request_completed
  AFTER UPDATE ON consumable_requests
  FOR EACH ROW EXECUTE FUNCTION fn_on_request_completed();

DROP POLICY IF EXISTS verification_drafts_own_stations ON verification_drafts;
CREATE POLICY "Authenticated users can manage verification drafts" ON verification_drafts
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow insert access for authenticated users" ON stock_verifications
  FOR INSERT WITH CHECK (auth.role() = 'authenticated');
NOTIFY pgrst, 'reload schema';
COMMIT;
