import React, { useEffect, useState, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { toDisplayValue, getDisplayUnit, quantityProblem, editedToBase } from '../utils/units';
import SearchableSelect from '../components/ui/SearchableSelect';
import { TrendingDown, Calendar, FileText, Calculator, History, Pencil, Trash2, Plus, Package } from 'lucide-react';
import MonthPicker from '../components/ui/MonthPicker';
import Layout from '../components/layout/Layout';
import { Card, CardHeader } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import Alert from '../components/ui/Alert';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { useInventory } from '../hooks/useInventory';
import { supabase, fetchAll } from '../lib/supabase';
import { ROLES, ALS_GROUPS } from '../lib/constants';
import { generateMonthlyBillPdf } from '../lib/pdfGenerator';
import { formatDate, localDate } from '../utils/dateHelpers';
import toast from 'react-hot-toast';
import { brandAndTender } from '../utils/itemLabel';

export default function StockMovement() {
  const { role, profile } = useAuthStore();
  const { selectedStation, alsGroupFilter } = useStationStore();
  const { logConsumption, fetchInventoryItems } = useInventory(selectedStation?.id);

  const [items, setItems] = useState([]);
  const [currentStock, setCurrentStock] = useState([]);
  const [receivedLogs, setReceivedLogs] = useState([]);
  const [consumptionLogs, setConsumptionLogs] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  // Month Selection
  const today = new Date();
  const currentMonthStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const returnedTo = useLocation().state; // set when coming back from an item's details
  const [selectedMonth, setSelectedMonth] = useState(returnedTo?.month ?? currentMonthStr);

  // Modals
  const [showConsumptionForm, setShowConsumptionForm] = useState(false);
  const [selectedItemForAction, setSelectedItemForAction] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  
  const [activeTab, setActiveTab] = useState(returnedTo?.tab ?? 'aggregate'); // 'aggregate' or 'history'

  // Editing state for history logs
  const [editingLog, setEditingLog] = useState(null);
  const [editForm, setEditForm] = useState({ quantity_used: '', consumption_date: '', remarks: '' });
  
  // Filter for history logs
  const [historyItemFilter, setHistoryItemFilter] = useState('All');
  
  // Search filter for aggregate table
  const [searchTerm, setSearchTerm] = useState('');

  // Form States
  const [formQty, setFormQty] = useState('');
  const [formDate, setFormDate] = useState(localDate());
  const [formRemarks, setFormRemarks] = useState('');

  // Batch Consumption Modal
  const [showBatchConsumption, setShowBatchConsumption] = useState(false);
  const [batchConsDate, setBatchConsDate] = useState(localDate());
  const createBlankConsRow = () => ({ id: Date.now().toString() + Math.random().toString(36).slice(2, 7), item_id: '', quantity: '', remarks: '' });
  const [batchConsItems, setBatchConsItems] = useState([createBlankConsRow()]);
  const [batchConsError, setBatchConsError] = useState('');
  const [batchConsSubmitting, setBatchConsSubmitting] = useState(false);

  // Bill Generation
  const [showBillModal, setShowBillModal] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);

  useEffect(() => {
    loadData();
  }, [selectedStation?.id, selectedMonth, role, alsGroupFilter]); // eslint-disable-line

  const loadData = async () => {
    if (role !== ROLES.SC && role !== ROLES.ALS) return;
    setIsLoading(true);
    try {
      const itemsData = await fetchInventoryItems();
      setItems(itemsData);

      const [year, month] = selectedMonth.split('-');
      const startDate = `${year}-${month}-01`;
      const endDate = `${year}-${month}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

      if (role === ROLES.SC && selectedStation?.id) {
        // Fetch current stock
        const { data: stockData, error: stockErr } = await supabase
          .from('station_inventory')
          .select('*')
          .eq('station_id', selectedStation.id);
        if (stockErr) throw stockErr;
        setCurrentStock(stockData ?? []);

        // Fetch received logs strictly AFTER or DURING this month
        const { data: receivedData, error: receivedErr } = await fetchAll(supabase
          .from('stock_received')
          .select('*')
          .eq('station_id', selectedStation.id)
          .gte('received_date', startDate));
        if (receivedErr) throw receivedErr;
        setReceivedLogs(receivedData ?? []);

        // Fetch consumption logs strictly AFTER or DURING this month
        const { data: consumedData, error: consumedErr } = await fetchAll(supabase
          .from('consumption_logs')
          .select('*')
          .eq('station_id', selectedStation.id)
          .gte('consumption_date', startDate));
        if (consumedErr) throw consumedErr;
        setConsumptionLogs(consumedData ?? []);
      } else if (role === ROLES.ALS) {
        let stockQuery = supabase.from('station_inventory').select('*, stations!inner(code)');
        let receivedQuery = supabase.from('stock_received').select('*, stations!inner(code)').gte('received_date', startDate);
        let consumedQuery = supabase.from('consumption_logs').select('*, stations!inner(code)').gte('consumption_date', startDate);
        
        const allowedStations = ALS_GROUPS[alsGroupFilter];
        if (allowedStations) {
           stockQuery = stockQuery.in('stations.code', allowedStations);
           receivedQuery = receivedQuery.in('stations.code', allowedStations);
           consumedQuery = consumedQuery.in('stations.code', allowedStations);
        }

        const [sRes, rRes, cRes] = await Promise.all([
          fetchAll(stockQuery), 
          fetchAll(receivedQuery), 
          fetchAll(consumedQuery)
        ]);
        
        const failed = sRes.error || rRes.error || cRes.error;
        if (failed) throw failed;
        setCurrentStock(sRes.data ?? []);
        setReceivedLogs(rRes.data ?? []);
        setConsumptionLogs(cRes.data ?? []);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to load stock data');
    } finally {
      setIsLoading(false);
    }
  };

  // Calculate table rows
  const tableData = useMemo(() => {
    const [year, monthStr] = selectedMonth.split('-');
    const d = new Date(year, monthStr, 0); // Last day of month
    const endDateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const rawData = items.map((item, index) => {
      const currentQty = currentStock
        .filter(s => s.item_id === item.id)
        .reduce((sum, s) => sum + Number(s.current_stock || 0), 0);

      const itemReceipts = receivedLogs.filter(l => l.item_id === item.id);
      const itemConsumptions = consumptionLogs.filter(l => l.item_id === item.id);

      const receiptsAfterMonth = itemReceipts
        .filter(l => l.received_date > endDateStr)
        .reduce((sum, l) => sum + Number(l.quantity), 0);
        
      const consumptionsAfterMonth = itemConsumptions
        .filter(l => l.consumption_date > endDateStr)
        .reduce((sum, l) => sum + Number(l.quantity_used), 0);

      const closingStock = currentQty - receiptsAfterMonth + consumptionsAfterMonth;

      const receiptsDuringMonth = itemReceipts
        .filter(l => l.received_date <= endDateStr && l.supplier !== 'Opening Stock Initialization')
        .reduce((sum, l) => sum + Number(l.quantity), 0);

      const initDuringMonth = itemReceipts
        .filter(l => l.received_date <= endDateStr && l.supplier === 'Opening Stock Initialization')
        .reduce((sum, l) => sum + Number(l.quantity), 0);

      const consumptionsDuringMonth = itemConsumptions
        .filter(l => l.consumption_date <= endDateStr)
        .reduce((sum, l) => sum + Number(l.quantity_used), 0);

      // Split consumed into: actual consumption vs inter-station / depot transfer-out
      // Closing / opening stock calculations remain identical (both are in consumption_logs)
      const transferOutDuringMonth = itemConsumptions
        .filter(l => l.consumption_date <= endDateStr && 
          (l.remarks?.startsWith('Inter-Station Transfer Out') || l.remarks?.startsWith('Depot Transfer Out')))
        .reduce((sum, l) => sum + Number(l.quantity_used), 0);
      const realConsumedDuringMonth = consumptionsDuringMonth - transferOutDuringMonth;

      const trueOpeningStock = closingStock - (receiptsDuringMonth + initDuringMonth) + consumptionsDuringMonth;
      const visualOpeningStock = trueOpeningStock + initDuringMonth;

      const dbUnit  = item.unit || 'Nos';
      const unit     = getDisplayUnit(dbUnit);   // Ltr / Kg / Nos for display
      const toDisp = (v) => toDisplayValue(v, dbUnit);
      const fmtDisp = (v) => {
        const dv = toDisp(v);
        return unit === 'Nos' ? `${Math.round(dv)}` : `${dv.toFixed(2)}`;
      };

      return {
        id: item.id,
        item_name: item.name,
        brand: item.rate_master?.brand || 'ORDINARY',
        supplier: item.rate_master?.supplier || 'Tricuesta',
        tender_year: item.rate_master?.tender_year || '2024-25',
        unit,
        opening_stock: fmtDisp(visualOpeningStock > 0 ? visualOpeningStock : 0),
        received_transferred: fmtDisp(receiptsDuringMonth),
        transferred_out: fmtDisp(transferOutDuringMonth),
        transferred_out_raw: toDisp(transferOutDuringMonth),
        consumption: fmtDisp(realConsumedDuringMonth),
        closing_stock: fmtDisp(closingStock > 0 ? closingStock : 0),
        closing_stock_raw: toDisp(closingStock > 0 ? closingStock : 0),
        closing_stock_base: closingStock > 0 ? closingStock : 0,
        _zeroStock: closingStock <= 0,
        _visualOpeningStock: visualOpeningStock,
        _receiptsDuringMonth: receiptsDuringMonth,
        _consumptionsDuringMonth: consumptionsDuringMonth,
        _transferOutDuringMonth: transferOutDuringMonth,
      };
    });

    const activeData = rawData.filter(row => 
      row.closing_stock_raw > 0 || 
      row._consumptionsDuringMonth > 0 || 
      row._receiptsDuringMonth > 0 || 
      row._visualOpeningStock > 0 ||
      row._transferOutDuringMonth > 0
    );

    // Sort the data: stock > 0 first, then by consumption (descending), then by name
    activeData.sort((a, b) => {
      const aHasStock = a.closing_stock > 0;
      const bHasStock = b.closing_stock > 0;
      
      if (aHasStock && !bHasStock) return -1;
      if (!aHasStock && bHasStock) return 1;
      
      if (b.consumption !== a.consumption) {
        return b.consumption - a.consumption; // mostly used items first
      }
      
      return a.item_name.localeCompare(b.item_name);
    });
    
    // Add sl_no after sorting
    return activeData.map((item, index) => ({
      ...item,
      sl_no: index + 1
    }));
  }, [items, currentStock, receivedLogs, consumptionLogs, selectedMonth]);

  // Filter tableData by search term
  const filteredTableData = useMemo(() => {
    if (!searchTerm) return tableData;
    const lowerSearch = searchTerm.toLowerCase();
    return tableData.filter(item => 
      item.item_name.toLowerCase().includes(lowerSearch) || 
      item.brand.toLowerCase().includes(lowerSearch)
    );
  }, [tableData, searchTerm]);

  const handleConsumptionSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const finalQty = parseFloat(formQty);
    const problem = quantityProblem(finalQty, selectedItemForAction?.dbUnit || selectedItemForAction?.unit);
    if (problem) return setError(problem);
    
    // Add a small tolerance (0.01) for floating point imprecision when comparing
    if (finalQty > (selectedItemForAction?.closing_stock_raw ?? 0) + 0.01) return setError('Not enough stock available.');

    // formQty is entered in display units (Ltr/Kg/Nos); convert to base (ml/g/Nos) for DB storage
    const dbUnit = selectedItemForAction?.dbUnit || selectedItemForAction?.unit || 'Nos';
    let baseQty = (dbUnit === 'ml' || dbUnit === 'g' || dbUnit === 'Ltr' || dbUnit === 'Kg')
      ? finalQty * 1000
      : finalQty;

    // If consuming everything but there's a floating point mismatch (e.g. they enter 1, but db has 0.999),
    // cap it to exactly what is in the DB to avoid throwing the negative stock constraint.
    const exactDbStock = selectedItemForAction?.closing_stock_base ?? 0;
    if (baseQty > exactDbStock && baseQty <= exactDbStock + 10) {
      baseQty = exactDbStock;
    }

    setSubmitting(true);
    try {
      await logConsumption({
        station_id: selectedStation.id,
        item_id: selectedItemForAction.id,
        quantity_used: baseQty,
        consumption_date: formDate,
        remarks: formRemarks || null,
        logged_by: profile.id,
      });
      toast.success('Consumption logged successfully!');
      setShowConsumptionForm(false);
      loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const unitOf = (log) => items.find(i => i.id === log.item_id)?.unit || 'Nos';

  const handleEdit = (log) => {
    setEditingLog(log);
    setEditForm({
      quantity_used: toDisplayValue(log.quantity_used, unitOf(log)),
      consumption_date: log.consumption_date,
      remarks: log.remarks || ''
    });
    setError('');
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setError('');
    // Shown in Ltr / Kg / Nos, stored in ml / g / Nos
    const newQty = editedToBase(editForm.quantity_used, unitOf(editingLog));
    // An unchanged quantity is accepted, so the date of an old entry can still be corrected
    const problem = newQty !== Number(editingLog.quantity_used) && quantityProblem(editForm.quantity_used, unitOf(editingLog));
    if (problem) return setError(problem);
    setSubmitting(true);
    try {
      const { error: err } = await supabase.rpc('fn_edit_consumption', {
        p_log_id: editingLog.id,
        p_new_quantity: newQty,
        p_new_date: editForm.consumption_date,
        p_remarks: editForm.remarks || null
      });
      if (err) throw err;
      toast.success('Consumption log updated!');
      setEditingLog(null);
      loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (log) => {
    const isTransferOut = log.remarks?.startsWith('Inter-Station Transfer Out') || log.remarks?.startsWith('Depot Transfer Out');
    const confirmMessage = isTransferOut 
      ? 'Are you sure you want to delete this transfer? This will refund stock to this station, and automatically remove the received stock from the destination station (which might cause their stock to become negative if they already consumed it).'
      : 'Are you sure you want to delete this consumption log? Physical stock will be refunded.';

    if (!window.confirm(confirmMessage)) return;

    try {
      const { error: err } = await supabase.rpc('fn_delete_consumption', { p_log_id: log.id });
      if (err) throw err;
      toast.success('Log deleted successfully.');
      loadData();
    } catch (err) {
      if (err.message?.includes('chk_stock_non_negative')) {
        toast.error('Cannot delete this transfer because the destination station has already consumed this stock, and deleting it would cause their stock to become negative.');
      } else {
        toast.error('Failed to delete: ' + err.message);
      }
    }
  };

  const handleGenerateBill = async () => {
    setGeneratingPdf(true);
    try {
      const [year, month] = selectedMonth.split('-');
      const startDate = `${year}-${month}-01`;
      const endDate = `${year}-${month}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

      // Fresh fetch of ALL active items — explicit limit avoids Supabase row cap
      const { data: allItemsData, error: itemsErr } = await supabase
        .from('inventory_items')
        .select('*, rate_master ( unit_rate, tender_year, brand, supplier, nos_per_kg )')
        .eq('is_active', true)
        .limit(1000)
        .order('name');
      if (itemsErr) throw itemsErr;

      // Fetch all consumption logs for the selected month across all stations
      // Exclude inter-station transfer-out entries — those are stock movements, not actual consumption.
      // Billing should only reflect real usage at each station.
      const query = supabase
        .from('consumption_logs')
        .select('*, inventory_items(name, unit, rate_master(brand, unit_rate, nos_per_kg, tender_year)), stations(code)')
        .gte('consumption_date', startDate)
        .lte('consumption_date', endDate);

      const { data, error } = await fetchAll(query);
      if (error) throw error;

      // Filter in memory to avoid PostgreSQL NULL evaluation bug with `.not`
      const validLogs = (data || []).filter(log => {
        return !(log.remarks?.startsWith('Inter-Station Transfer Out') || log.remarks?.startsWith('Depot Transfer Out'));
      });

      await generateMonthlyBillPdf(month, year, validLogs, allItemsData || []);
      setShowBillModal(false);
      toast.success('Monthly Bill generated successfully!');
    } catch (err) {
      console.error(err);
      toast.error('Failed to generate bill: ' + (err.message || err.toString()));
    } finally {
      setGeneratingPdf(false);
    }
  };


  // ── Batch Consumption Submit ───────────────────────────────────────────────────────────────────
  const handleBatchConsumptionSubmit = async (e) => {
    e.preventDefault();
    setBatchConsError('');

    // Row-level validation: required item and positive quantity
    for (const row of batchConsItems) {
      if (!row.item_id) return setBatchConsError('Please select an item for every row.');
      const qty = parseFloat(row.quantity);
      const item = items.find(i => i.id === row.item_id);
      const problem = quantityProblem(qty, item?.unit);
      if (problem) return setBatchConsError(`${item?.name || 'Item'}: ${problem}`);
    }

    // Cumulative validation across repeated items in the same batch
    const itemPlannedTotals = {};
    for (const row of batchConsItems) {
      itemPlannedTotals[row.item_id] = (itemPlannedTotals[row.item_id] || 0) + parseFloat(row.quantity);
    }

    for (const [itemId, totalQty] of Object.entries(itemPlannedTotals)) {
      const tableRow = tableData.find(t => t.id === itemId);
      const availStock = Number(tableRow?.closing_stock_raw ?? 0);
      if (totalQty > availStock + 0.01) {
        const itemName = tableRow?.item_name || items.find(i => i.id === itemId)?.name || 'Selected item';
        const unit = tableRow?.unit || '';
        return setBatchConsError(`Total planned consumption for '${itemName}' (${totalQty} ${unit}) exceeds available stock (${tableRow?.closing_stock ?? 0} ${unit}).`);
      }
    }

    setBatchConsSubmitting(true);
    let savedCount = 0;
    let firstErr = null;
    for (const row of batchConsItems) {
      try {
        const itemMeta = items.find(i => i.id === row.item_id);
        const dbUnit = itemMeta?.unit || 'Nos';
        const qty = parseFloat(row.quantity);
        let baseQty = (dbUnit === 'ml' || dbUnit === 'g' || dbUnit === 'Ltr' || dbUnit === 'Kg') ? qty * 1000 : qty;
        const tableRow = tableData.find(t => t.id === row.item_id);
        const exactDbStock = tableRow?.closing_stock_base ?? 0;
        if (baseQty > exactDbStock && baseQty <= exactDbStock + 10) baseQty = exactDbStock;
        await logConsumption({
          station_id: selectedStation.id,
          item_id: row.item_id,
          quantity_used: baseQty,
          consumption_date: batchConsDate,
          remarks: row.remarks || null,
          logged_by: profile.id,
        });
        savedCount++;
      } catch (err) {
        if (!firstErr) firstErr = err.message;
      }
    }
    setBatchConsSubmitting(false);
    if (firstErr) {
      if (savedCount > 0) toast.success(`${savedCount} item(s) saved. Some failed.`);
      setBatchConsError(firstErr);
    } else {
      toast.success(`${savedCount} consumption entries logged!`);
      setShowBatchConsumption(false);
      setBatchConsItems([createBlankConsRow()]);
      setBatchConsDate(localDate());
      loadData();
    }
  };

  // A station opens the same item details here as from its Inventory page
  const itemName = (id, name) => (role === ROLES.SC && id
    ? <Link className="item-link" to={`/inventory/stock-history/${id}`} state={{ from: 'consumption', month: selectedMonth, tab: activeTab }} title="Open the item's stock and consumption details">{name}</Link>
    : <strong>{name}</strong>);

  const columns = [
    { key: 'sl_no', label: 'Sl.No', width: 60, render: (v) => <span style={{ color: 'var(--color-gray-500)' }}>{v}</span> },
    { key: 'item_name', label: 'Item Name', sortable: true, render: (v, row) => itemName(row.id, v) },
    { key: 'brand', label: 'Brand' },
    { key: 'supplier', label: 'Supplier' },
    { key: 'tender_year', label: 'Tender Year', width: 100, render: (v) => <span style={{ whiteSpace: 'nowrap' }}>{v}</span> },
    { key: 'opening_stock',        label: 'Opening',            render: (v, row) => `${v} ${row.unit}` },
    { key: 'received_transferred', label: 'Received',  width: 100, render: (v, row) => `${v} ${row.unit}` },
    { key: 'transferred_out',      label: 'Transferred Out', width: 120,
      render: (v, row) => {
        const isZero = Number(row.transferred_out_raw) === 0;
        return (
          <span style={{ color: isZero ? 'var(--color-gray-400)' : 'var(--color-warning-600)', fontWeight: isZero ? 400 : 600 }}>
            {v} {row.unit}
          </span>
        );
      }
    },
    { key: 'consumption',          label: 'Consumed',  render: (v, row) => `${v} ${row.unit}` },
    { key: 'closing_stock',        label: 'Closing',           render: (v, row) => <strong style={{ color: Number(row.closing_stock_raw) === 0 ? 'var(--color-danger-600)' : 'inherit' }}>{v} {row.unit}</strong> }
  ];

  // Entries after the selected month are loaded too, because closing stock needs them
  const historyLogs = consumptionLogs.filter(l => l.consumption_date.startsWith(selectedMonth)
    && (historyItemFilter === 'All' || l.item_id === historyItemFilter));

  const historyColumns = [
    { key: 'consumption_date', label: 'Date', sortable: true, render: (v) => formatDate(v) },
    { key: 'item', label: 'Item', render: (_, r) => {
      const item = items.find(i => i.id === r.item_id);
      return item
        ? <div className="cell-main" style={{ minWidth: 190 }}>{itemName(item.id, item.name)}<span>{brandAndTender(item.rate_master)}</span></div>
        : 'Unknown Item';
    } },
    { key: 'quantity', label: 'Qty', render: (_, r) => {
        const item = items.find(i => i.id === r.item_id);
        const dbUnit = item?.unit || 'Nos';
        const dispUnit = getDisplayUnit(dbUnit);
        const dispVal = toDisplayValue(r.quantity_used, dbUnit);
        const formatted = dispUnit === 'Nos' ? Math.round(dispVal) : dispVal.toFixed(2);
        return `${formatted} ${dispUnit}`;
      }
    },
    { key: 'type', label: 'Type', render: (_, r) => {
        const isInterTransfer = r.remarks?.startsWith('Inter-Station Transfer Out');
        const isDepotTransfer = r.remarks?.startsWith('Depot Transfer Out');
        if (isInterTransfer) return <span style={{ background: 'var(--color-warning-100)', color: 'var(--color-warning-700)', padding: '2px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600, whiteSpace: 'nowrap' }}>🔄 Transfer Out</span>;
        if (isDepotTransfer) return <span style={{ background: '#f3e8ff', color: '#7c3aed', padding: '2px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600, whiteSpace: 'nowrap' }}>🏭 Ext. Transfer</span>;
        return <span style={{ background: 'var(--color-primary-50)', color: 'var(--color-primary-700)', padding: '2px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600 }}>Consumed</span>;
      }
    },
    { key: 'remarks', label: 'Remarks', render: (v) => v || '—' },
    { 
      key: 'actions', 
      label: 'Actions', 
      render: (_, row) => {
        // Transfer-out logs are system-generated paired records - allow deleting, but not editing
        const isTransferOut = row.remarks?.startsWith('Inter-Station Transfer Out') || row.remarks?.startsWith('Depot Transfer Out');
        
        const canEdit = role === ROLES.ALS || (role === ROLES.SC && row.station_id === selectedStation?.id);
        if (!canEdit) return null;

        return (
          <div style={{ display: 'flex', gap: '8px' }}>
            {!isTransferOut && (
              <button className="btn btn-ghost" style={{ padding: '4px', color: 'var(--color-primary-600)' }} onClick={() => handleEdit(row)} title="Edit">
                <Pencil size={16} />
              </button>
            )}
            <button className="btn btn-ghost" style={{ padding: '4px', color: 'var(--color-danger-600)' }} onClick={() => handleDelete(row)} title="Delete">
              <Trash2 size={16} />
            </button>
          </div>
        );
      }
    }
  ];

  return (
    <Layout
      title="Consumption Log"
      subtitle={role === ROLES.ALS ? 'All stations (Aggregated)' : selectedStation?.name}
      actions={
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <label style={{ fontSize: '13px', fontWeight: 600 }}>Select Month:</label>
          <MonthPicker value={selectedMonth} onChange={setSelectedMonth} />
          {/* Batch consumption: SC only */}
          {role === ROLES.SC && (
            <Button
              variant="primary"
              leftIcon={<Plus size={16} />}
              onClick={() => {
                setBatchConsItems([createBlankConsRow()]);
                setBatchConsDate(localDate());
                setBatchConsError('');
                setShowBatchConsumption(true);
              }}
            >
              Log Consumption
            </Button>
          )}
        </div>
      }
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', marginBottom: 'var(--space-4)', borderBottom: '1px solid var(--color-border)' }}>
        <button 
          className={`btn ${activeTab === 'aggregate' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setActiveTab('aggregate')}
          style={{ borderRadius: 'var(--radius-md) var(--radius-md) 0 0', borderBottom: activeTab === 'aggregate' ? 'none' : '' }}
        >
          <Calculator size={16} /> Monthly Aggregated View
        </button>
        <button 
          className={`btn ${activeTab === 'history' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setActiveTab('history')}
          style={{ borderRadius: 'var(--radius-md) var(--radius-md) 0 0', borderBottom: activeTab === 'history' ? 'none' : '' }}
        >
          <History size={16} /> Consumption log history
        </button>
      </div>

      {activeTab === 'aggregate' && (
        <Card>
          <div className="filter-bar" style={{ padding: 'var(--space-4) var(--space-4) 0', marginBottom: 0, display: 'flex', gap: 'var(--space-2)' }}>
            <div style={{ position: 'relative', flex: 1, maxWidth: '400px' }}>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Search materials by name or brand..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ paddingLeft: '32px' }}
              />
              <svg 
                style={{ position: 'absolute', left: '10px', top: '10px', color: 'var(--color-gray-400)' }} 
                width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </div>
          </div>
          <CardHeader title="Comprehensive Stock Movement" icon={<FileText size={16} />} subtitle={`${filteredTableData.length} materials tracked`} />
          <div style={{ overflowX: 'auto' }}>
            <DataTable
              columns={columns}
              data={filteredTableData}
              isLoading={isLoading}
              emptyTitle="No stock records found"
            />
          </div>
        </Card>
      )}

      {activeTab === 'history' && (
        <Card>
          <div className="filter-bar" style={{ padding: 'var(--space-4) var(--space-4) 0', marginBottom: 0 }}>
            <select className="form-control" style={{ width: 'auto', minWidth: '200px' }} value={historyItemFilter} onChange={(e) => setHistoryItemFilter(e.target.value)}>
              <option value="All">All Materials</option>
              {items.map(i => <option key={i.id} value={i.id}>{i.name} ({brandAndTender(i.rate_master)})</option>)}
            </select>
          </div>
          <CardHeader 
            title="Consumption Logs" 
            icon={<History size={16} />} 
            subtitle={`${historyLogs.length} records`}
          />
          <DataTable
            columns={historyColumns}
            data={[...historyLogs].sort((a, b) => new Date(b.consumption_date) - new Date(a.consumption_date) || new Date(b.created_at) - new Date(a.created_at)).map(l => ({ ...l, id: l.id }))}
            isLoading={isLoading}
            emptyTitle="No consumption in this month"
            emptyDesc="Choose another month, or log consumption to see it here."
          />
        </Card>
      )}

      {/* Consumption Modal */}
      <Modal
        isOpen={showConsumptionForm}
        onClose={() => setShowConsumptionForm(false)}
        title={`Log Consumption for ${selectedItemForAction?.item_name}`}
        subtitle={brandAndTender(selectedItemForAction)}
        footer={
          <>
            <Button variant="outline" onClick={() => setShowConsumptionForm(false)}>Cancel</Button>
            <Button variant="warning" form="consumption-form" type="submit" isLoading={submitting}>Log Consumption</Button>
          </>
        }
      >
        {error && <Alert variant="danger" style={{ marginBottom: '16px' }}>{error}</Alert>}
        <form id="consumption-form" onSubmit={handleConsumptionSubmit}>
          <Alert variant="info" style={{ marginBottom: '16px' }}>
            Current Balance: <strong>{selectedItemForAction?.closing_stock} {selectedItemForAction?.unit}</strong>
          </Alert>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label form-label-required">Quantity Used {selectedItemForAction?.unit ? `(${selectedItemForAction.unit})` : ''}</label>
              <input type="number" step="any" min="0.001" className="form-control" value={formQty} onChange={e => setFormQty(e.target.value)} required />
            </div>
            <div className="form-group">
              <label className="form-label form-label-required">Date</label>
              <input type="date" className="form-control" value={formDate} onChange={e => setFormDate(e.target.value)} required />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Remarks (Optional)</label>
            <textarea className="form-control" rows={2} value={formRemarks} onChange={e => setFormRemarks(e.target.value)} />
          </div>
        </form>
      </Modal>

      {/* Edit Log Modal */}
      <Modal
        isOpen={!!editingLog}
        onClose={() => setEditingLog(null)}
        title="Edit Consumption Log"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditingLog(null)}>Cancel</Button>
            <Button variant="accent" form="edit-log-form" type="submit" isLoading={submitting}>
              Save Changes
            </Button>
          </>
        }
      >
        {editingLog && (
          <form id="edit-log-form" onSubmit={handleSaveEdit}>
            {error && <Alert variant="danger" style={{ marginBottom: 'var(--space-4)' }}>{error}</Alert>}
            <div style={{ marginBottom: 'var(--space-4)', fontSize: 'var(--font-size-sm)', color: 'var(--color-gray-600)' }}>
              <p><strong>Item:</strong> {items.find(i => i.id === editingLog.item_id)?.name}</p>
              <p>{brandAndTender(items.find(i => i.id === editingLog.item_id)?.rate_master)}</p>
              <p><strong>Original Quantity:</strong> {toDisplayValue(editingLog.quantity_used, unitOf(editingLog))} {getDisplayUnit(unitOf(editingLog))}</p>
            </div>
            <div className="form-group">
              <label className="form-label form-label-required" htmlFor="el-qty">New Quantity ({getDisplayUnit(unitOf(editingLog))})</label>
              <input id="el-qty" type="number" min="0.001" step="any" className="form-control"
                value={editForm.quantity_used} onChange={(e) => setEditForm(f => ({ ...f, quantity_used: e.target.value }))} required />
              <small style={{ color: 'var(--color-text-muted)' }}>Inventory stock will be updated to reflect this new value.</small>
            </div>
            <div className="form-group">
              <label className="form-label form-label-required" htmlFor="el-date">Consumption Date</label>
              <input id="el-date" type="date" className="form-control"
                value={editForm.consumption_date} onChange={(e) => setEditForm(f => ({ ...f, consumption_date: e.target.value }))} required />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="el-remarks">Remarks</label>
              <textarea id="el-remarks" className="form-control" rows={2}
                value={editForm.remarks} onChange={(e) => setEditForm(f => ({ ...f, remarks: e.target.value }))} />
            </div>
          </form>
        )}
      </Modal>

      {/* Batch Consumption Modal */}
      <Modal
        isOpen={showBatchConsumption}
        onClose={() => setShowBatchConsumption(false)}
        title="Log Consumption (Batch Entry)"
        subtitle="Record daily material consumption in a single entry"
        icon={TrendingDown}
        size="xl"
        footer={
          <>
            <Button variant="outline" onClick={() => setShowBatchConsumption(false)}>Cancel</Button>
            <Button variant="warning" form="batch-cons-form" type="submit" isLoading={batchConsSubmitting}
              leftIcon={<Package size={16} />}>
              Confirm &amp; Save All
            </Button>
          </>
        }
      >
        <form id="batch-cons-form" onSubmit={handleBatchConsumptionSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%' }}>
          {batchConsError && <Alert variant="danger" style={{ marginBottom: 'var(--space-3)', flexShrink: 0 }}>{batchConsError}</Alert>}

          {/* Date Header - compact */}
          <div style={{ 
            background: 'var(--color-gray-50)', 
            border: '1px solid var(--color-gray-200)', 
            borderRadius: 'var(--radius-md)', 
            padding: '8px 14px', 
            marginBottom: 'var(--space-3)', 
            display: 'flex', 
            alignItems: 'center', 
            gap: 'var(--space-6)',
            flexShrink: 0
          }}>
            <div className="form-group" style={{ margin: 0, minWidth: '190px' }}>
              <label className="form-label form-label-required" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600, color: 'var(--color-gray-700)', marginBottom: '3px' }}>
                <Calendar size={13} style={{ color: 'var(--color-primary-600)' }} /> Consumption Date
              </label>
              <input 
                type="date" 
                className="form-control" 
                style={{ height: '34px', fontSize: '13px' }}
                value={batchConsDate}
                max={localDate()}
                onChange={e => setBatchConsDate(e.target.value)} 
                required 
              />
            </div>
            <div style={{ fontSize: '12px', color: 'var(--color-gray-500)', paddingTop: '14px' }}>
              • Select the date when materials were physically consumed at the station.
            </div>
          </div>

          {/* Item rows table with independent vertical scrollbar */}
          <div style={{ 
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            border: '1px solid var(--color-border)', 
            borderRadius: 'var(--radius-md)', 
            marginBottom: 'var(--space-3)',
            background: 'var(--color-white)',
            overflow: 'hidden'
          }}>
            {/* Table header row - pinned at top of list */}
            <div style={{ 
              display: 'grid', 
              gridTemplateColumns: '36px minmax(260px, 1.4fr) minmax(320px, 1.8fr) minmax(180px, 1.1fr) 36px', 
              gap: 'var(--space-2)', 
              padding: '8px 12px', 
              background: 'var(--color-primary-800)', 
              color: '#fff', 
              fontSize: '11px', 
              fontWeight: 700, 
              letterSpacing: '0.05em', 
              textTransform: 'uppercase',
              flexShrink: 0,
              zIndex: 2
            }}>
              <div style={{ textAlign: 'center' }}>#</div>
              <div>Item <span style={{ color: 'var(--color-danger-300)' }}>*</span></div>
              <div>Quantity &amp; Live Balance <span style={{ color: 'var(--color-danger-300)' }}>*</span></div>
              <div>Remarks</div>
              <div></div>
            </div>

            {/* Scrollable rows container */}
            <div style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden'
            }}>
              {batchConsItems.map((row, idx) => {
                const itemMeta = items.find(i => i.id === row.item_id);
                const dbUnit = itemMeta?.unit || 'Nos';
                const dispUnit = getDisplayUnit(dbUnit);
                const unitLabel = dispUnit ? ` ${dispUnit}` : '';
                const tableRow = tableData.find(t => t.id === row.item_id);
                const availStock = Number(tableRow?.closing_stock_raw || 0);

                const formatVal = (val) => {
                  if (dispUnit === 'Nos') return `${Math.round(val)}`;
                  return Number(val).toFixed(2);
                };
                const availFmt = tableRow ? `${tableRow.closing_stock}${unitLabel}` : `0.00${unitLabel}`;

                return (
                  <div 
                    key={row.id} 
                    style={{ 
                      display: 'grid', 
                      gridTemplateColumns: '36px minmax(260px, 1.4fr) minmax(320px, 1.8fr) minmax(180px, 1.1fr) 36px', 
                      gap: 'var(--space-2)', 
                      padding: '8px 12px', 
                      borderTop: idx > 0 ? '1px solid var(--color-border)' : 'none', 
                      alignItems: 'start', 
                      background: idx % 2 === 0 ? '#fff' : 'var(--color-gray-50)' 
                    }}
                  >
                    {/* Row Number */}
                    <div style={{ textAlign: 'center', fontSize: '11px', fontWeight: 700, color: 'var(--color-gray-500)', paddingTop: '8px' }}>
                      {String(idx + 1).padStart(2, '0')}
                    </div>

                    {/* Searchable Select (Col 2) */}
                    <div>
                      <SearchableSelect
                        options={items.map(i => ({ 
                          value: i.id, 
                          label: i.name, 
                          sublabel: brandAndTender(i.rate_master)
                        }))}
                        value={row.item_id}
                        onChange={val => setBatchConsItems(prev => prev.map(r => r.id === row.id ? { ...r, item_id: val, quantity: '' } : r))}
                        placeholder="Search & select material..."
                        required
                      />
                    </div>

                    {/* Quantity input + Live Balance Preview (Col 3) */}
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <input 
                          type="number" 
                          step="any" 
                          min="0.001" 
                          className="form-control" 
                          value={row.quantity}
                          placeholder="0.00" 
                          style={{ paddingRight: dispUnit ? '52px' : '10px', height: '34px' }}
                          required
                          onChange={e => setBatchConsItems(prev => prev.map(r => r.id === row.id ? { ...r, quantity: e.target.value } : r))} 
                        />
                        {dispUnit && (
                          <span style={{ 
                            position: 'absolute', 
                            right: '6px', 
                            fontSize: '11px', 
                            fontWeight: 700, 
                            color: 'var(--color-primary-700)', 
                            background: 'var(--color-primary-50)', 
                            border: '1px solid var(--color-primary-100)', 
                            padding: '2px 5px', 
                            borderRadius: 'var(--radius-sm)',
                            pointerEvents: 'none'
                          }}>
                            {dispUnit}
                          </span>
                        )}
                      </div>

                      {/* Live Balance / Available Stock Preview */}
                      <div style={{ 
                        minHeight: '20px', 
                        marginTop: '4px', 
                        fontSize: '11px', 
                        lineHeight: '16px',
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap'
                      }}>
                        {(() => {
                          if (!row.item_id) return null;

                          const matchingRows = batchConsItems.filter(r => r.item_id === row.item_id);
                          const isRepeated = matchingRows.length > 1;

                          if (isRepeated) {
                            const totalPlanned = matchingRows.reduce((sum, r) => {
                              const q = parseFloat(r.quantity);
                              return sum + (!isNaN(q) && q > 0 ? q : 0);
                            }, 0);
                            const hasAnyQty = matchingRows.some(r => {
                              const q = parseFloat(r.quantity);
                              return !isNaN(q) && q > 0;
                            });

                            if (!hasAnyQty) {
                              return (
                                <span style={{ color: 'var(--color-primary-700)', fontWeight: 600 }}>
                                  Available: {availFmt}
                                </span>
                              );
                            }

                            const combinedBalance = availStock - totalPlanned;
                            const isExceeded = totalPlanned > availStock + 0.0001;

                            return (
                              <span style={{ color: isExceeded ? 'var(--color-danger-600)' : 'var(--color-primary-700)', fontWeight: 600 }}>
                                Available: {availFmt} · Combined Balance: {formatVal(combinedBalance)}{unitLabel} ({matchingRows.length} rows total: {formatVal(totalPlanned)}{unitLabel}) {isExceeded && '⚠️ (Exceeds stock!)'}
                              </span>
                            );
                          }

                          // Single row
                          const enteredQty = parseFloat(row.quantity);
                          const hasQty = !isNaN(enteredQty) && row.quantity !== '';

                          if (!hasQty) {
                            return (
                              <span style={{ color: 'var(--color-primary-700)', fontWeight: 600 }}>
                                Available: {availFmt}
                              </span>
                            );
                          }

                          const balance = availStock - enteredQty;
                          const isInsufficient = enteredQty > availStock + 0.0001;

                          return (
                            <span style={{ color: isInsufficient ? 'var(--color-danger-600)' : 'var(--color-primary-700)', fontWeight: 600 }}>
                              Available: {availFmt} · Balance after consumption: {formatVal(balance)}{unitLabel} {isInsufficient && '⚠️ (Insufficient stock)'}
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Remarks (Col 4) */}
                    <div>
                      <input 
                        type="text" 
                        className="form-control" 
                        placeholder="Remarks (optional)" 
                        style={{ height: '34px' }}
                        value={row.remarks}
                        onChange={e => setBatchConsItems(prev => prev.map(r => r.id === row.id ? { ...r, remarks: e.target.value } : r))} 
                      />
                    </div>

                    {/* Delete row (Col 5) */}
                    <div style={{ display: 'flex', justifyContent: 'center', paddingTop: '4px' }}>
                      <button 
                        type="button" 
                        title="Remove row"
                        style={{ 
                          padding: '6px', 
                          background: 'none', 
                          border: 'none', 
                          cursor: batchConsItems.length === 1 ? 'not-allowed' : 'pointer', 
                          color: batchConsItems.length === 1 ? 'var(--color-gray-300)' : 'var(--color-danger-500)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                        disabled={batchConsItems.length === 1}
                        onClick={() => setBatchConsItems(prev => prev.filter(r => r.id !== row.id))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Action Bar - fixed below items table */}
          <div style={{ flexShrink: 0, paddingBottom: '4px' }}>
            <Button 
              type="button" 
              variant="outline" 
              size="sm" 
              leftIcon={<Plus size={14} />}
              onClick={() => setBatchConsItems(prev => [...prev, createBlankConsRow()])}
              style={{ fontWeight: 600 }}
            >
              + Add Another Item
            </Button>
          </div>
        </form>
      </Modal>

    </Layout>
  );
}
