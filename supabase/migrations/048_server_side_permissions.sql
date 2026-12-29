-- =============================================================================
-- 048_server_side_permissions.sql
-- Enforce in the database the permissions the screens already show.
--
-- 1. Nobody can change a role through the API (users_profile_update_own let any
--    user make themselves ALS). Roles are changed in the SQL editor or with the
--    service role, as today.
-- 2. The functions the portal calls now check the caller first. Each existing
--    function is MOVED, unchanged, to the private schema, and a function with
--    the same name and parameters checks the caller and then runs it. Stock,
--    transfer and billing logic is not edited.
-- 3. Functions no screen uses (wipe, legacy import, ...) can no longer be
--    called by signed-in or anonymous users.
-- 4. Fixes editing a receipt on the Depot Transfer page (see below).
-- 5. Signed-out visitors can no longer read tables or views, or run functions.
--
-- No table, column or row is changed. Requires 047.
-- The SQL editor and the service role are not affected.
-- Rollback: supabase/rollback/048_server_side_permissions_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;

-- Passes for ALS, for HKTL when listed, for an SC assigned to p_station, and,
-- with p_mutt, for an SC assigned to MUTT. Everyone else gets an error.
CREATE FUNCTION private.require_station(p_station uuid, p_roles text[], p_mutt boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role text;
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated') THEN
    RETURN;  -- SQL editor or service role
  END IF;
  SELECT role INTO v_role FROM users_profile WHERE id = auth.uid();
  IF v_role = 'ALS' THEN RETURN; END IF;
  IF v_role = 'HKTL' AND 'HKTL' = ANY (p_roles) THEN RETURN; END IF;
  IF v_role = 'SC' AND 'SC' = ANY (p_roles) AND EXISTS (
    SELECT 1 FROM user_stations us JOIN stations s ON s.id = us.station_id
     WHERE us.user_id = auth.uid()
       AND (us.station_id = p_station OR (p_mutt AND s.code = 'MUTT'))
  ) THEN RETURN; END IF;
  RAISE EXCEPTION 'You do not have permission to do this'
    USING ERRCODE = '42501';
END;
$$;

-- 1. Roles.
CREATE FUNCTION fn_guard_role_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND COALESCE(auth.jwt() ->> 'role', '') IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Roles cannot be changed from the portal'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_guard_role_change
  BEFORE UPDATE ON users_profile
  FOR EACH ROW EXECUTE FUNCTION fn_guard_role_change();

-- 2. Checked functions.
-- ALS; SC of the station; SC at MUTT for depot transfers
ALTER FUNCTION public.fn_edit_consumption(uuid, numeric, date, text) SET SCHEMA private;
CREATE FUNCTION public.fn_edit_consumption(
  p_log_id uuid,
  p_new_quantity numeric,
  p_new_date date,
  p_remarks text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM consumption_logs WHERE id = p_log_id), ARRAY['SC'], EXISTS (
    SELECT 1 FROM consumption_logs WHERE id = p_log_id AND remarks LIKE 'Depot Transfer Out%'));
  PERFORM private.fn_edit_consumption(p_log_id, p_new_quantity, p_new_date, p_remarks);
END;
$$;

-- ALS; SC of the station; SC at MUTT for depot transfers
ALTER FUNCTION public.fn_delete_consumption(uuid) SET SCHEMA private;
CREATE FUNCTION public.fn_delete_consumption(
  p_log_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM consumption_logs WHERE id = p_log_id), ARRAY['SC'], EXISTS (
    SELECT 1 FROM consumption_logs WHERE id = p_log_id AND remarks LIKE 'Depot Transfer Out%'));
  PERFORM private.fn_delete_consumption(p_log_id);
END;
$$;

-- Older duplicate: moved away and not replaced. With both versions public, the
-- Depot Transfer page's edit of a receipt failed as ambiguous (PGRST203). The
-- version below accepts the same four parameters.
ALTER FUNCTION public.fn_edit_stock_received(uuid, numeric, date, text) SET SCHEMA private;

-- ALS; SC of the station
ALTER FUNCTION public.fn_edit_stock_received(uuid, numeric, date, text, text) SET SCHEMA private;
CREATE FUNCTION public.fn_edit_stock_received(
  p_log_id uuid,
  p_new_quantity numeric,
  p_new_date date,
  p_remarks text,
  p_new_supplier text DEFAULT NULL::text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM stock_received WHERE id = p_log_id), ARRAY['SC']);
  PERFORM private.fn_edit_stock_received(p_log_id, p_new_quantity, p_new_date, p_remarks, p_new_supplier);
END;
$$;

-- ALS; SC of the station
ALTER FUNCTION public.fn_delete_stock_received(uuid) SET SCHEMA private;
CREATE FUNCTION public.fn_delete_stock_received(
  p_log_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM stock_received WHERE id = p_log_id), ARRAY['SC']);
  PERFORM private.fn_delete_stock_received(p_log_id);
END;
$$;

-- ALS; SC of the receiving station
ALTER FUNCTION public.fn_inter_station_transfer(uuid, uuid, uuid, numeric, date, text, uuid, text, numeric) SET SCHEMA private;
CREATE FUNCTION public.fn_inter_station_transfer(
  p_source_station_id uuid,
  p_dest_station_id uuid,
  p_item_id uuid,
  p_quantity numeric,
  p_transfer_date date,
  p_dest_station_code text,
  p_logged_by uuid,
  p_remarks text DEFAULT NULL::text,
  p_unit_rate numeric DEFAULT NULL::numeric
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(p_dest_station_id, ARRAY['SC']);
  RETURN private.fn_inter_station_transfer(p_source_station_id, p_dest_station_id, p_item_id, p_quantity, p_transfer_date, p_dest_station_code, p_logged_by, p_remarks, p_unit_rate);
END;
$$;

-- ALS; SC at MUTT, from any station
ALTER FUNCTION public.fn_transfer_to_depot(uuid, uuid, numeric, date, text, uuid, text) SET SCHEMA private;
CREATE FUNCTION public.fn_transfer_to_depot(
  p_source_station_id uuid,
  p_item_id uuid,
  p_quantity numeric,
  p_transfer_date date,
  p_source_station_code text,
  p_logged_by uuid,
  p_remarks text DEFAULT NULL::text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY['SC'], true);
  PERFORM private.fn_transfer_to_depot(p_source_station_id, p_item_id, p_quantity, p_transfer_date, p_source_station_code, p_logged_by, p_remarks);
END;
$$;

-- ALS; SC of the station
ALTER FUNCTION public.fn_transition_asset_bucket(uuid, uuid, text, text, numeric, text, uuid, date) SET SCHEMA private;
CREATE FUNCTION public.fn_transition_asset_bucket(
  p_station_id uuid,
  p_item_id uuid,
  p_from_status text,
  p_to_status text,
  p_quantity numeric,
  p_remarks text,
  p_user_id uuid,
  p_transition_date date DEFAULT NULL::date
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(p_station_id, ARRAY['SC']);
  PERFORM private.fn_transition_asset_bucket(p_station_id, p_item_id, p_from_status, p_to_status, p_quantity, p_remarks, p_user_id, p_transition_date);
END;
$$;

-- ALS; SC of the station
ALTER FUNCTION public.fn_als_adjust_asset_buckets(uuid, uuid, numeric, numeric, numeric, numeric, text, uuid) SET SCHEMA private;
CREATE FUNCTION public.fn_als_adjust_asset_buckets(
  p_station_id uuid,
  p_item_id uuid,
  p_in_use numeric,
  p_damaged numeric,
  p_disposed numeric,
  p_scrapped numeric DEFAULT NULL::numeric,
  p_remarks text DEFAULT ''::text,
  p_user_id uuid DEFAULT NULL::uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(p_station_id, ARRAY['SC']);
  PERFORM private.fn_als_adjust_asset_buckets(p_station_id, p_item_id, p_in_use, p_damaged, p_disposed, p_scrapped, p_remarks, p_user_id);
END;
$$;

-- ALS; HKTL; SC of the station
ALTER FUNCTION public.fn_edit_asset_log(uuid, numeric, text, date) SET SCHEMA private;
CREATE FUNCTION public.fn_edit_asset_log(
  p_log_id uuid,
  p_new_quantity numeric,
  p_remarks text,
  p_transition_date date DEFAULT NULL::date
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM asset_lifecycle_logs WHERE id = p_log_id), ARRAY['SC', 'HKTL']);
  PERFORM private.fn_edit_asset_log(p_log_id, p_new_quantity, p_remarks, p_transition_date);
END;
$$;

-- ALS; HKTL; SC of the station
ALTER FUNCTION public.fn_delete_asset_log(uuid) SET SCHEMA private;
CREATE FUNCTION public.fn_delete_asset_log(
  p_log_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station((SELECT station_id FROM asset_lifecycle_logs WHERE id = p_log_id), ARRAY['SC', 'HKTL']);
  PERFORM private.fn_delete_asset_log(p_log_id);
END;
$$;

-- ALS only
ALTER FUNCTION public.fn_correct_july_opening_stock(uuid, uuid, numeric, numeric, text, uuid) SET SCHEMA private;
CREATE FUNCTION public.fn_correct_july_opening_stock(
  p_station_id uuid,
  p_item_id uuid,
  p_old_opening_stock numeric,
  p_new_opening_stock numeric,
  p_reason text,
  p_applied_by uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY[]::text[]);
  PERFORM private.fn_correct_july_opening_stock(p_station_id, p_item_id, p_old_opening_stock, p_new_opening_stock, p_reason, p_applied_by);
END;
$$;

-- ALS only
ALTER FUNCTION public.fn_import_master_list(jsonb) SET SCHEMA private;
CREATE FUNCTION public.fn_import_master_list(
  p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY[]::text[]);
  PERFORM private.fn_import_master_list(p_payload);
END;
$$;

-- ALS only
ALTER FUNCTION public.fn_import_station_stock(uuid, jsonb) SET SCHEMA private;
CREATE FUNCTION public.fn_import_station_stock(
  p_station_id uuid,
  p_payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY[]::text[]);
  PERFORM private.fn_import_station_stock(p_station_id, p_payload);
END;
$$;

-- ALS only
ALTER FUNCTION public.fn_ist_repair_preview(text, uuid, date) SET SCHEMA private;
CREATE FUNCTION public.fn_ist_repair_preview(
  p_action text,
  p_target_log_id uuid,
  p_new_date date DEFAULT NULL::date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY[]::text[]);
  RETURN private.fn_ist_repair_preview(p_action, p_target_log_id, p_new_date);
END;
$$;

-- ALS only
ALTER FUNCTION public.fn_ist_repair_execute(text, uuid, date, uuid, text) SET SCHEMA private;
CREATE FUNCTION public.fn_ist_repair_execute(
  p_action text,
  p_target_log_id uuid,
  p_new_date date DEFAULT NULL::date,
  p_repaired_by uuid DEFAULT NULL::uuid,
  p_notes text DEFAULT NULL::text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM private.require_station(NULL, ARRAY[]::text[]);
  RETURN private.fn_ist_repair_execute(p_action, p_target_log_id, p_new_date, p_repaired_by, p_notes);
END;
$$;

-- 3. Functions no screen uses.
REVOKE EXECUTE ON FUNCTION
  public.fn_wipe_database(),
  public.fn_import_inventory(uuid, boolean, jsonb),
  public.fn_adjust_single_stock(uuid, uuid, numeric),
  public.fn_issue_consumable_asset(uuid, uuid, numeric, text, uuid),
  public.fn_update_asset_status_split(uuid, text, numeric, text, uuid),
  public.fn_als_adjust_asset_buckets(uuid, uuid, integer, integer, integer, text, uuid)
FROM PUBLIC, anon, authenticated;

-- 5. Nothing for signed-out visitors; signed-in users keep what they had.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'fn\_%' AND p.prokind = 'f'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION
  public.fn_edit_consumption(uuid, numeric, date, text),
  public.fn_delete_consumption(uuid),
  public.fn_edit_stock_received(uuid, numeric, date, text, text),
  public.fn_delete_stock_received(uuid),
  public.fn_inter_station_transfer(uuid, uuid, uuid, numeric, date, text, uuid, text, numeric),
  public.fn_transfer_to_depot(uuid, uuid, numeric, date, text, uuid, text),
  public.fn_transition_asset_bucket(uuid, uuid, text, text, numeric, text, uuid, date),
  public.fn_als_adjust_asset_buckets(uuid, uuid, numeric, numeric, numeric, numeric, text, uuid),
  public.fn_edit_asset_log(uuid, numeric, text, date),
  public.fn_delete_asset_log(uuid),
  public.fn_correct_july_opening_stock(uuid, uuid, numeric, numeric, text, uuid),
  public.fn_import_master_list(jsonb),
  public.fn_import_station_stock(uuid, jsonb),
  public.fn_ist_repair_preview(text, uuid, date),
  public.fn_ist_repair_execute(text, uuid, date, uuid, text),
  public.fn_get_all_stations_spend(text)
TO authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

NOTIFY pgrst, 'reload schema';
COMMIT;
