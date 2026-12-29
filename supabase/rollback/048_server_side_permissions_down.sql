-- Reverts 048_server_side_permissions.sql: moves the original functions back and
-- restores Supabase's default grants. This reopens the gaps 048 closed.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER trg_guard_role_change ON users_profile;
DROP FUNCTION fn_guard_role_change();

DROP FUNCTION public.fn_edit_consumption(uuid, numeric, date, text);
ALTER FUNCTION private.fn_edit_consumption(uuid, numeric, date, text) SET SCHEMA public;
DROP FUNCTION public.fn_delete_consumption(uuid);
ALTER FUNCTION private.fn_delete_consumption(uuid) SET SCHEMA public;
ALTER FUNCTION private.fn_edit_stock_received(uuid, numeric, date, text) SET SCHEMA public;
DROP FUNCTION public.fn_edit_stock_received(uuid, numeric, date, text, text);
ALTER FUNCTION private.fn_edit_stock_received(uuid, numeric, date, text, text) SET SCHEMA public;
DROP FUNCTION public.fn_delete_stock_received(uuid);
ALTER FUNCTION private.fn_delete_stock_received(uuid) SET SCHEMA public;
DROP FUNCTION public.fn_inter_station_transfer(uuid, uuid, uuid, numeric, date, text, uuid, text, numeric);
ALTER FUNCTION private.fn_inter_station_transfer(uuid, uuid, uuid, numeric, date, text, uuid, text, numeric) SET SCHEMA public;
DROP FUNCTION public.fn_transfer_to_depot(uuid, uuid, numeric, date, text, uuid, text);
ALTER FUNCTION private.fn_transfer_to_depot(uuid, uuid, numeric, date, text, uuid, text) SET SCHEMA public;
DROP FUNCTION public.fn_transition_asset_bucket(uuid, uuid, text, text, numeric, text, uuid, date);
ALTER FUNCTION private.fn_transition_asset_bucket(uuid, uuid, text, text, numeric, text, uuid, date) SET SCHEMA public;
DROP FUNCTION public.fn_als_adjust_asset_buckets(uuid, uuid, numeric, numeric, numeric, numeric, text, uuid);
ALTER FUNCTION private.fn_als_adjust_asset_buckets(uuid, uuid, numeric, numeric, numeric, numeric, text, uuid) SET SCHEMA public;
DROP FUNCTION public.fn_edit_asset_log(uuid, numeric, text, date);
ALTER FUNCTION private.fn_edit_asset_log(uuid, numeric, text, date) SET SCHEMA public;
DROP FUNCTION public.fn_delete_asset_log(uuid);
ALTER FUNCTION private.fn_delete_asset_log(uuid) SET SCHEMA public;
DROP FUNCTION public.fn_correct_july_opening_stock(uuid, uuid, numeric, numeric, text, uuid);
ALTER FUNCTION private.fn_correct_july_opening_stock(uuid, uuid, numeric, numeric, text, uuid) SET SCHEMA public;
DROP FUNCTION public.fn_import_master_list(jsonb);
ALTER FUNCTION private.fn_import_master_list(jsonb) SET SCHEMA public;
DROP FUNCTION public.fn_import_station_stock(uuid, jsonb);
ALTER FUNCTION private.fn_import_station_stock(uuid, jsonb) SET SCHEMA public;
DROP FUNCTION public.fn_ist_repair_preview(text, uuid, date);
ALTER FUNCTION private.fn_ist_repair_preview(text, uuid, date) SET SCHEMA public;
DROP FUNCTION public.fn_ist_repair_execute(text, uuid, date, uuid, text);
ALTER FUNCTION private.fn_ist_repair_execute(text, uuid, date, uuid, text) SET SCHEMA public;

DROP FUNCTION private.require_station(uuid, text[], boolean);
DROP SCHEMA private;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION fn_guard_billing_writes(), fn_guard_hktl_role_change() FROM PUBLIC, anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;

NOTIFY pgrst, 'reload schema';
COMMIT;
