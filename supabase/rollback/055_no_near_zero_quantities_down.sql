-- Undo 055_no_near_zero_quantities.sql
BEGIN;
DROP TRIGGER IF EXISTS trg_a_near_zero ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_near_zero_edit ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_near_zero ON stock_received;
DROP TRIGGER IF EXISTS trg_a_near_zero_edit ON stock_received;
DROP FUNCTION IF EXISTS fn_no_near_zero_quantity();
COMMIT;
