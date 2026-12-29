import { supabase, fetchAll } from './supabase';

/*
 * Finalised monthly bills (migration 049). One bill covers all stations.
 * Saved figures are returned in the same shape as inventory_items and
 * consumption_logs rows, so the Monthly Bill screen and PDF calculate them with
 * exactly the same code as a live month.
 */

/** Versions of a month, newest first; null while migration 049 is not installed. */
export async function listBillVersions(month) {
  const { data, error } = await supabase
    .from('monthly_bills')
    .select('*')
    .eq('bill_month', `${month}-01`)
    .order('version', { ascending: false });
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null;
  if (error) throw error;
  return data;
}

const toItem = (r) => ({
  id: r.item_id,
  name: r.item_name,
  unit: r.unit,
  rate_master: {
    unit_rate: r.unit_rate, tender_year: r.tender_year, brand: r.brand,
    supplier: r.supplier, nos_per_kg: r.nos_per_kg,
  },
});

/** Items of a saved bill with the names, units and rates it was billed at. */
export async function getSavedItems(billId) {
  const { data, error } = await fetchAll(
    supabase.from('monthly_bill_items').select('*').eq('bill_id', billId).order('sl_no'));
  if (error) throw error;
  return data.map(toItem);
}

/** Saved quantities of a bill, one row per item and station. */
export async function getSavedLogs(billId, items) {
  const { data, error } = await fetchAll(
    supabase.from('monthly_bill_quantities').select('item_id, station_code, quantity')
      .eq('bill_id', billId).order('item_id').order('station_code'));
  if (error) throw error;
  const byId = new Map(items.map((i) => [i.id, i]));
  return data.map((r) => ({
    item_id: r.item_id,
    quantity_used: r.quantity,
    remarks: null,
    stations: { code: r.station_code },
    inventory_items: byId.get(r.item_id),
  }));
}

/** A reopened month: live items and entries, at the saved names, units and rates. */
export function applySavedRates(savedItems, items, logs) {
  const saved = new Map(savedItems.map((i) => [i.id, i]));
  return {
    items: [...savedItems, ...items.filter((i) => !saved.has(i.id))],
    logs: logs.map((l) => (saved.has(l.item_id) ? { ...l, inventory_items: saved.get(l.item_id) } : l)),
  };
}

export async function finaliseBill(month, total) {
  const { error } = await supabase.rpc('finalise_monthly_bill', {
    p_month: `${month}-01`, p_expected_total: Number(total.toFixed(2)),
  });
  if (error) throw error;
}

export async function reopenBill(month, reason) {
  const { error } = await supabase.rpc('reopen_monthly_bill', { p_month: `${month}-01`, p_reason: reason });
  if (error) throw error;
}
