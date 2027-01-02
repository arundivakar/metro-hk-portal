-- Removes 052. WARNING: deletes every saved verification report. The list of
-- completed verifications in stock_verifications is kept.
BEGIN;
DROP FUNCTION IF EXISTS public.fn_save_stock_verification(uuid, text, text, text, text, jsonb, text);
DROP TABLE IF EXISTS stock_verification_reports;
NOTIFY pgrst, 'reload schema';
COMMIT;
