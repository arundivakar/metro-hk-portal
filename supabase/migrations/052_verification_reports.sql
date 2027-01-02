-- =============================================================================
-- 052_verification_reports.sql
-- Saves the contents of each digital stock verification so that the report can be
-- viewed and its PDF created again. No PDF file is stored.
--
-- 1. stock_verification_reports: one row per verification with the item list as
--    jsonb and the signature as a small PNG data URL. Kept apart from
--    stock_verifications so that lists do not download the report contents.
-- 2. SC can read the reports of their own stations, ALS of all stations. Nobody
--    can change or delete a saved report through the portal.
-- 3. fn_save_stock_verification saves the verification and its report together.
--
-- Existing rows are not changed. Requires 048. Safe to run again.
-- Rollback: supabase/rollback/052_verification_reports_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS stock_verification_reports (
  verification_id  uuid  PRIMARY KEY REFERENCES stock_verifications(id) ON DELETE CASCADE,
  items            jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  signature        text,
  item_count       int   NOT NULL,
  unverified_count int   NOT NULL
);
COMMENT ON TABLE stock_verification_reports IS
  'Item list and signature of a completed digital stock verification, used to recreate its PDF.';

ALTER TABLE stock_verification_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stock_verification_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON stock_verification_reports TO authenticated;

DROP POLICY IF EXISTS stock_verification_reports_select ON stock_verification_reports;
CREATE POLICY stock_verification_reports_select ON stock_verification_reports
  FOR SELECT TO authenticated
  USING (
    (SELECT role FROM users_profile WHERE id = auth.uid()) = 'ALS'
    OR (
      (SELECT role FROM users_profile WHERE id = auth.uid()) = 'SC'
      AND EXISTS (
        SELECT 1 FROM stock_verifications sv
          JOIN user_stations us ON us.station_id = sv.station_id
         WHERE sv.id = verification_id AND us.user_id = auth.uid()
      )
    )
  );

CREATE INDEX IF NOT EXISTS idx_stock_verifications_station_completed
  ON stock_verifications (station_id, completed_at DESC);

CREATE OR REPLACE FUNCTION public.fn_save_stock_verification(
  p_station_id    uuid,
  p_verifier_name text,
  p_emp_id        text,
  p_month         text,
  p_period        text,
  p_items         jsonb,
  p_signature     text
) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id           uuid;
  v_completed_at timestamptz;
BEGIN
  PERFORM private.require_station(p_station_id, ARRAY['SC']);

  IF COALESCE(TRIM(p_verifier_name), '') = '' OR COALESCE(TRIM(p_emp_id), '') = '' THEN
    RAISE EXCEPTION 'Name and Employee ID are required.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'The verification has no items.';
  END IF;
  IF octet_length(p_items::text) > 500000 OR octet_length(COALESCE(p_signature, '')) > 200000 THEN
    RAISE EXCEPTION 'The verification report is too large to save.';
  END IF;

  INSERT INTO stock_verifications (station_id, verifier_name, emp_id, verification_month, verification_period)
  VALUES (p_station_id, TRIM(p_verifier_name), TRIM(p_emp_id), p_month, p_period)
  RETURNING id, completed_at INTO v_id, v_completed_at;

  INSERT INTO stock_verification_reports (verification_id, items, signature, item_count, unverified_count)
  VALUES (v_id, p_items, p_signature, jsonb_array_length(p_items),
          (SELECT count(*) FROM jsonb_array_elements(p_items) i WHERE i ->> 'verified' IS DISTINCT FROM 'true'));

  RETURN v_completed_at;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_save_stock_verification(uuid, text, text, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_save_stock_verification(uuid, text, text, text, text, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Check: both must be true
SELECT to_regclass('public.stock_verification_reports') IS NOT NULL AS table_ready,
       (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.stock_verification_reports'::regclass) AS security_on;
