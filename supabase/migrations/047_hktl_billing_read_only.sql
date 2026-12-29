-- =============================================================================
-- 047_hktl_billing_read_only.sql
-- Monthly Bill for HKTL (Team Leads): view all stations, change nothing.
--
-- 1. HKTL may SELECT consumption_logs for every station (the bill is computed
--    in the browser from these rows).
-- 2. HKTL loses the rate_master / inventory_items UPDATE granted in 022.
-- 3. Billing source tables reject every write from an API caller whose role is
--    not HKS, SC or ALS. This is a trigger, not RLS, because the SECURITY
--    DEFINER functions (fn_edit_consumption, fn_import_master_list, ...) bypass
--    RLS and do not check the caller. Callers with no session (anon key) or no
--    profile are rejected too, otherwise an HKTL could simply sign out first.
-- 4. HKTL cannot change its own role (users_profile_update_own allows it).
--
-- No table, column or row is changed. ALS, SC and HKS policies are untouched.
-- The SQL editor and the service role are not affected by the guards.
-- Rollback: supabase/rollback/047_hktl_billing_read_only_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Read access. Separate policy, so consumption_logs_select (029) stays as is.
DROP POLICY IF EXISTS "consumption_logs_select_hktl" ON consumption_logs;
CREATE POLICY "consumption_logs_select_hktl"
  ON consumption_logs FOR SELECT TO authenticated
  USING ((SELECT role FROM users_profile WHERE id = auth.uid()) = 'HKTL');

-- 2. Remove HKTL's rate and item editing.
DROP POLICY IF EXISTS "HKTL can update rate_master" ON rate_master;
DROP POLICY IF EXISTS "HKTL can update inventory_items" ON inventory_items;

-- 3. Write guard.
CREATE OR REPLACE FUNCTION fn_guard_billing_writes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_role text;
BEGIN
  -- Only browser/API sessions are checked.
  IF COALESCE(auth.jwt() ->> 'role', '') IN ('anon', 'authenticated') THEN
    SELECT role INTO v_role FROM users_profile WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('HKS', 'SC', 'ALS') THEN
      RAISE EXCEPTION 'Billing data is read-only for your role'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NULL;  -- ignored for statement-level triggers
END;
$$;
REVOKE ALL ON FUNCTION fn_guard_billing_writes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_billing_writes ON consumption_logs;
CREATE TRIGGER trg_guard_billing_writes
  BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON consumption_logs
  FOR EACH STATEMENT EXECUTE FUNCTION fn_guard_billing_writes();

DROP TRIGGER IF EXISTS trg_guard_billing_writes ON rate_master;
CREATE TRIGGER trg_guard_billing_writes
  BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON rate_master
  FOR EACH STATEMENT EXECUTE FUNCTION fn_guard_billing_writes();

DROP TRIGGER IF EXISTS trg_guard_billing_writes ON inventory_items;
CREATE TRIGGER trg_guard_billing_writes
  BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON inventory_items
  FOR EACH STATEMENT EXECUTE FUNCTION fn_guard_billing_writes();

-- 4. An HKTL session cannot promote itself.
CREATE OR REPLACE FUNCTION fn_guard_hktl_role_change()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.id = auth.uid() AND OLD.role = 'HKTL' AND NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'You cannot change your own role'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION fn_guard_hktl_role_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_hktl_role_change ON users_profile;
CREATE TRIGGER trg_guard_hktl_role_change
  BEFORE UPDATE ON users_profile
  FOR EACH ROW EXECUTE FUNCTION fn_guard_hktl_role_change();

COMMIT;
