import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toDisplayValue, getDisplayUnit } from '../utils/units';
import { Package, Search, AlertTriangle, ClipboardList, RotateCcw } from 'lucide-react';
import Layout from '../components/layout/Layout';
import { Card, CardHeader } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { Badge } from '../components/ui/Badge';
import Alert from '../components/ui/Alert';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { useInventory, fetchUnusedItemIds } from '../hooks/useInventory';
import { showLoadError } from '../lib/loadError';
import { ROLES, ALS_GROUPS } from '../lib/constants';
import { supabase } from '../lib/supabase';
import Button from '../components/ui/Button';
import { formatDate } from '../utils/dateHelpers';

const NO_FILTERS = { category: 'All', tenderYear: 'All', brand: 'All', stock: 'All' };
const brandOf = (row) => row.brand_name?.trim() || 'Not specified';
const tenderOf = (row) => row.tender_year?.trim() || 'Not specified';

// Distinct values for a filter list; "DIVERSY" and "Diversy" count as one
const distinct = (values) => [...new Map(values.map((v) => [v.toLowerCase(), v])).values()];

export default function Inventory() {
  const { role } = useAuthStore();
  const { selectedStation, alsGroupFilter } = useStationStore();

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [unusedIds, setUnusedIds] = useState(new Set());
  const [allStationsInventory, setAllStationsInventory] = useState([]);
  const [alsLoading, setAlsLoading] = useState(false);

  const { inventory, isLoading, fetchInventory, getLowStockItems } = useInventory(
    (role !== ROLES.ALS && role !== ROLES.HKTL) ? selectedStation?.id : null
  );

  useEffect(() => { fetchUnusedItemIds().then(setUnusedIds); }, []);

  useEffect(() => {
    if ((role !== ROLES.ALS && role !== ROLES.HKTL) && selectedStation?.id) {
      fetchInventory(selectedStation.id);
    } else if ((role === ROLES.ALS || role === ROLES.HKTL)) {
      loadAllInventory();
    }
  }, [selectedStation?.id, role]); // eslint-disable-line

  const loadAllInventory = async () => {
    setAlsLoading(true);
    try {
      const { data, error } = await supabase
        .from('v_all_inventory_summary')
        .select('*')
        .order('item_name', { ascending: true });
        
      if (error) throw error;
      setAllStationsInventory(data ?? []);
    } catch (err) {
      console.error('ALS inventory error:', err);
      showLoadError();
    } finally {
      setAlsLoading(false);
    }
  };

  // --- Edit master item ---
  // Build display data
  const rawData = (role === ROLES.ALS || role === ROLES.HKTL) ? allStationsInventory : inventory;
  const isLoadingData = (role === ROLES.ALS || role === ROLES.HKTL) ? alsLoading : isLoading;

  const listedData = rawData.filter((row) => {
    // Completely hide items before 2024-25 from the Inventory tab
    const tYearStr = row.tender_year || '';
    if (tYearStr.toLowerCase().includes('before 2024')) {
      return false;
    }
    const match = tYearStr.match(/^(\d{4})/);
    if (match && parseInt(match[1], 10) < 2024) {
      return false;
    }
    return true;
  });

  const brandOptions = distinct(listedData.map(brandOf)).sort((a, b) => a.localeCompare(b));
  const tenderOptions = distinct(listedData.map(tenderOf)).sort((a, b) => b.localeCompare(a));

  const isOverview = role === ROLES.ALS || role === ROLES.HKTL;
  const filteredData = listedData.filter((row) => {
    // Items no station has ever had are listed only when asked for
    if (unusedIds.has(row.item_id) !== (filters.stock === 'unused')) return false;
    const name = (row.item_name ?? '').toLowerCase();
    const matchSearch = !search || name.includes(search.toLowerCase());
    const matchCategory = filters.category === 'All' || row.category === filters.category;
    const matchTender = filters.tenderYear === 'All' || tenderOf(row).toLowerCase() === filters.tenderYear.toLowerCase();
    const matchBrand = filters.brand === 'All' || brandOf(row).toLowerCase() === filters.brand.toLowerCase();
    const inStock = Number(row.current_stock) > 0;
    const matchStock = filters.stock === 'All' || filters.stock === 'unused'
      || (filters.stock === 'in' && inStock)
      || (filters.stock === 'low' && inStock && row.is_low_stock)
      || (filters.stock === 'out' && !inStock);
    return matchSearch && matchCategory && matchTender && matchBrand && matchStock;
  });

  const displayData = filteredData.map((row) => {
    const dbUnit   = row.unit ?? 'Nos';
    const dispUnit = getDisplayUnit(dbUnit);
    const rawStock = Number(row.current_stock) || 0;
    const displayVal = toDisplayValue(rawStock, dbUnit);
    const minBase    = Number(row.min_stock_level) || 0;
    const minDisplay = toDisplayValue(minBase, dbUnit);
    return {
      id: (role === ROLES.ALS || role === ROLES.HKTL) ? row.item_id : (row.item_id + '-' + row.station_id),
      item_id: row.item_id,
      item_name: row.item_name ?? '—',
      category: row.category ?? '—',
      unit: dispUnit,
      dbUnit,
      tender_year: row.tender_year ?? '—',
      brand: brandOf(row),
      tender: tenderOf(row),
      unit_rate: row.unit_rate ? `₹${row.unit_rate}` : '—',
      current_stock: displayVal,
      current_stock_display: dispUnit === 'Nos'
        ? `${Math.round(displayVal)} Nos`
        : `${displayVal.toFixed(2)} ${dispUnit}`,
      min_stock_level: minDisplay,
      min_stock_display: dispUnit === 'Nos'
        ? `${Math.round(minDisplay)} Nos`
        : `${minDisplay.toFixed(2)} ${dispUnit}`,
      last_updated: row.last_updated ? formatDate(row.last_updated) : '—',
      is_low: (role === ROLES.ALS || role === ROLES.HKTL) ? false : row.is_low_stock,
      _rowClass: ((role !== ROLES.ALS && role !== ROLES.HKTL) && row.is_low_stock) ? 'low-stock-row' : '',
      _zeroStock: rawStock === 0,
    };
  });

  // Sort display data: Tender Year (Desc) > Normal Stock > Low Stock > Zero Stock > Alphabetical
  displayData.sort((a, b) => {
    // 1. Sort by Tender Year descending
    const yearA = a.tender_year === '—' ? '' : (a.tender_year || '');
    const yearB = b.tender_year === '—' ? '' : (b.tender_year || '');
    if (yearA !== yearB) {
      return yearB.localeCompare(yearA); // e.g. "2025-26" comes before "2024-25"
    }

    // 2. Sort by Stock Level
    const getStockLevel = (item) => {
      if (item.current_stock <= 0) return 0; // Zero stock
      if (item.is_low) return 1;             // Low stock
      return 2;                              // Normal stock
    };
    
    const levelA = getStockLevel(a);
    const levelB = getStockLevel(b);
    
    if (levelA !== levelB) {
      return levelB - levelA; // 2 -> 1 -> 0
    }
    
    // 3. Alphabetical
    return (a.item_name || '').localeCompare(b.item_name || '');
  });

  const lowStockCount = (role === ROLES.ALS || role === ROLES.HKTL) ? 0 : displayData.filter((r) => r.is_low).length;

  const columns = [
    {
      key: 'item_name',
      label: 'Item Name',
      sortable: true,
      render: (v, row) => {
        const isSC = role === ROLES.SC;
        return (
          <div className="cell-main" style={{ minWidth: 190 }}>
          <Link
            to={
              isSC
                ? `/inventory/stock-history/${row.item_id}`
                : `/inventory/analysis/${row.item_id}`
            }
            style={{
              color: 'var(--color-primary-700, #0f766e)',
              fontWeight: 600,
              textDecoration: 'none',
              display: 'inline-block',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.textDecoration = 'underline'; }}
            onMouseLeave={(e) => { e.currentTarget.style.textDecoration = 'none'; }}
            title={
              isSC
                ? 'Click to view monthly Stock Movement History for your station'
                : 'Click to view Item Consumption Analysis across all 25 stations'
            }
          >
            {v}
          </Link>
          <span>Brand: {row.brand} | Tender: {row.tender}</span>
          </div>
        );
      },
    },
    { key: 'unit_rate', label: 'Rate (incl. GST)' },
    {
      key: 'category', label: 'Category',
      render: (v) => <Badge variant={v === 'Chemical' ? 'info' : 'accent'}>{v}</Badge>,
    },
    {
      key: 'current_stock', label: 'Current Stock', sortable: true,
      render: (v, row) => (
        <span style={{ fontWeight: 600, color: row.is_low ? 'var(--color-warning-600)' : 'var(--color-success-600)' }}>
          {row.current_stock_display}
          {row.is_low && <AlertTriangle size={12} style={{ marginLeft: 6, display: 'inline' }} />}
        </span>
      ),
    },
    {
      key: 'min_stock_level', label: 'Min Level',
      render: (v, row) => v > 0 ? row.min_stock_display : '—',
    },
  ];

  const isFiltered = search !== '' || Object.keys(NO_FILTERS).some((key) => filters[key] !== 'All');
  const filterFields = [
    { key: 'tenderYear', label: 'Tender year', all: 'All years', options: tenderOptions.map((v) => [v, v]) },
    { key: 'brand', label: 'Brand', all: 'All brands', options: brandOptions.map((v) => [v, v]) },
    { key: 'category', label: 'Category', all: 'All categories', options: ['Chemical', 'Consumable', 'Disposable'].map((v) => [v, v]) },
    {
      key: 'stock', label: 'Stock', all: 'All stock levels',
      // Minimum levels are per station, so the all-station list has no "running low"
      options: [['in', 'In stock'], ...(isOverview ? [] : [['low', 'Running low']]), ['out', 'Out of stock'], ...(unusedIds.size ? [['unused', 'Never used']] : [])],
    },
  ];

  return (
    <Layout
      title={(role === ROLES.ALS || role === ROLES.HKTL) ? 'All Station Inventory' : 'Inventory'}
      subtitle={(role === ROLES.ALS || role === ROLES.HKTL) ? 'Stock levels across all 25 stations' : selectedStation?.name}
    >
      {lowStockCount > 0 && (
        <Alert variant="warning" className="animate-fade-in">
          <strong>{lowStockCount} item{lowStockCount > 1 ? 's' : ''}</strong> below minimum stock level.
          Highlighted in yellow below.
        </Alert>
      )}

      <div className="filter-panel">
        <div className="filter-field filter-field-wide">
          <label htmlFor="inventory-search">Search</label>
          <div className="search-input-wrapper">
            <Search size={15} className="search-input-icon" />
            <input
              id="inventory-search"
              type="search"
              className="search-input"
              placeholder="Search items…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {filterFields.map(({ key, label, all, options }) => (
          <div key={key} className="filter-field">
            <label htmlFor={`filter-${key}`}>{label}</label>
            <select
              id={`filter-${key}`}
              className="form-control"
              value={filters[key]}
              onChange={(e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }))}
            >
              <option value="All">{all}</option>
              {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </div>
        ))}
        <Button
          variant="outline"
          leftIcon={<RotateCcw size={15} />}
          disabled={!isFiltered}
          onClick={() => { setSearch(''); setFilters(NO_FILTERS); }}
        >
          Reset
        </Button>
      </div>

      <Card>
        <CardHeader
          title={<>Inventory Stock Levels <Badge variant="accent">{displayData.length} items</Badge></>}
          icon={<Package size={16} />}
          action={
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="outline" onClick={() => window.open('/stock-verification', '_blank')}>
                <ClipboardList size={14} /> Digital Stock Verification
              </Button>
            </div>
          }
        />
        <DataTable
          columns={columns}
          data={displayData}
          isLoading={isLoadingData}
          emptyTitle={isFiltered ? 'No matching items' : 'No inventory items'}
          emptyDesc={isFiltered
            ? 'No items match these filters. Change or reset them to see more.'
            : 'No inventory data found. Add items to rate master and assign to stations.'}
          emptyIcon={<Package size={28} />}
        />
      </Card>
    </Layout>
  );
}
