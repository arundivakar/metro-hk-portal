-- Reverts 047_hktl_billing_read_only.sql, including HKTL rate editing from 022.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS trg_guard_billing_writes ON consumption_logs;
DROP TRIGGER IF EXISTS trg_guard_billing_writes ON rate_master;
DROP TRIGGER IF EXISTS trg_guard_billing_writes ON inventory_items;
DROP TRIGGER IF EXISTS trg_guard_hktl_role_change ON users_profile;
DROP FUNCTION IF EXISTS fn_guard_billing_writes();
DROP FUNCTION IF EXISTS fn_guard_hktl_role_change();

DROP POLICY IF EXISTS "consumption_logs_select_hktl" ON consumption_logs;

DROP POLICY IF EXISTS "HKTL can update rate_master" ON rate_master;
CREATE POLICY "HKTL can update rate_master" ON rate_master
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM users_profile WHERE id = auth.uid() AND role = 'HKTL')
  );

DROP POLICY IF EXISTS "HKTL can update inventory_items" ON inventory_items;
CREATE POLICY "HKTL can update inventory_items" ON inventory_items
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM users_profile WHERE id = auth.uid() AND role = 'HKTL')
  );

COMMIT;
