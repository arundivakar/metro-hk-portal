import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  History,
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
import { toDisplayValue } from '../utils/units';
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
  const origin = useLocation().state; // the Consumption Log month and tab it was opened from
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
  const rateInfo = item?.rate_master || null;
  const assets = history.assetLifecycle;
  const errorIssues = history.reconciliationIssues.filter((i) => i.severity === 'error');
  const advisoryIssues = history.reconciliationIssues.filter((i) => i.severity === 'warning');

  // Months before the portal and months to come are listed only when they have entries
  const visibleMonths = history.months.filter((m) => m.transactionCount > 0 || m.corrections.length > 0 || (!m.isPrePortal && !m.isFuture));

  const fy = history.fySummary;
  const qty = (value) => formatHistoryQuantity(value, unit);
  const figures = [
    { label: 'Stock now', value: history.hasInventoryRow ? qty(history.liveCurrentStock) : 'Not stocked', main: true, isNegative: history.liveCurrentStock < -0.001 },
    { label: 'Stock on 01-07-2026', value: history.hasInventoryRow ? qty(history.julyBaseline) : '—', isNegative: history.julyBaseline < -0.001 },
    { label: 'Received', value: qty(fy.totalReceived) },
    { label: 'Transfer in', value: qty(fy.totalTransferIn) },
    { label: 'Transfer out', value: qty(fy.totalTransferOut) },
    { label: 'Consumed', value: qty(fy.totalConsumed) },
  ];
  const assetFigures = assets.hasActivity ? [
    { label: 'In use', value: qty(assets.quantityInUse) },
    { label: 'Damaged', value: qty(assets.quantityDamaged) },
    { label: 'Disposed', value: qty(assets.quantityDisposed) },
    { label: 'Scrapped', value: qty(assets.quantityScrapped) },
  ] : [];
  const renderFigure = ({ label, value, main, isNegative }) => (
    <div key={label} className={`item-figure ${main ? 'is-main' : ''} ${isNegative ? 'is-negative' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );

  const notes = [
    ...errorIssues,
    ...(history.hasCurrentMonthMismatch ? [{ code: 'live', title: 'Stock now and entries up to today differ', detail: `Stock now is ${qty(history.liveCurrentStock)}, but entries up to today give ${qty(history.calculatedAsOfToday)}. Entries dated after today can cause this.` }] : []),
    ...advisoryIssues,
    ...(history.zeroMovementInitialOrigin ? [{ code: 'origin', title: 'Opening stock only', detail: `The stock of ${qty(history.liveCurrentStock)} was set when the portal started. No receipt, transfer or consumption has been entered since 01-07-2026.` }] : []),
    ...history.corrections.map((corr) => ({
      code: corr.id, title: `Opening stock corrected from ${qty(corr.oldOpeningStock)} to ${qty(corr.newOpeningStock)}`,
      detail: `${corr.appliedAtFormatted}${corr.isPostJuly ? ' (after July)' : ''}. Reason: ${corr.reason}`,
    })),
  ];

  const details = item && [
    `Brand: ${rateInfo?.brand || 'Not specified'}`,
    `Tender: ${rateInfo?.tender_year || 'Not specified'}`,
    rateInfo?.supplier && `Supplier: ${rateInfo.supplier}`,
    rateInfo?.unit_rate != null && `Rate: ₹${Number(rateInfo.unit_rate).toFixed(2)}`,
    item.min_stock_level != null && `Min level: ${qty(item.min_stock_level)}`,
    item.is_active === false && 'Inactive item',
  ].filter(Boolean).join(' | ');

  return (
    <Layout
      title={item && !loading ? item.name : 'Item Details'}
      subtitle={item && !loading ? details : selectedStation?.name}
      actions={(
        <div>
          <select
            id="stock-history-fy-select"
            className="stock-history-fy-select"
            aria-label="Financial year"
            value={selectedFY}
            onChange={handleFYChange}
            disabled={loading}
          >
            {fyOptions.map((year) => (
              <option key={year} value={year}>FY {year}</option>
            ))}
          </select>
          {origin?.from === 'consumption' ? (
            <Link to="/stock-movement" state={{ month: origin.month, tab: origin.tab }} className="stock-history-back-link">
              <ArrowLeft size={16} /> Consumption Log
            </Link>
          ) : (
            <Link to="/inventory" className="stock-history-back-link">
              <ArrowLeft size={16} /> Inventory
            </Link>
          )}
        </div>
      )}
    >
      <div className="stock-history-page">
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
            <div className="item-figures">
              {figures.map(renderFigure)}
              {assetFigures.length > 0 && <div className="item-figures-assets">{assetFigures.map(renderFigure)}</div>}
            </div>

            {/* One line; opens to the full text */}
            <details className={`item-notes ${errorIssues.length ? 'is-error' : notes.length ? 'is-note' : ''}`}>
              <summary>
                {errorIssues.length ? <ShieldAlert size={16} /> : notes.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                <span>
                  {errorIssues.length
                    ? `Needs checking: ${errorIssues.map((issue) => issue.title).join(', ')}`
                    : notes.length ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} about these entries` : 'No problems found in these entries'}
                </span>
                <ChevronDown size={15} className="item-notes-arrow" />
              </summary>
              <ul>
                {notes.map((note) => <li key={note.code}><strong>{note.title}:</strong> {note.detail}</li>)}
                <li>Monthly balances are worked out backwards from the stock now: closing = opening + received + transfer in − transfer out − consumed.</li>
              </ul>
            </details>

            {/* 12-Month Stock Movement Ledger Table */}
            <Card>
              <CardHeader
                icon={<History size={18} />}
                title={
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span>Month by month, FY {selectedFY}</span>
                    <Badge variant="neutral">{fy.transactionCount} {fy.transactionCount === 1 ? 'entry' : 'entries'}</Badge>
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
                      Open all
                    </button>
                    <button
                      type="button"
                      className="stock-history-btn-subtle"
                      onClick={handleCollapseAll}
                      disabled={expandedMonths.size === 0}
                    >
                      <ChevronsDownUp size={14} />
                      Close all
                    </button>
                  </div>
                }
              />
              <div>
                <div className="stock-history-table-wrap">
                  <table className="stock-history-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th className="is-num">Opening</th>
                        <th className="is-num">Received</th>
                        <th className="is-num">Transfer In</th>
                        <th className="is-num">Transfer Out</th>
                        <th className="is-num">Consumed</th>
                        <th className="is-num">Closing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleMonths.length === 0 && (
                        <tr><td colSpan={7} style={{ textAlign: 'center' }}>No entries in this financial year. The portal started on 01-07-2026.</td></tr>
                      )}
                      {visibleMonths.map((m) => {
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

                                  {m.isCurrentMonth && <Badge variant="primary">This month</Badge>}
                                  {m.isPrePortal && <Badge variant="neutral">Pre-Portal</Badge>}
                                  {m.isFuture && <Badge variant="neutral">Future</Badge>}
                                  {m.isJulyBaselineMonth && (
                                    <Badge variant="info">Portal started</Badge>
                                  )}
                                  {m.requiresReconciliation && (
                                    <Badge variant="danger">Needs checking</Badge>
                                  )}
                                  {m.backdatedCount > 0 && (
                                    <Badge variant="warning">{m.backdatedCount} entered later</Badge>
                                  )}
                                  {m.corrections.length > 0 && (
                                    <Badge variant="info">Opening corrected</Badge>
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
                                            <th>Date</th>
                                            <th>Type</th>
                                            <th className="is-num">Quantity</th>
                                            <th>From / To / Shift / Invoice</th>
                                            <th>Remarks</th>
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
                                                <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }} title={`Entered on ${tx.createdISTFormatted}`}>
                                                  {formatDate(tx.txDate)}
                                                  {/* Shown only when it was entered on another day */}
                                                  {tx.createdISTDate && tx.createdISTDate !== tx.txDate && (
                                                    <div className="stock-history-entered">Entered {tx.createdISTFormatted}</div>
                                                  )}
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
                        <td>Total</td>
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
              </div>
            </Card>
          </>
        )}
      </div>
    </Layout>
  );
}
