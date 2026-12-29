-- Reverts 049_monthly_bill_finalise.sql. Refuses if any bill was ever finalised,
-- because the saved bills and their audit trail would be lost. In that case only
-- remove the lock:  DROP TRIGGER trg_lock_finalised_month ON consumption_logs;
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM monthly_bills) THEN
    RAISE EXCEPTION 'Finalised bills exist; nothing was changed. Keep the tables, or export them first.';
  END IF;
END $$;

DROP TRIGGER trg_lock_finalised_month ON consumption_logs;
DROP FUNCTION private.lock_finalised_month();
DROP FUNCTION public.finalise_monthly_bill(date, numeric);
DROP FUNCTION public.reopen_monthly_bill(date, text);
DROP FUNCTION private.require_als_name();
DROP FUNCTION private.billing_qty(numeric, text, numeric);
DROP FUNCTION private.is_billed_tender(text);
DROP FUNCTION private.is_transfer_out(text);
DROP TABLE monthly_bill_quantities;
DROP TABLE monthly_bill_items;
DROP TABLE monthly_bills;

NOTIFY pgrst, 'reload schema';
COMMIT;
