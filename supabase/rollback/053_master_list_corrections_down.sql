-- Removes the whole-number rule and restores the values changed by 053.
BEGIN;
DROP TRIGGER IF EXISTS trg_a_whole_numbers ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_whole_numbers_edit ON consumption_logs;
DROP TRIGGER IF EXISTS trg_a_whole_numbers ON stock_received;
DROP TRIGGER IF EXISTS trg_a_whole_numbers_edit ON stock_received;
DROP FUNCTION IF EXISTS fn_whole_numbers_for_nos();

UPDATE rate_master t
   SET nos_per_kg = (b.old_row->>'nos_per_kg')::numeric, base_rate = (b.old_row->>'base_rate')::numeric,
       unit_rate = (b.old_row->>'unit_rate')::numeric, category = b.old_row->>'category'
  FROM private.master_fix_053 b WHERE b.source_table = 'rate_master' AND b.row_id = t.id;
UPDATE inventory_items t SET category = b.old_row->>'category'
  FROM private.master_fix_053 b WHERE b.source_table = 'inventory_items' AND b.row_id = t.id;
UPDATE stock_received t SET unit_rate = (b.old_row->>'unit_rate')::numeric
  FROM private.master_fix_053 b WHERE b.source_table = 'stock_received' AND b.row_id = t.id;
UPDATE station_inventory t
   SET quantity_in_use   = COALESCE(t.quantity_in_use, 0)   + COALESCE((b.old_row->>'quantity_in_use')::numeric, 0),
       quantity_damaged  = COALESCE(t.quantity_damaged, 0)  + COALESCE((b.old_row->>'quantity_damaged')::numeric, 0),
       quantity_disposed = COALESCE(t.quantity_disposed, 0) + COALESCE((b.old_row->>'quantity_disposed')::numeric, 0),
       quantity_scrapped = COALESCE(t.quantity_scrapped, 0) + COALESCE((b.old_row->>'quantity_scrapped')::numeric, 0)
  FROM private.master_fix_053 b WHERE b.source_table = 'station_inventory' AND b.row_id = t.id;
DROP TABLE private.master_fix_053;
COMMIT;
