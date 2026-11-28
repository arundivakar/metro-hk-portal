import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  History,
  Layers,
  MapPin,
  Package,
  ShieldAlert,
} from 'lucide-react';
import Layout from '../components/layout/Layout';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import Alert from '../components/ui/Alert';
import Spinner from '../components/ui/Spinner';
import { ROLES } from '../lib/constants';
import { fetchAll, supabase } from '../lib/supabase';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { formatDate } from '../utils/dateHelpers';
import { getDisplayUnit, toDisplayValue } from '../utils/units';
import {
  buildFYOptions,
  buildItemStockHistory,
  formatHistoryQuantity,
  getCurrentISTFinancialYear,
  round3,
} from '../utils/stockHistory';
import './ItemStockHistory.css';

function renderNumCell(value, unit, { kind = 'neutral', negativeClass = 'stock-history-num-negative' } = {}) {
  if (value === null || value === undefined) {
    return <span className="stock-history-num-zero">—</span>;
  }
  const formatted = formatHistoryQuantity(value, unit);
  const displayVal = round3(toDisplayValue(round3(value), unit));
  if (displayVal < -0.0005) {
    return <span className={negativeClass}>{formatted}</span>;
  }
  if (Math.abs(displayVal) < 0.0005) {
    return <span className="stock-history-num-zero">{formatted}</span>;
  }
  if (kind === 'inflow') {
    return <span className="stock-history-num-inflow">{formatted}</span>;
  }
  if (kind === 'outflow') {
    return <span className="stock-history-num-outflow">{formatted}</span>;
  }
  if (kind === 'closing') {
    return <span className="stock-history-num-closing">{formatted}</span>;
  }
  return formatted;
}

export default function ItemStockHistory() {
  const { itemId } = useParams();
  const { role } = useAuthStore();
  const { selectedStation } = useStationStore();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [item, setItem] = useState(null);
  const [inventoryRow, setInventoryRow] = useState(null);
  const [receipts, setReceipts] = useState([]);
  const [consumptions, setConsumptions] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [stationsById, setStationsById] = useState({});
  const [selectedFY, setSelectedFY] = useState(() => getCurrentISTFinancialYear());
  const [expandedMonths, setExpandedMonths] = useState(() => new Set());

  const stationId = selectedStation?.id || null;

  useEffect(() => {
    let cancelled = false;

    async function loadStockHistoryData() {
      if (!itemId || !stationId || role !== ROLES.SC) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError('');

      try {
        const [
          itemRes,
          invRes,
          recRes,
          consRes,
          corrRes,
          stationsRes,
        ] = await Promise.all([
          supabase
            .from('inventory_items')
            .select(
              'id, name, category, unit, min_stock_level, is_active, rate_master_id, rate_master (brand, supplier, tender_year, unit_rate, nos_per_kg)'
            )
            .eq('id', itemId)
            .maybeSingle(),
          supabase
            .from('station_inventory')
            .select(
              'id, station_id, item_id, current_stock, last_updated, quantity_damaged, quantity_disposed, quantity_in_use, quantity_scrapped'
            )
            .eq('station_id', stationId)
            .eq('item_id', itemId)
            .maybeSingle(),
          fetchAll(
            supabase
              .from('stock_received')
              .select(
                'id, station_id, item_id, quantity, received_date, invoice_number, supplier, unit_rate, total_value, remarks, created_at, source_station_id'
              )
              .eq('station_id', stationId)
              .eq('item_id', itemId)
              .order('received_date', { ascending: true })
              .order('created_at', { ascending: true })
          ),
          fetchAll(
            supabase
              .from('consumption_logs')
              .select(
                'id, station_id, item_id, quantity_used, consumption_date, shift, remarks, created_at'
              )
              .eq('station_id', stationId)
              .eq('item_id', itemId)
              .order('consumption_date', { ascending: true })
              .order('created_at', { ascending: true })
          ),
          supabase
            .from('opening_stock_corrections')
            .select(
              'id, station_id, item_id, old_opening_stock, new_opening_stock, delta, reason, applied_at'
            )
            .eq('station_id', stationId)
            .eq('item_id', itemId)
            .order('applied_at', { ascending: true }),
          supabase.from('stations').select('id, code, name'),
        ]);

        if (cancelled) return;

        if (itemRes.error) throw itemRes.error;
        if (invRes.error) throw invRes.error;
        if (recRes.error) throw recRes.error;
        if (consRes.error) throw consRes.error;
        if (corrRes.error) throw corrRes.error;

        const stationLookup = {};
        if (!stationsRes.error && Array.isArray(stationsRes.data)) {
          for (const st of stationsRes.data) {
            stationLookup[st.id] = st;
          }
        }

        const loadedReceipts = recRes.data || [];
        const loadedConsumptions = consRes.data || [];
        const loadedCorrections = corrRes.data || [];

        setItem(itemRes.data || null);
        setInventoryRow(invRes.data || null);
        setReceipts(loadedReceipts);
        setConsumptions(loadedConsumptions);
        setCorrections(loadedCorrections);
        setStationsById(stationLookup);

        const defaultFY = getCurrentISTFinancialYear();
        const availableFYs = buildFYOptions({
          receipts: loadedReceipts,
          consumptions: loadedConsumptions,
          corrections: loadedCorrections,
        });
        setSelectedFY((prev) => (availableFYs.includes(prev) ? prev : defaultFY));
        setExpandedMonths(new Set());
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Failed to load item stock movement history.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadStockHistoryData();

    return () => {
      cancelled = true;
    };
  }, [itemId, stationId, role]);

  const fyOptions = useMemo(
    () => buildFYOptions({ receipts, consumptions, corrections }),
    [receipts, consumptions, corrections]
  );

  const history = useMemo(
    () =>
      buildItemStockHistory({
        item,
        inventoryRow,
        receipts,
        consumptions,
        corrections,
        fy: selectedFY,
        stationsById,
      }),
    [item, inventoryRow, receipts, consumptions, corrections, selectedFY, stationsById]
  );

  // Defense-in-depth role guard
  if (role && role !== ROLES.SC) {
    return <Navigate to="/dashboard" replace />;
  }

  const expandableMonthKeys = history.months
    .filter((m) => m.transactionCount > 0 || m.corrections.length > 0)
    .map((m) => m.monthKey);

  const toggleMonthExpanded = (monthKey) => {
    setExpandedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(monthKey)) next.delete(monthKey);
      else next.add(monthKey);
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedMonths(new Set(expandableMonthKeys));
  };

  const handleCollapseAll = () => {
    setExpandedMonths(new Set());
  };

  const handleFYChange = (e) => {
    setSelectedFY(e.target.value);
    setExpandedMonths(new Set());
  };

  const unit = item?.unit || 'Nos';
  const displayUnit = getDisplayUnit(unit);
  const rateInfo = item?.rate_master || null;
  const stationLabel = selectedStation
    ? `${selectedStation.code} — ${selectedStation.name}`
    : 'Station';

  const errorIssues = history.reconciliationIssues.filter((i) => i.severity === 'error');
  const advisoryIssues = history.reconciliationIssues.filter((i) => i.severity === 'warning');

  return (
    <Layout
      title="Item Stock Movement History"
      subtitle={`${stationLabel} • Station Inventory Audit (Read-Only)`}
    >
      <div className="stock-history-page">
        <div className="stock-history-topbar">
          <Link to="/inventory" className="stock-history-back-link">
            <ArrowLeft size={16} />
            Back to Inventory
          </Link>

          <div className="stock-history-controls">
            <label className="stock-history-fy-label" htmlFor="stock-history-fy-select">
              <Calendar size={16} />
              Financial Year:
            </label>
            <select
              id="stock-history-fy-select"
              className="stock-history-fy-select"
              value={selectedFY}
              onChange={handleFYChange}
              disabled={loading}
            >
              {fyOptions.map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy} (Apr–Mar)
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && (
          <Card>
            <CardBody style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', padding: '3rem' }}>
              <Spinner size="md" variant="primary" />
              <span>Loading complete station stock history…</span>
            </CardBody>
          </Card>
        )}

        {!loading && error && (
          <Alert variant="danger">
            <strong>Unable to load stock movement history:</strong> {error}
          </Alert>
        )}

        {!loading && !error && !item && (
          <Alert variant="warning">
            <strong>Item not found:</strong> The requested inventory item could not be found in the master catalogue.
          </Alert>
        )}

        {!loading && !error && item && (
          <>
            {/* Item & Station Metadata Banner */}
            <div className="stock-history-banner">
              <div>
                <div className="stock-history-item-title-row">
                  <Package size={20} style={{ color: 'var(--color-primary-700, #0f766e)' }} />
                  <h2 className="stock-history-item-name">{item.name}</h2>
                  <Badge variant="primary">{item.category || 'Item'}</Badge>
                  <Badge variant="neutral">Unit: {displayUnit}</Badge>
                  {item.is_active === false && (
                    <Badge variant="warning">Inactive Master Item</Badge>
                  )}
                </div>

                <div className="stock-history-meta-list">
                  <span className="stock-history-meta-item">
                    Brand: <strong>{rateInfo?.brand || '—'}</strong>
                  </span>
                  <span className="stock-history-meta-item">
                    Default Supplier: <strong>{rateInfo?.supplier || '—'}</strong>
                  </span>
                  <span className="stock-history-meta-item">
                    Tender Year: <strong>{rateInfo?.tender_year || '—'}</strong>
                  </span>
                  <span className="stock-history-meta-item">
                    Unit Rate:{' '}
                    <strong>
                      {rateInfo?.unit_rate != null ? `₹${Number(rateInfo.unit_rate).toFixed(2)}` : '—'}
                    </strong>
                  </span>
                  {item.min_stock_level != null && (
                    <span className="stock-history-meta-item">
                      Min Level: <strong>{formatHistoryQuantity(item.min_stock_level, unit)}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="stock-history-station-chip" title="Strictly filtered to your active station">
                <MapPin size={15} />
                {stationLabel}
              </div>
            </div>

            {/* KPI Summary Cards */}
            <div className="stock-history-kpi-grid">
              <div className="stock-history-kpi-card stock-history-kpi-card--live">
                <div className="stock-history-kpi-label">
                  <span>Live Current Stock</span>
                  <Badge variant="primary">DB Live</Badge>
                </div>
                <div
                  className={`stock-history-kpi-value ${
                    history.liveCurrentStock !== null && history.liveCurrentStock < -0.001
                      ? 'stock-history-kpi-value--negative'
                      : ''
                  }`}
                >
                  {history.hasInventoryRow
                    ? formatHistoryQuantity(history.liveCurrentStock, unit)
                    : 'Not Stocked'}
                </div>
                <div className="stock-history-kpi-sub">
                  {history.hasInventoryRow
                    ? `Last updated: ${history.lastUpdatedIST}`
                    : 'No station_inventory record for this item at this station.'}
                </div>
              </div>

              <div className="stock-history-kpi-card">
                <div className="stock-history-kpi-label">
                  <span>Jul 2026 Initial Baseline</span>
                  <Badge variant="info">01-07-2026</Badge>
                </div>
                <div
                  className={`stock-history-kpi-value ${
                    history.julyBaseline < -0.001 ? 'stock-history-kpi-value--negative' : ''
                  }`}
                >
                  {history.hasInventoryRow
                    ? formatHistoryQuantity(history.julyBaseline, unit)
                    : '—'}
                </div>
                <div className="stock-history-kpi-sub">
                  Implied starting stock on 01-07-2026 (initial CSV setup + any opening corrections).
                </div>
              </div>

              <div className="stock-history-kpi-card">
                <div className="stock-history-kpi-label">
                  <span>FY {selectedFY} Activity</span>
                  <Badge variant="neutral">{history.fySummary.transactionCount} tx</Badge>
                </div>
                <div className="stock-history-kpi-value" style={{ fontSize: '1.05rem', lineHeight: 1.35 }}>
                  <div>
                    In:{' '}
                    {formatHistoryQuantity(
                      history.fySummary.totalReceived + history.fySummary.totalTransferIn,
                      unit
                    )}
                  </div>
                  <div>
                    Out:{' '}
                    {formatHistoryQuantity(
                      history.fySummary.totalConsumed + history.fySummary.totalTransferOut,
                      unit
                    )}
                  </div>
                </div>
                <div className="stock-history-kpi-sub">
                  All-time logged records at station: {history.totalRecordsAllTime}
                </div>
              </div>

              <div
                className={`stock-history-kpi-card ${
                  history.hasReconciliationRequired
                    ? 'stock-history-kpi-card--danger'
                    : history.hasAdvisories
                    ? 'stock-history-kpi-card--warning'
                    : ''
                }`}
              >
                <div className="stock-history-kpi-label">
                  <span>Audit Status</span>
                  {history.hasReconciliationRequired ? (
                    <Badge variant="danger">Action Needed</Badge>
                  ) : history.hasAdvisories ? (
                    <Badge variant="warning">Review</Badge>
                  ) : (
                    <Badge variant="success">Consistent</Badge>
                  )}
                </div>
                <div className="stock-history-kpi-value" style={{ fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  {history.hasReconciliationRequired ? (
                    <>
                      <ShieldAlert size={19} style={{ color: 'var(--color-danger-700, #b91c1c)' }} />
                      <span>Requires Reconciliation</span>
                    </>
                  ) : history.hasAdvisories ? (
                    <>
                      <AlertTriangle size={19} style={{ color: 'var(--color-warning-700, #b45309)' }} />
                      <span>{advisoryIssues.length} Audit Note(s)</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={19} style={{ color: 'var(--color-success-700, #15803d)' }} />
                      <span>No Anomalies</span>
                    </>
                  )}
                </div>
                <div className="stock-history-kpi-sub">
                  {history.hasReconciliationRequired
                    ? `${errorIssues.length} critical balance or date mismatch(es) flagged.`
                    : history.hasAdvisories
                    ? 'No balance math errors; timing or metadata notes exist.'
                    : 'Reconstructed monthly balances align cleanly with live stock.'}
                </div>
              </div>
            </div>

            {/* Contextual Alerts */}
            {(errorIssues.length > 0 ||
              advisoryIssues.length > 0 ||
              history.zeroMovementInitialOrigin ||
              selectedFY < '2026-27' ||
              history.hasCurrentMonthMismatch) && (
              <div className="stock-history-alerts">
                {errorIssues.length > 0 && (
                  <Alert variant="danger">
                    <strong>Requires Reconciliation:</strong> Unexplained balance or transaction date anomalies were detected for this item at {selectedStation?.code}. Historical values are preserved without clamping.
                    <ul className="stock-history-alert-list">
                      {errorIssues.map((issue) => (
                        <li key={issue.code}>
                          <strong>{issue.title}:</strong> {issue.detail}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                )}

                {history.hasCurrentMonthMismatch && (
                  <Alert variant="warning">
                    <strong>Live Stock vs Calculated Today Notice:</strong> Live <code>current_stock</code> ({formatHistoryQuantity(history.liveCurrentStock, unit)}) differs from stock calculated up to today ({formatHistoryQuantity(history.calculatedAsOfToday, unit)}) because future-dated record(s) exist after {formatDate(history.todayIST)}.
                  </Alert>
                )}

                {advisoryIssues.length > 0 && (
                  <Alert variant="warning">
                    <strong>Audit Notes:</strong>
                    <ul className="stock-history-alert-list">
                      {advisoryIssues.map((issue) => (
                        <li key={issue.code}>
                          <strong>{issue.title}:</strong> {issue.detail}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                )}

                {history.zeroMovementInitialOrigin && (
                  <Alert variant="info">
                    <strong>Initial Stock Setup Origin:</strong> Current live stock is{' '}
                    <strong>{formatHistoryQuantity(history.liveCurrentStock, unit)}</strong> with{' '}
                    <strong>0 receipt, transfer, or consumption logs</strong> recorded since portal launch (01-07-2026). Last inventory timestamp: <strong>{history.lastUpdatedIST}</strong>. This indicates the balance came directly from initial station stock onboarding rather than a logged receipt entry.
                  </Alert>
                )}

                {selectedFY < '2026-27' && history.fySummary.transactionCount === 0 && (
                  <Alert variant="info">
                    <strong>Pre-Portal Financial Year (FY {selectedFY}):</strong> Portal inventory tracking started on <strong>01-07-2026</strong>. Pre-portal months with no records are shown as <em>Pre-Portal</em> rather than inventing historical balances.
                  </Alert>
                )}
              </div>
            )}

            {/* 12-Month Stock Movement Ledger Table */}
            <Card>
              <CardHeader
                icon={<History size={18} />}
                title={
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span>Monthly Stock Movement Ledger — FY {selectedFY}</span>
                    <Badge variant="neutral">{history.fySummary.transactionCount} record(s)</Badge>
                  </span>
                }
                actions={
                  <div className="stock-history-table-actions">
                    <button
                      type="button"
                      className="stock-history-btn-subtle"
                      onClick={handleExpandAll}
                      disabled={expandableMonthKeys.length === 0}
                    >
                      <ChevronsUpDown size={14} />
                      Expand All ({expandableMonthKeys.length})
                    </button>
                    <button
                      type="button"
                      className="stock-history-btn-subtle"
                      onClick={handleCollapseAll}
                      disabled={expandedMonths.size === 0}
                    >
                      <ChevronsDownUp size={14} />
                      Collapse All
                    </button>
                  </div>
                }
              />
              <CardBody>
                <div className="stock-history-table-wrap">
                  <table className="stock-history-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th className="is-num">Opening Stock</th>
                        <th className="is-num">Received</th>
                        <th className="is-num">Transfer In</th>
                        <th className="is-num">Transfer Out</th>
                        <th className="is-num">Consumed</th>
                        <th className="is-num">Closing Stock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.months.map((m) => {
                        const isExpandable = m.transactionCount > 0 || m.corrections.length > 0;
                        const isExpanded = expandedMonths.has(m.monthKey);
                        const rowClasses = [
                          'stock-history-month-row',
                          isExpandable ? 'is-expandable' : '',
                          m.isCurrentMonth ? 'is-current' : '',
                          m.requiresReconciliation ? 'is-reconciliation' : '',
                          m.hideBalances ? 'is-unstarted' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return (
                          <React.Fragment key={m.monthKey}>
                            <tr
                              className={rowClasses}
                              onClick={isExpandable ? () => toggleMonthExpanded(m.monthKey) : undefined}
                              aria-expanded={isExpandable ? isExpanded : undefined}
                            >
                              <td>
                                <div className="stock-history-month-cell">
                                  {isExpandable ? (
                                    <span className="stock-history-expand-icon" aria-hidden="true">
                                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                                    </span>
                                  ) : (
                                    <span className="stock-history-expand-spacer" aria-hidden="true" />
                                  )}

                                  <span className="stock-history-month-name">{m.label}</span>

                                  {m.isCurrentMonth && <Badge variant="primary">Current MTD</Badge>}
                                  {m.isPrePortal && <Badge variant="neutral">Pre-Portal</Badge>}
                                  {m.isFuture && <Badge variant="neutral">Future</Badge>}
                                  {m.isJulyBaselineMonth && (
                                    <Badge variant="info">Initial Baseline</Badge>
                                  )}
                                  {m.requiresReconciliation && (
                                    <Badge variant="danger">Requires Reconciliation</Badge>
                                  )}
                                  {m.backdatedCount > 0 && (
                                    <Badge variant="warning">{m.backdatedCount} Backdated</Badge>
                                  )}
                                  {m.corrections.length > 0 && (
                                    <Badge variant="info">{m.corrections.length} OSC</Badge>
                                  )}
                                  {m.transactionCount > 0 && (
                                    <span className="stock-history-tx-count">
                                      {m.transactionCount} {m.transactionCount === 1 ? 'entry' : 'entries'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="is-num">
                                {renderNumCell(m.openingStock, unit)}
                              </td>
                              <td className="is-num">
                                {m.hideBalances ? (
                                  <span className="stock-history-num-zero">—</span>
                                ) : (
                                  renderNumCell(m.received, unit, { kind: 'inflow' })
                                )}
                              </td>
                              <td className="is-num">
                                {m.hideBalances ? (
                                  <span className="stock-history-num-zero">—</span>
                                ) : (
                                  renderNumCell(m.transferIn, unit, { kind: 'inflow' })
                                )}
                              </td>
                              <td className="is-num">
                                {m.hideBalances ? (
                                  <span className="stock-history-num-zero">—</span>
                                ) : (
                                  renderNumCell(m.transferOut, unit, { kind: 'outflow' })
                                )}
                              </td>
                              <td className="is-num">
                                {m.hideBalances ? (
                                  <span className="stock-history-num-zero">—</span>
                                ) : (
                                  renderNumCell(m.consumed, unit, { kind: 'outflow' })
                                )}
                              </td>
                              <td className="is-num">
                                {renderNumCell(m.closingStock, unit, { kind: 'closing' })}
                              </td>
                            </tr>

                            {isExpandable && isExpanded && (
                              <tr className="stock-history-detail-row">
                                <td colSpan={7}>
                                  <div className="stock-history-detail-panel">
                                    <div className="stock-history-detail-header">
                                      <span>
                                        <strong>{m.label}</strong> transaction ledger ({m.transactionCount}{' '}
                                        {m.transactionCount === 1 ? 'record' : 'records'})
                                        {m.openingInit > 0.0001 && (
                                          <> • Includes Opening Init row: {formatHistoryQuantity(m.openingInit, unit)}</>
                                        )}
                                      </span>
                                      <span>
                                        Opening {formatHistoryQuantity(m.openingStock, unit)} + In{' '}
                                        {formatHistoryQuantity(m.openingInit + m.received + m.transferIn, unit)} − Out{' '}
                                        {formatHistoryQuantity(m.transferOut + m.consumed, unit)} ={' '}
                                        <strong>{formatHistoryQuantity(m.closingStock, unit)}</strong>
                                      </span>
                                    </div>

                                    {m.corrections.length > 0 && (
                                      <div className="stock-history-corrections-list" style={{ marginBottom: '0.65rem' }}>
                                        {m.corrections.map((corr) => (
                                          <div key={corr.id} className="stock-history-correction-item">
                                            <div className="stock-history-correction-head">
                                              <span>
                                                Opening Stock Correction: {formatHistoryQuantity(corr.oldOpeningStock, unit)} →{' '}
                                                {formatHistoryQuantity(corr.newOpeningStock, unit)} (Delta:{' '}
                                                {formatHistoryQuantity(corr.delta, unit, { signed: true })})
                                              </span>
                                              <span className="stock-history-correction-meta">
                                                Applied {corr.appliedAtFormatted} (IST)
                                              </span>
                                            </div>
                                            <div className="stock-history-correction-meta">
                                              Reason: {corr.reason}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    {m.transactions.length > 0 && (
                                      <table className="stock-history-subtable">
                                        <thead>
                                          <tr>
                                            <th>Tx Date</th>
                                            <th>Created Date (IST)</th>
                                            <th>Type</th>
                                            <th className="is-num">Quantity</th>
                                            <th>Source / Destination / Shift / Invoice</th>
                                            <th>Remarks &amp; Flags</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {m.transactions.map((tx) => {
                                            const rowWarn =
                                              tx.isBackdated ||
                                              tx.isForwardCreated ||
                                              tx.isPre037DepotOut ||
                                              tx.isManualTransferRemark ||
                                              tx.isUnlinkedReceipt;
                                            const rowClass = tx.hasReconciliationFlag
                                              ? 'is-error-flagged'
                                              : rowWarn
                                              ? 'is-flagged'
                                              : '';

                                            return (
                                              <tr key={tx.id} className={rowClass}>
                                                <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                                                  {formatDate(tx.txDate)}
                                                </td>
                                                <td style={{ whiteSpace: 'nowrap', color: 'var(--color-gray-600, #475569)' }}>
                                                  {tx.createdISTFormatted}
                                                </td>
                                                <td style={{ whiteSpace: 'nowrap' }}>
                                                  <Badge variant={tx.badgeVariant}>{tx.typeLabel}</Badge>
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 700 }}>
                                                  <span
                                                    className={
                                                      tx.direction === 'in'
                                                        ? 'stock-history-num-inflow'
                                                        : 'stock-history-num-outflow'
                                                    }
                                                  >
                                                    {formatHistoryQuantity(tx.signedQuantity, unit, {
                                                      signed: true,
                                                    })}
                                                  </span>
                                                </td>
                                                <td>
                                                  <div>{tx.partyLabel}</div>
                                                  {tx.reference && tx.reference !== tx.partyLabel && (
                                                    <div style={{ fontSize: '0.73rem', color: 'var(--color-gray-500, #64748b)' }}>
                                                      {tx.reference}
                                                    </div>
                                                  )}
                                                </td>
                                                <td className="stock-history-remarks">
                                                  <div>{tx.remarks || '—'}</div>
                                                  {(tx.hasReconciliationFlag || rowWarn) && (
                                                    <div className="stock-history-flags-wrap">
                                                      {tx.isPrePortalDate && (
                                                        <Badge variant="danger">Pre-Portal Date (&lt; 01-07-2026)</Badge>
                                                      )}
                                                      {tx.isFutureDate && (
                                                        <Badge variant="danger">Future Date</Badge>
                                                      )}
                                                      {tx.isBackdated && (
                                                        <Badge variant="warning">Backdated Entry</Badge>
                                                      )}
                                                      {tx.isForwardCreated && (
                                                        <Badge variant="warning">Forward-Dated Entry</Badge>
                                                      )}
                                                      {tx.isPre037DepotOut && (
                                                        <Badge variant="warning">Pre-06-09 Depot Transfer</Badge>
                                                      )}
                                                      {tx.isManualTransferRemark && (
                                                        <Badge variant="warning">Remark Mentions Transfer</Badge>
                                                      )}
                                                      {tx.isUnlinkedReceipt && (
                                                        <Badge variant="neutral">No Supplier / Invoice</Badge>
                                                      )}
                                                    </div>
                                                  )}
                                                </td>
                                              </tr>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>FY {selectedFY} Totals ({history.fySummary.activeMonthCount} active month(s))</td>
                        <td className="is-num">
                          {history.fySummary.openingStock !== null
                            ? formatHistoryQuantity(history.fySummary.openingStock, unit)
                            : '—'}
                        </td>
                        <td className="is-num">
                          {formatHistoryQuantity(history.fySummary.totalReceived, unit)}
                        </td>
                        <td className="is-num">
                          {formatHistoryQuantity(history.fySummary.totalTransferIn, unit)}
                        </td>
                        <td className="is-num">
                          {formatHistoryQuantity(history.fySummary.totalTransferOut, unit)}
                        </td>
                        <td className="is-num">
                          {formatHistoryQuantity(history.fySummary.totalConsumed, unit)}
                        </td>
                        <td className="is-num">
                          {history.fySummary.closingStock !== null
                            ? formatHistoryQuantity(history.fySummary.closingStock, unit)
                            : '—'}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="stock-history-formula-note">
                  <strong>Methodology &amp; Audit Note:</strong> Monthly balances are reconstructed backwards from live{' '}
                  <code>station_inventory.current_stock</code> using:{' '}
                  <code>Closing(month) = Current Stock − Subsequent Inflows + Subsequent Outflows</code> and{' '}
                  <code>Opening(month) = Closing(month) − Monthly Inflows + Monthly Outflows</code>. Opening stock corrections stored in{' '}
                  <code>opening_stock_corrections</code> are already embedded in live <code>current_stock</code> and are never double-counted. Click any month with entries to inspect individual transaction records.
                </div>
              </CardBody>
            </Card>

            {/* Auxiliary Context: Asset Lifecycle & Opening Stock Corrections */}
            <div className="stock-history-aux-grid">
              {history.assetLifecycle.hasActivity && (
                <Card>
                  <CardHeader
                    icon={<Layers size={18} />}
                    title="Asset Lifecycle Snapshot (Read-Only)"
                  />
                  <CardBody>
                    <div className="stock-history-lifecycle-row">
                      <div className="stock-history-lifecycle-cell">
                        <div className="stock-history-lifecycle-cell-label">In Use</div>
                        <div className="stock-history-lifecycle-cell-val">
                          {formatHistoryQuantity(history.assetLifecycle.quantityInUse, unit, { showUnit: false })}
                        </div>
                      </div>
                      <div className="stock-history-lifecycle-cell">
                        <div className="stock-history-lifecycle-cell-label">Damaged</div>
                        <div className="stock-history-lifecycle-cell-val">
                          {formatHistoryQuantity(history.assetLifecycle.quantityDamaged, unit, { showUnit: false })}
                        </div>
                      </div>
                      <div className="stock-history-lifecycle-cell">
                        <div className="stock-history-lifecycle-cell-label">Disposed</div>
                        <div className="stock-history-lifecycle-cell-val">
                          {formatHistoryQuantity(history.assetLifecycle.quantityDisposed, unit, { showUnit: false })}
                        </div>
                      </div>
                      <div className="stock-history-lifecycle-cell">
                        <div className="stock-history-lifecycle-cell-label">Scrapped</div>
                        <div className="stock-history-lifecycle-cell-val">
                          {formatHistoryQuantity(history.assetLifecycle.quantityScrapped, unit, { showUnit: false })}
                        </div>
                      </div>
                    </div>
                    <p style={{ margin: '0.65rem 0 0', fontSize: '0.78rem', color: 'var(--color-gray-500, #64748b)' }}>
                      Unit: {displayUnit}. Tracks station-level deployed/damaged/disposed consumable states alongside Store Stock ({formatHistoryQuantity(history.liveCurrentStock, unit)}).
                    </p>
                  </CardBody>
                </Card>
              )}

              <Card>
                <CardHeader
                  icon={<History size={18} />}
                  title={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span>Opening Stock Corrections Audit</span>
                      <Badge variant={history.corrections.length > 0 ? 'info' : 'neutral'}>
                        {history.corrections.length}
                      </Badge>
                    </span>
                  }
                />
                <CardBody>
                  {history.corrections.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--color-gray-600, #475569)' }}>
                      No direct corrections in <code>opening_stock_corrections</code> were recorded for this item at {selectedStation?.code}.
                    </p>
                  ) : (
                    <div className="stock-history-corrections-list">
                      {history.corrections.map((corr) => (
                        <div key={corr.id} className="stock-history-correction-item">
                          <div className="stock-history-correction-head">
                            <span>
                              {formatHistoryQuantity(corr.oldOpeningStock, unit)} →{' '}
                              {formatHistoryQuantity(corr.newOpeningStock, unit)} (
                              {formatHistoryQuantity(corr.delta, unit, { signed: true })})
                            </span>
                            {corr.isPostJuly && (
                              <Badge variant="warning">Post-July Adjustment</Badge>
                            )}
                          </div>
                          <div className="stock-history-correction-meta">
                            Applied: <strong>{corr.appliedAtFormatted} (IST)</strong>
                          </div>
                          <div className="stock-history-correction-meta">
                            Reason: {corr.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
