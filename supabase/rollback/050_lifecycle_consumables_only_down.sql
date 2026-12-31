-- Removes the rule from 050 and adds the cleared quantities back.
BEGIN;
DROP TRIGGER IF EXISTS trg_lifecycle_consumables_only ON station_inventory;
DROP FUNCTION IF EXISTS fn_lifecycle_consumables_only();
UPDATE station_inventory si
   SET quantity_in_use   = COALESCE(si.quantity_in_use, 0)   + b.quantity_in_use,
       quantity_damaged  = COALESCE(si.quantity_damaged, 0)  + b.quantity_damaged,
       quantity_disposed = COALESCE(si.quantity_disposed, 0) + b.quantity_disposed,
       quantity_scrapped = COALESCE(si.quantity_scrapped, 0) + b.quantity_scrapped
  FROM (SELECT station_inventory_id,
               SUM(COALESCE(quantity_in_use, 0))   AS quantity_in_use,
               SUM(COALESCE(quantity_damaged, 0))  AS quantity_damaged,
               SUM(COALESCE(quantity_disposed, 0)) AS quantity_disposed,
               SUM(COALESCE(quantity_scrapped, 0)) AS quantity_scrapped
          FROM private.lifecycle_cleanup_050 GROUP BY station_inventory_id) b
 WHERE si.id = b.station_inventory_id;
DROP TABLE private.lifecycle_cleanup_050;
COMMIT;
