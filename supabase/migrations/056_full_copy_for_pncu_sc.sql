-- =============================================================================
-- 056_full_copy_for_pncu_sc.sql
--
-- PNCU SC is asked every week to save a copy of the monthly sheets of all 25
-- stations. An SC can read only their own station, so this function gives the
-- rows needed for those sheets, to the PNCU SC and ALS only.
--
-- It only reads. No table, entry or existing permission is changed, and the other
-- pages still show an SC only their own station. Safe to run again.
-- Rollback: supabase/rollback/056_full_copy_for_pncu_sc_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Returns up to 5000 rows of one part, after the given key: [{ "k": key, "r": row }]
CREATE OR REPLACE FUNCTION fn_full_copy_rows(p_part text, p_from date, p_after text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_source text;
  v_rows   jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users_profile up
     WHERE up.id = auth.uid()
       AND (up.role = 'ALS' OR (up.role = 'SC' AND EXISTS (
         SELECT 1 FROM user_stations us JOIN stations s ON s.id = us.station_id
          WHERE us.user_id = up.id AND s.code = 'PNCU')))
  ) THEN
    RAISE EXCEPTION 'Only the PNCU SC or ALS can download the full copy.' USING ERRCODE = '42501';
  END IF;

  -- Fixed queries only: p_part chooses one and is never part of the SQL text
  v_source := CASE p_part
    WHEN 'items' THEN $q$SELECT i.id::text AS k, jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'category', i.category, 'is_active', i.is_active,
        'rate_master', (SELECT jsonb_build_object('brand', m.brand, 'supplier', m.supplier, 'tender_year', m.tender_year, 'base_rate', m.base_rate,
          'gst_percent', m.gst_percent, 'unit_rate', m.unit_rate, 'nos_per_kg', m.nos_per_kg) FROM rate_master m WHERE m.id = i.rate_master_id)) AS r
      FROM inventory_items i WHERE $1 IS NOT NULL$q$
    WHEN 'stations' THEN $q$SELECT s.id::text AS k, jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name) AS r
      FROM stations s WHERE $1 IS NOT NULL$q$
    WHEN 'stock' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'item_id', t.item_id, 'current_stock', t.current_stock,
        'quantity_in_use', t.quantity_in_use, 'quantity_damaged', t.quantity_damaged, 'quantity_disposed', t.quantity_disposed) AS r
      FROM station_inventory t WHERE $1 IS NOT NULL$q$
    WHEN 'received' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'item_id', t.item_id, 'quantity', t.quantity,
        'received_date', t.received_date, 'supplier', t.supplier, 'source_station_id', t.source_station_id, 'invoice_number', t.invoice_number,
        'remarks', t.remarks, 'created_at', t.created_at, 'users_profile', jsonb_build_object('full_name', u.full_name)) AS r
      FROM stock_received t LEFT JOIN users_profile u ON u.id = t.received_by WHERE t.received_date >= $1$q$
    WHEN 'consumed' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'item_id', t.item_id, 'quantity_used', t.quantity_used,
        'consumption_date', t.consumption_date, 'remarks', t.remarks, 'created_at', t.created_at, 'users_profile', jsonb_build_object('full_name', u.full_name)) AS r
      FROM consumption_logs t LEFT JOIN users_profile u ON u.id = t.logged_by WHERE t.consumption_date >= $1$q$
    WHEN 'requests' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'item_id', t.item_id, 'quantity', t.quantity,
        'unit_rate', t.unit_rate, 'estimated_cost', t.estimated_cost, 'status', t.status, 'reason', t.reason, 'image_url', t.image_url,
        'created_at', t.created_at, 'users_profile', jsonb_build_object('full_name', u.full_name)) AS r
      FROM consumable_requests t LEFT JOIN users_profile u ON u.id = t.requested_by WHERE $1 IS NOT NULL$q$
    WHEN 'approvals' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'request_id', t.request_id, 'action', t.action, 'comments', t.comments, 'acted_at', t.acted_at) AS r
      FROM request_approvals t WHERE $1 IS NOT NULL$q$
    WHEN 'lifecycle' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'item_id', t.item_id, 'quantity', t.quantity,
        'from_status', t.from_status, 'to_status', t.to_status, 'remarks', t.remarks, 'transition_date', t.transition_date, 'created_at', t.created_at,
        'users_profile', jsonb_build_object('full_name', u.full_name)) AS r
      FROM asset_lifecycle_logs t LEFT JOIN users_profile u ON u.id = t.logged_by WHERE $1 IS NOT NULL$q$
    WHEN 'verifications' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'station_id', t.station_id, 'verifier_name', t.verifier_name, 'emp_id', t.emp_id,
        'verification_month', t.verification_month, 'verification_period', t.verification_period, 'completed_at', t.completed_at) AS r
      FROM stock_verifications t WHERE t.verification_month >= to_char($1, 'YYYY-MM')$q$
    WHEN 'bills' THEN $q$SELECT t.id::text AS k, jsonb_build_object('id', t.id, 'bill_month', t.bill_month, 'version', t.version) AS r
      FROM monthly_bills t WHERE $1 IS NOT NULL$q$
    WHEN 'billItems' THEN $q$SELECT t.bill_id::text || '/' || t.item_id::text AS k, jsonb_build_object('bill_id', t.bill_id, 'item_id', t.item_id, 'unit_rate', t.unit_rate,
        'base_rate', t.base_rate, 'gst_percent', t.gst_percent, 'nos_per_kg', t.nos_per_kg) AS r
      FROM monthly_bill_items t WHERE $1 IS NOT NULL$q$
  END;
  IF v_source IS NULL OR p_from IS NULL THEN
    RAISE EXCEPTION 'Unknown part of the full copy.';
  END IF;

  EXECUTE 'SELECT COALESCE(jsonb_agg(jsonb_build_object(''k'', p.k, ''r'', p.r) ORDER BY p.k COLLATE "C"), ''[]''::jsonb) FROM ('
    || 'SELECT q.k, q.r FROM (' || v_source || ') q WHERE q.k COLLATE "C" > $2 ORDER BY q.k COLLATE "C" LIMIT 5000) p'
    INTO v_rows USING p_from, COALESCE(p_after, '');
  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION fn_full_copy_rows(text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION fn_full_copy_rows(text, date, text) TO authenticated;

COMMIT;

-- Check: must return true
SELECT has_function_privilege('authenticated', 'public.fn_full_copy_rows(text, date, text)', 'EXECUTE')
   AND NOT has_function_privilege('anon', 'public.fn_full_copy_rows(text, date, text)', 'EXECUTE') AS full_copy_ready;
