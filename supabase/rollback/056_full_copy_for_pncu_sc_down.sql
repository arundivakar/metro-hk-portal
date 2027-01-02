-- Removes 056. The PNCU SC can then no longer download the full copy; nothing else changes.
DROP FUNCTION IF EXISTS fn_full_copy_rows(text, date, text);
