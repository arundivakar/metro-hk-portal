import { useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { showLoadError } from '../lib/loadError';

/**
 * Items with no stock and no entry at any station. An empty set until migration
 * 054 is run, so every item is then listed as before.
 */
export async function fetchUnusedItemIds() {
  const { data, error } = await supabase.rpc('fn_unused_item_ids');
  return new Set(error ? [] : data);
}

export function useInventory(stationId) {
  const [inventory, setInventory] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  // Fetch station inventory with item details
  const fetchInventory = useCallback(async (sid = stationId) => {
    if (!sid) return;
    setIsLoading(true);
    setError(null);
    try {
      const { data, error: err } = await supabase
        .from('v_station_inventory_summary')
        .select('*')
        .eq('station_id', sid)
        .order('item_name', { ascending: true });

      if (err) throw err;
      setInventory(data ?? []);
    } catch (err) {
      setError(err.message);
      showLoadError();
    } finally {
      setIsLoading(false);
    }
  }, [stationId]);

  // Add stock received
  const addStockReceived = useCallback(async (payload) => {
    const { data, error: err } = await supabase
      .from('stock_received')
      .insert(payload)
      .select()
      .single();
    if (err) throw err;
    return data;
  }, []);

  // Bulk add stock received
  const bulkAddStockReceived = useCallback(async (payloadArray) => {
    if (!payloadArray || payloadArray.length === 0) return [];
    const { data, error: err } = await supabase
      .from('stock_received')
      .insert(payloadArray)
      .select();
    if (err) throw err;
    return data;
  }, []);

  // Log daily consumption
  const logConsumption = useCallback(async (payload) => {
    const { data, error: err } = await supabase
      .from('consumption_logs')
      .insert(payload)
      .select()
      .single();
    if (err) throw err;
    return data;
  }, []);

  // Fetch stock received log
  const fetchStockReceived = useCallback(async (sid = stationId, filters = {}) => {
    let query = supabase
      .from('stock_received')
      .select(`
        *,
        inventory_items ( name, unit, rate_master ( nos_per_kg, brand, tender_year ) ),
        users_profile ( full_name )
      `)
      .eq('station_id', sid)
      .order('received_date', { ascending: false });

    if (filters.from) query = query.gte('received_date', filters.from);
    if (filters.to) query = query.lte('received_date', filters.to);

    const { data, error: err } = await query;
    if (err) throw err;
    // Exclude Opening Stock entries in JS (space in value breaks Supabase .or() syntax)
    return (data ?? []).filter((l) => l.supplier !== 'Opening Stock Initialization');
  }, [stationId]);

  // Fetch consumption log
  const fetchConsumptionLogs = useCallback(async (sid = stationId, filters = {}) => {
    let query = supabase
      .from('consumption_logs')
      .select(`
        *,
        inventory_items ( name, unit ),
        users_profile ( full_name )
      `)
      .eq('station_id', sid)
      .order('consumption_date', { ascending: false });

    if (filters.from) query = query.gte('consumption_date', filters.from);
    if (filters.to) query = query.lte('consumption_date', filters.to);

    const { data, error: err } = await query;
    if (err) throw err;
    return data ?? [];
  }, [stationId]);

  // Fetch all inventory items from catalogue
  const fetchInventoryItems = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('inventory_items')
      .select('*, rate_master ( unit_rate, tender_year, brand, supplier, nos_per_kg )')
      .eq('is_active', true)
      .limit(1000)   // explicit safeguard — Supabase default can be lower
      .order('name');
    if (err) throw err;
    return data ?? [];
  }, []);


  // Add a new item to the master catalogue. The RPC creates the rate_master and
  // inventory_items rows together, so the item is selectable immediately.
  const addNewCatalogueItem = useCallback(async (payload) => {
    const { data, error: err } = await supabase.rpc('fn_add_catalogue_item', {
      p_item_name:   payload.item_name,
      p_category:    payload.category,
      p_unit:        payload.unit,
      p_base_rate:   payload.base_rate,
      p_gst_percent: payload.gst_percent,
      p_unit_rate:   payload.unit_rate,
      p_tender_year: payload.tender_year || null,
      p_brand:       payload.brand || null,
      p_remarks:     payload.remarks || null,
    });
    if (err) throw err;
    return data;
  }, []);

  const getLowStockItems = useCallback((inv = inventory) => {
    return inv.filter((row) => row.is_low_stock);
  }, [inventory]);

  return {
    inventory,
    isLoading,
    error,
    fetchInventory,
    addStockReceived,
    bulkAddStockReceived,
    logConsumption,
    fetchStockReceived,
    fetchConsumptionLogs,
    fetchInventoryItems,
    addNewCatalogueItem,
    getLowStockItems,
  };
}
