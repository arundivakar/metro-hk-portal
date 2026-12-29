-- =============================================================================
-- 049_monthly_bill_finalise.sql
-- One bill per month for all 25 stations, finalised and reopened by ALS.
--
-- 1. monthly_bills: one row per finalised version of a month. The row records
--    who finalised and reopened it, when and why, and is never deleted, so the
--    table is also the audit trail.
-- 2. monthly_bill_items / monthly_bill_quantities: the rates, GST and names of
--    every item, and the quantity and amount per item and station, as saved.
-- 3. A finalised month refuses changes to billed consumption until ALS reopens
--    it. Transfer-outs are never billed, so they are not locked.
-- 4. A reopened month keeps its saved rates; the next version reuses them.
--
-- The calculation is the one of MonthlyBill.jsx and pdfGenerator.js. Existing
-- tables, rows and functions are not changed. Requires 047 and 048.
-- Rollback: supabase/rollback/049_monthly_bill_finalise_down.sql
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE monthly_bills (
  id                uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_month        date          NOT NULL CHECK (extract(day FROM bill_month) = 1),
  version           int           NOT NULL CHECK (version > 0),
  status            text          NOT NULL DEFAULT 'final' CHECK (status IN ('final', 'reopened')),
  total_amount      numeric(14,2) NOT NULL,
  finalised_by      uuid          NOT NULL,
  finalised_by_name text,
  finalised_at      timestamptz   NOT NULL DEFAULT now(),
  reopened_by       uuid,
  reopened_by_name  text,
  reopened_at       timestamptz,
  reopen_reason     text,
  UNIQUE (bill_month, version),
  CHECK ((status = 'final' AND reopened_by IS NULL AND reopened_at IS NULL AND reopen_reason IS NULL)
      OR (status = 'reopened' AND reopened_by IS NOT NULL AND reopened_at IS NOT NULL AND btrim(reopen_reason) <> ''))
);
CREATE UNIQUE INDEX uq_monthly_bills_one_final ON monthly_bills (bill_month) WHERE status = 'final';

-- No foreign keys to the item master: a saved bill must outlive changes to it.
CREATE TABLE monthly_bill_items (
  bill_id     uuid    NOT NULL REFERENCES monthly_bills(id),
  item_id     uuid    NOT NULL,
  sl_no       int     NOT NULL,
  item_name   text    NOT NULL,
  unit        text    NOT NULL,
  brand       text,
  supplier    text,
  tender_year text,
  unit_rate   numeric NOT NULL,   -- includes GST, as billed
  base_rate   numeric,
  gst_percent numeric,
  nos_per_kg  numeric,
  is_billed   boolean NOT NULL,   -- false: tender year before 2024
  PRIMARY KEY (bill_id, item_id)
);

CREATE TABLE monthly_bill_quantities (
  bill_id      uuid    NOT NULL,
  item_id      uuid    NOT NULL,
  station_code text    NOT NULL,
  quantity     numeric NOT NULL,  -- as stored in consumption_logs (ml, g, Nos)
  billing_qty  numeric NOT NULL,  -- Ltr, Kg, Nos
  amount       numeric NOT NULL,  -- not rounded; only totals are
  PRIMARY KEY (bill_id, item_id, station_code),
  FOREIGN KEY (bill_id, item_id) REFERENCES monthly_bill_items (bill_id, item_id)
);

-- Read: ALS and HKTL. Write: only through the two functions below.
ALTER TABLE monthly_bills           ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_bill_items      ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_bill_quantities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON monthly_bills, monthly_bill_items, monthly_bill_quantities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON monthly_bills, monthly_bill_items, monthly_bill_quantities TO authenticated;
CREATE POLICY monthly_bills_select ON monthly_bills FOR SELECT TO authenticated
  USING ((SELECT role FROM users_profile WHERE id = auth.uid()) IN ('ALS', 'HKTL'));
CREATE POLICY monthly_bill_items_select ON monthly_bill_items FOR SELECT TO authenticated
  USING ((SELECT role FROM users_profile WHERE id = auth.uid()) IN ('ALS', 'HKTL'));
CREATE POLICY monthly_bill_quantities_select ON monthly_bill_quantities FOR SELECT TO authenticated
  USING ((SELECT role FROM users_profile WHERE id = auth.uid()) IN ('ALS', 'HKTL'));

-- ─── Helpers ────────────────────────────────────────────────────────────────
CREATE FUNCTION private.is_transfer_out(p_remarks text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p_remarks LIKE 'Inter-Station Transfer Out%' OR p_remarks LIKE 'Depot Transfer Out%', false);
$$;

-- Same rule as the screen: "before 2024" in the text, or a start year below 2024.
CREATE FUNCTION private.is_billed_tender(p_tender text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p_tender, '') NOT ILIKE '%before 2024%'
     AND COALESCE(substring(split_part(p_tender, '-', 1) FROM '^\s*(\d+)')::numeric NOT BETWEEN 1 AND 2023, true);
$$;

-- Same rule as toBillingQty() in src/utils/units.js.
CREATE FUNCTION private.billing_qty(p_qty numeric, p_unit text, p_nos_per_kg numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_nos_per_kg > 0 THEN p_qty / p_nos_per_kg
              WHEN p_unit IN ('ml', 'mL', 'g', 'Ltr', 'L', 'Kg', 'kg') THEN p_qty / 1000
              ELSE p_qty END;
$$;

-- Name of the signed-in ALS; an error for everyone else.
CREATE FUNCTION private.require_als_name() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user users_profile%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM users_profile WHERE id = auth.uid();
  IF v_user.role IS DISTINCT FROM 'ALS' THEN
    RAISE EXCEPTION 'Only ALS can finalise or reopen a bill' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(v_user.full_name, v_user.employee_id, 'ALS');
END;
$$;

-- ─── Finalise ───────────────────────────────────────────────────────────────
-- p_expected_total is the total ALS sees. If the database calculates another
-- one, something changed since the page was loaded and nothing is saved.
CREATE FUNCTION public.finalise_monthly_bill(p_month date, p_expected_total numeric) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name  text := private.require_als_name();
  v_month date := date_trunc('month', p_month)::date;
  v_next  date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_prev  monthly_bills%ROWTYPE;
  v_bill  uuid;
  v_total numeric;
BEGIN
  IF v_month IS NULL OR p_expected_total IS NULL THEN
    RAISE EXCEPTION 'Month and total are required';
  END IF;
  IF v_next > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'A month can be finalised only after it has ended';
  END IF;

  -- Waits for consumption being saved in this month, and holds back new entries.
  PERFORM pg_advisory_xact_lock(49, to_char(v_month, 'YYYYMM')::int);

  SELECT * INTO v_prev FROM monthly_bills WHERE bill_month = v_month ORDER BY version DESC LIMIT 1;
  IF v_prev.status = 'final' THEN
    RAISE EXCEPTION 'The bill of % is already final', to_char(v_month, 'FMMonth YYYY');
  END IF;

  INSERT INTO monthly_bills (bill_month, version, total_amount, finalised_by, finalised_by_name)
  VALUES (v_month, COALESCE(v_prev.version, 0) + 1, round(p_expected_total, 2), auth.uid(), v_name)
  RETURNING id INTO v_bill;

  -- Items: as saved in the version being replaced, otherwise from the masters.
  INSERT INTO monthly_bill_items
  SELECT v_bill, x.item_id,
         row_number() OVER (ORDER BY x.sort, x.item_name, x.item_id),
         x.item_name, x.unit, x.brand, x.supplier, x.tender_year,
         x.unit_rate, x.base_rate, x.gst_percent, x.nos_per_kg,
         private.is_billed_tender(x.tender_year)
    FROM (
      SELECT p.item_id, 0 AS sort, p.item_name, p.unit, p.brand, p.supplier, p.tender_year,
             p.unit_rate, p.base_rate, p.gst_percent, p.nos_per_kg
        FROM monthly_bill_items p WHERE p.bill_id = v_prev.id
      UNION ALL
      SELECT ii.id, CASE WHEN ii.is_active THEN 0 ELSE 1 END, ii.name, COALESCE(NULLIF(ii.unit, ''), 'Nos'),
             rm.brand, rm.supplier, rm.tender_year,
             COALESCE(rm.unit_rate, 0), rm.base_rate, rm.gst_percent, rm.nos_per_kg
        FROM inventory_items ii
        LEFT JOIN rate_master rm ON rm.id = ii.rate_master_id
       WHERE (ii.is_active OR EXISTS (
               SELECT 1 FROM consumption_logs cl
                WHERE cl.item_id = ii.id AND cl.consumption_date >= v_month AND cl.consumption_date < v_next
                  AND NOT private.is_transfer_out(cl.remarks)))
         AND NOT EXISTS (SELECT 1 FROM monthly_bill_items p WHERE p.bill_id = v_prev.id AND p.item_id = ii.id)
    ) x;

  INSERT INTO monthly_bill_quantities
  SELECT v_bill, q.item_id, q.code, q.quantity, q.billing_qty, q.billing_qty * q.unit_rate
    FROM (
      SELECT i.item_id, s.code, sum(cl.quantity_used) AS quantity, i.unit_rate,
             private.billing_qty(sum(cl.quantity_used), i.unit, i.nos_per_kg) AS billing_qty
        FROM consumption_logs cl
        JOIN stations s           ON s.id = cl.station_id
        JOIN monthly_bill_items i ON i.bill_id = v_bill AND i.item_id = cl.item_id AND i.is_billed
       WHERE cl.consumption_date >= v_month AND cl.consumption_date < v_next
         AND NOT private.is_transfer_out(cl.remarks)
       GROUP BY i.item_id, s.code, i.unit, i.nos_per_kg, i.unit_rate
    ) q;

  SELECT COALESCE(sum(amount), 0) INTO v_total FROM monthly_bill_quantities WHERE bill_id = v_bill;
  -- One paisa: the browser and the database may round an exact half differently.
  IF abs(round(v_total, 2) - round(p_expected_total, 2)) > 0.01 THEN
    RAISE EXCEPTION 'The bill has changed since you opened it (now Rs. %). Reload the page and check it again', round(v_total, 2);
  END IF;
  RETURN v_bill;
END;
$$;

-- ─── Reopen ─────────────────────────────────────────────────────────────────
CREATE FUNCTION public.reopen_monthly_bill(p_month date, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_name  text := private.require_als_name();
  v_month date := date_trunc('month', p_month)::date;
BEGIN
  IF COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A reason is required to reopen a bill';
  END IF;
  PERFORM pg_advisory_xact_lock(49, to_char(v_month, 'YYYYMM')::int);
  UPDATE monthly_bills
     SET status = 'reopened', reopened_by = auth.uid(), reopened_by_name = v_name,
         reopened_at = now(), reopen_reason = btrim(p_reason)
   WHERE bill_month = v_month AND status = 'final';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The bill of % is not final', to_char(v_month, 'FMMonth YYYY');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.finalise_monthly_bill(date, numeric), public.reopen_monthly_bill(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalise_monthly_bill(date, numeric), public.reopen_monthly_bill(date, text) TO authenticated;

-- ─── Lock ───────────────────────────────────────────────────────────────────
CREATE FUNCTION private.lock_finalised_month() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_months date[] := '{}';
  v_month  date;
BEGIN
  -- Only who logged it changed (for example, a user account is removed).
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'logged_by' = to_jsonb(OLD) - 'logged_by' THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' AND NOT private.is_transfer_out(OLD.remarks) THEN
    v_months := v_months || date_trunc('month', OLD.consumption_date)::date;
  END IF;
  IF TG_OP <> 'DELETE' AND NOT private.is_transfer_out(NEW.remarks) THEN
    v_months := v_months || date_trunc('month', NEW.consumption_date)::date;
  END IF;
  FOR v_month IN SELECT DISTINCT m FROM unnest(v_months) m ORDER BY m LOOP
    PERFORM pg_advisory_xact_lock_shared(49, to_char(v_month, 'YYYYMM')::int);
    IF EXISTS (SELECT 1 FROM monthly_bills WHERE bill_month = v_month AND status = 'final') THEN
      RAISE EXCEPTION 'The bill of % is final, so its consumption cannot be changed. ALS can reopen the bill.', to_char(v_month, 'FMMonth YYYY');
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_lock_finalised_month
  BEFORE INSERT OR UPDATE OR DELETE ON consumption_logs
  FOR EACH ROW EXECUTE FUNCTION private.lock_finalised_month();

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
