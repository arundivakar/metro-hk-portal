import { STATION_ORDER } from '../lib/constants.js';
import { formatDate } from './dateHelpers.js';
import { getDisplayUnit, toDisplayValue } from './units.js';

export const PORTAL_START_MONTH = '2026-07';
export const PORTAL_START_DATE = '2026-07-01';
export const PRE_037_CUTOFF_DATE = '2026-09-06';

const DEFAULT_STATION_CODES = new Set(
  STATION_ORDER.map((code) => String(code).trim().toUpperCase())
);

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

/**
 * Round numeric quantity to 3 decimal places and normalize -0 to 0.
 * Preserves fractional quantities (e.g. 0.50 Ltr, 3.99 Nos) without IEEE-754 drift.
 */
export function round3(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round((num + Math.sign(num) * 1e-12) * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Extract YYYY-MM-DD in Asia/Kolkata (IST).
 * Bare YYYY-MM-DD date columns are returned as-is; timestamps are converted to IST.
 */
export function getISTDateKey(dateInput) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return istDateFormatter.format(d);
}

/**
 * Current calendar date (YYYY-MM-DD) in Asia/Kolkata.
 */
export function getTodayIST(now = new Date()) {
  return getISTDateKey(now);
}

/**
 * Extract YYYY-MM from a date string or timestamp (in IST).
 */
export function getMonthKey(dateInput) {
  const dateKey = getISTDateKey(dateInput);
  return dateKey.length >= 7 ? dateKey.slice(0, 7) : '';
}

/**
 * Return formatted IST date+time string (e.g. "28-09-2026, 09:15 am") or "—".
 */
export function formatISTDateTime(isoInput) {
  if (!isoInput) return '—';
  const d = isoInput instanceof Date ? isoInput : new Date(isoInput);
  if (Number.isNaN(d.getTime())) return '—';
  return istDateTimeFormatter.format(d);
}

/**
 * Resolve Financial Year label (Apr-Mar, e.g. "2026-27") from YYYY-MM or YYYY-MM-DD.
 */
export function getFinancialYearFromDate(dateInput) {
  const monthKey = getMonthKey(dateInput);
  if (!monthKey) return '';
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return '';
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function getCurrentISTFinancialYear(now = new Date()) {
  return getFinancialYearFromDate(getTodayIST(now));
}

function getMonthEndDate(year, month) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey) {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return monthKey || '—';
  const [yStr, mStr] = monthKey.split('-');
  const mIdx = Number(mStr) - 1;
  return `${MONTH_SHORT_NAMES[mIdx] || mStr} ${yStr}`;
}

/**
 * Return ordered 12 month descriptors (Apr-Mar) for a Financial Year string like "2026-27".
 */
export function getFYMonths(fy) {
  const startYear = Number(String(fy || '').split('-')[0]);
  if (!Number.isFinite(startYear)) return [];

  const months = [];
  for (let i = 0; i < 12; i += 1) {
    const month = ((3 + i) % 12) + 1;
    const year = month >= 4 ? startYear : startYear + 1;
    const mm = String(month).padStart(2, '0');
    const monthKey = `${year}-${mm}`;
    months.push({
      fyIndex: i,
      year,
      month,
      monthKey,
      shortLabel: MONTH_SHORT_NAMES[month - 1],
      label: `${MONTH_SHORT_NAMES[month - 1]} ${year}`,
      monthStart: `${monthKey}-01`,
      monthEnd: getMonthEndDate(year, month),
    });
  }
  return months;
}

/**
 * Build sorted list of Financial Year options (newest first) discovered from records + baseline FYs.
 */
export function buildFYOptions({
  receipts = [],
  consumptions = [],
  corrections = [],
  now = new Date(),
} = {}) {
  const fySet = new Set();
  const currentFY = getCurrentISTFinancialYear(now);
  if (currentFY) fySet.add(currentFY);
  fySet.add('2026-27');
  fySet.add('2025-26');

  for (const row of receipts) {
    const fy = getFinancialYearFromDate(row.received_date);
    if (fy) fySet.add(fy);
  }
  for (const row of consumptions) {
    const fy = getFinancialYearFromDate(row.consumption_date);
    if (fy) fySet.add(fy);
  }
  for (const row of corrections) {
    const fy = getFinancialYearFromDate(row.applied_at);
    if (fy) fySet.add(fy);
  }

  return Array.from(fySet).sort((a, b) => b.localeCompare(a));
}

/**
 * Format a stored base-unit quantity (ml / g / Nos) into its display unit
 * (Ltr / Kg / Nos) while preserving non-zero fractions cleanly.
 */
export function formatHistoryQuantity(value, unit, { signed = false, showUnit = true } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const roundedBase = round3(value);
  const displayUnit = getDisplayUnit(unit);
  const displayVal = round3(toDisplayValue(roundedBase, unit));
  const absVal = Math.abs(displayVal);
  const isNos = displayUnit === 'Nos';

  let numStr;
  const hasThirdDecimal = Math.abs(absVal * 100 - Math.round(absVal * 100)) > 0.001;

  if (isNos) {
    if (Math.abs(absVal - Math.round(absVal)) < 0.001) {
      numStr = String(Math.round(absVal));
    } else if (hasThirdDecimal) {
      numStr = absVal.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    } else {
      numStr = absVal.toFixed(2);
    }
  } else if (hasThirdDecimal) {
    numStr = absVal.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  } else {
    numStr = absVal.toFixed(2);
  }

  let prefix = '';
  if (displayVal < 0) {
    prefix = '-';
  } else if (signed && displayVal > 0) {
    prefix = '+';
  }

  return showUnit && displayUnit ? `${prefix}${numStr} ${displayUnit}` : `${prefix}${numStr}`;
}

function buildKnownStationCodes(stationsById = {}) {
  const codes = new Set(DEFAULT_STATION_CODES);
  for (const station of Object.values(stationsById || {})) {
    if (station?.code) {
      codes.add(String(station.code).trim().toUpperCase());
    }
  }
  return codes;
}

/**
 * Partition a stock_received row into exactly one bucket:
 *   opening_init | transfer_in | received
 * Prevents double-counting across KDS, DEPOT, legacy station codes, and source_station_id.
 */
export function classifyReceiptRow(row, knownStationCodes, stationsById = {}) {
  const supplierRaw = row?.supplier ? String(row.supplier).trim() : '';
  const supplierUpper = supplierRaw.toUpperCase();
  const hasSourceStationId = row?.source_station_id != null;
  const hasTransferPrefix = supplierRaw.startsWith('Station Transfer from ');
  const isLegacyStationCode = Boolean(supplierUpper && knownStationCodes.has(supplierUpper));

  if (supplierRaw === 'Opening Stock Initialization') {
    return {
      bucket: 'opening_init',
      typeLabel: 'Opening Init',
      badgeVariant: 'info',
      partyLabel: 'Opening Stock Initialization',
      isDepot: false,
      isUnlinkedReceipt: false,
    };
  }

  if (hasSourceStationId || hasTransferPrefix || isLegacyStationCode) {
    let fromLabel = supplierRaw || 'Station Transfer';
    if (hasSourceStationId && stationsById[row.source_station_id]) {
      const st = stationsById[row.source_station_id];
      fromLabel = `${st.code}${st.name ? ` (${st.name})` : ''}`;
    } else if (hasTransferPrefix) {
      fromLabel = supplierRaw.replace(/^Station Transfer from\s+/, '');
    }
    return {
      bucket: 'transfer_in',
      typeLabel: 'Transfer In',
      badgeVariant: 'primary',
      partyLabel: `From ${fromLabel}`,
      isDepot: false,
      isUnlinkedReceipt: false,
    };
  }

  const isDepot = supplierUpper === 'DEPOT';
  const hasInvoice = Boolean(row?.invoice_number && String(row.invoice_number).trim());
  const isUnlinkedReceipt = !supplierRaw && !hasInvoice && !hasSourceStationId;

  return {
    bucket: 'received',
    typeLabel: isDepot ? 'Depot Receipt' : 'Received',
    badgeVariant: 'success',
    partyLabel: isDepot ? 'KDS / Depot' : supplierRaw || '—',
    isDepot,
    isUnlinkedReceipt,
  };
}

/**
 * Partition a consumption_logs row into exactly one bucket:
 *   transfer_out | consumed
 */
export function classifyConsumptionRow(row) {
  const remarks = row?.remarks ? String(row.remarks).trim() : '';
  const txDate = getISTDateKey(row?.consumption_date);
  const createdDate = getISTDateKey(row?.created_at);

  if (remarks.startsWith('Inter-Station Transfer Out')) {
    const cleaned = remarks
      .replace(/^Inter-Station Transfer Out\s*(?:to)?\s*[-–:]?\s*/i, '')
      .trim();
    return {
      bucket: 'transfer_out',
      subType: 'ist_out',
      typeLabel: 'Transfer Out (IST)',
      badgeVariant: 'warning',
      partyLabel: cleaned ? `To ${cleaned}` : 'Inter-Station Transfer',
      isPre037DepotOut: false,
      isManualTransferRemark: false,
    };
  }

  if (remarks.startsWith('Depot Transfer Out')) {
    const cleaned = remarks
      .replace(/^Depot Transfer Out\s*[-–:]?\s*/i, '')
      .trim();
    const isPre037DepotOut = Boolean(
      txDate &&
        createdDate &&
        txDate < PRE_037_CUTOFF_DATE &&
        createdDate < PRE_037_CUTOFF_DATE
    );
    return {
      bucket: 'transfer_out',
      subType: 'depot_out',
      typeLabel: 'Transfer Out (Depot)',
      badgeVariant: 'warning',
      partyLabel: cleaned || 'Depot Transfer',
      isPre037DepotOut,
      isManualTransferRemark: false,
    };
  }

  const isManualTransferRemark = /\b(?:transfer(?:red)?|shifted\s+to|sent\s+to|moved\s+to)\b/i.test(
    remarks
  );

  return {
    bucket: 'consumed',
    subType: 'consumption',
    typeLabel: 'Consumed',
    badgeVariant: 'neutral',
    partyLabel: row?.shift ? `Shift: ${row.shift}` : '—',
    isPre037DepotOut: false,
    isManualTransferRemark,
  };
}

function buildNormalizedTransactions({
  receipts = [],
  consumptions = [],
  knownStationCodes,
  stationsById = {},
  todayIST,
}) {
  const currentMonthKey = getMonthKey(todayIST);
  const transactions = [];

  for (const row of receipts) {
    const qty = round3(row.quantity);
    const txDate = getISTDateKey(row.received_date);
    const createdISTDate = getISTDateKey(row.created_at);
    const txMonthKey = getMonthKey(txDate);
    const createdMonthKey = getMonthKey(createdISTDate);
    const cls = classifyReceiptRow(row, knownStationCodes, stationsById);

    const isPrePortalDate = Boolean(txDate && txDate < PORTAL_START_DATE);
    const isFutureDate = Boolean(txDate && txDate > todayIST);
    const isFutureMonth = Boolean(txMonthKey && currentMonthKey && txMonthKey > currentMonthKey);
    const isBackdated = Boolean(
      txMonthKey &&
        createdMonthKey &&
        txMonthKey < createdMonthKey &&
        !isPrePortalDate
    );
    const isForwardCreated = Boolean(
      txMonthKey &&
        createdMonthKey &&
        txMonthKey > createdMonthKey &&
        !isPrePortalDate
    );

    transactions.push({
      id: `rec-${row.id}`,
      rawId: row.id,
      sourceTable: 'stock_received',
      direction: 'in',
      bucket: cls.bucket,
      typeLabel: cls.typeLabel,
      badgeVariant: cls.badgeVariant,
      quantity: qty,
      signedQuantity: qty,
      txDate,
      monthKey: txMonthKey,
      createdAt: row.created_at || null,
      createdISTDate,
      createdISTFormatted: formatISTDateTime(row.created_at),
      partyLabel: cls.partyLabel,
      reference: row.invoice_number ? `Inv: ${row.invoice_number}` : '',
      remarks: row.remarks || '',
      unitRate: row.unit_rate != null ? Number(row.unit_rate) : null,
      totalValue: row.total_value != null ? Number(row.total_value) : null,
      isPrePortalDate,
      isFutureDate,
      isFutureMonth,
      isBackdated,
      isForwardCreated,
      isPre037DepotOut: false,
      isManualTransferRemark: false,
      isUnlinkedReceipt: cls.isUnlinkedReceipt,
      hasReconciliationFlag: isPrePortalDate || isFutureDate || isFutureMonth,
    });
  }

  for (const row of consumptions) {
    const qty = round3(row.quantity_used);
    const txDate = getISTDateKey(row.consumption_date);
    const createdISTDate = getISTDateKey(row.created_at);
    const txMonthKey = getMonthKey(txDate);
    const createdMonthKey = getMonthKey(createdISTDate);
    const cls = classifyConsumptionRow(row);

    const isPrePortalDate = Boolean(txDate && txDate < PORTAL_START_DATE);
    const isFutureDate = Boolean(txDate && txDate > todayIST);
    const isFutureMonth = Boolean(txMonthKey && currentMonthKey && txMonthKey > currentMonthKey);
    const isBackdated = Boolean(
      txMonthKey &&
        createdMonthKey &&
        txMonthKey < createdMonthKey &&
        !isPrePortalDate
    );
    const isForwardCreated = Boolean(
      txMonthKey &&
        createdMonthKey &&
        txMonthKey > createdMonthKey &&
        !isPrePortalDate
    );

    transactions.push({
      id: `cons-${row.id}`,
      rawId: row.id,
      sourceTable: 'consumption_logs',
      direction: 'out',
      bucket: cls.bucket,
      subType: cls.subType,
      typeLabel: cls.typeLabel,
      badgeVariant: cls.badgeVariant,
      quantity: qty,
      signedQuantity: round3(-qty),
      txDate,
      monthKey: txMonthKey,
      createdAt: row.created_at || null,
      createdISTDate,
      createdISTFormatted: formatISTDateTime(row.created_at),
      partyLabel: cls.partyLabel,
      reference: row.shift ? `Shift: ${row.shift}` : '',
      remarks: row.remarks || '',
      unitRate: null,
      totalValue: null,
      isPrePortalDate,
      isFutureDate,
      isFutureMonth,
      isBackdated,
      isForwardCreated,
      isPre037DepotOut: cls.isPre037DepotOut,
      isManualTransferRemark: cls.isManualTransferRemark,
      isUnlinkedReceipt: false,
      hasReconciliationFlag: isPrePortalDate || isFutureDate || isFutureMonth,
    });
  }

  transactions.sort((a, b) => {
    const dateCmp = String(a.txDate).localeCompare(String(b.txDate));
    if (dateCmp !== 0) return dateCmp;
    const createdCmp = String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    if (createdCmp !== 0) return createdCmp;
    if (a.direction !== b.direction) return a.direction === 'in' ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  return transactions;
}

/**
 * Reconstruct complete month-by-month stock movement history for one exact (station, item) pair.
 * Never mutates inventory or clamps negative balances; surfaces anomalies transparently.
 */
export function buildItemStockHistory({
  item = null,
  inventoryRow = null,
  receipts = [],
  consumptions = [],
  corrections = [],
  fy,
  stationsById = {},
  now = new Date(),
} = {}) {
  const todayIST = getTodayIST(now);
  const currentMonthKey = getMonthKey(todayIST);
  const activeFY = fy || getCurrentISTFinancialYear(now);
  const fyMonths = getFYMonths(activeFY);
  const knownStationCodes = buildKnownStationCodes(stationsById);

  const hasInventoryRow = inventoryRow != null;
  const liveCurrentStock = hasInventoryRow ? round3(inventoryRow.current_stock) : null;
  const baseCurrentStock = hasInventoryRow ? liveCurrentStock : 0;

  const transactions = buildNormalizedTransactions({
    receipts,
    consumptions,
    knownStationCodes,
    stationsById,
    todayIST,
  });

  const normalizedCorrections = [...(corrections || [])]
    .sort((a, b) => String(a.applied_at || '').localeCompare(String(b.applied_at || '')))
    .map((c) => {
      const appliedAtISTDate = getISTDateKey(c.applied_at);
      const appliedMonthKey = getMonthKey(appliedAtISTDate);
      return {
        id: c.id,
        oldOpeningStock: round3(c.old_opening_stock),
        newOpeningStock: round3(c.new_opening_stock),
        delta: round3(c.delta),
        reason: c.reason || '—',
        appliedAt: c.applied_at || null,
        appliedAtISTDate,
        appliedMonthKey,
        appliedAtFormatted: formatISTDateTime(c.applied_at),
        isPostJuly: Boolean(appliedMonthKey && appliedMonthKey > PORTAL_START_MONTH),
      };
    });

  // Global July 1, 2026 baseline across all recorded transactions >= 2026-07-01
  let inflowsSincePortalStart = 0;
  let outflowsSincePortalStart = 0;
  for (const tx of transactions) {
    if (tx.txDate && tx.txDate >= PORTAL_START_DATE) {
      if (tx.direction === 'in') inflowsSincePortalStart = round3(inflowsSincePortalStart + tx.quantity);
      else outflowsSincePortalStart = round3(outflowsSincePortalStart + tx.quantity);
    }
  }
  const julyBaseline = round3(baseCurrentStock - inflowsSincePortalStart + outflowsSincePortalStart);

  // Global calculated closing as of todayIST (detects future-dated transactions distorting current_stock)
  let inflowsAfterToday = 0;
  let outflowsAfterToday = 0;
  for (const tx of transactions) {
    if (tx.txDate && tx.txDate > todayIST) {
      if (tx.direction === 'in') inflowsAfterToday = round3(inflowsAfterToday + tx.quantity);
      else outflowsAfterToday = round3(outflowsAfterToday + tx.quantity);
    }
  }
  const calculatedAsOfToday = round3(baseCurrentStock - inflowsAfterToday + outflowsAfterToday);

  const transactionsByMonth = new Map();
  for (const tx of transactions) {
    const key = tx.monthKey || 'unknown';
    if (!transactionsByMonth.has(key)) transactionsByMonth.set(key, []);
    transactionsByMonth.get(key).push(tx);
  }

  const correctionsByMonth = new Map();
  for (const corr of normalizedCorrections) {
    const key = corr.appliedMonthKey || PORTAL_START_MONTH;
    if (!correctionsByMonth.has(key)) correctionsByMonth.set(key, []);
    correctionsByMonth.get(key).push(corr);
  }

  const months = fyMonths.map((descriptor) => {
    const monthTxs = transactionsByMonth.get(descriptor.monthKey) || [];
    const monthCorrections = correctionsByMonth.get(descriptor.monthKey) || [];

    const isPrePortal = descriptor.monthKey < PORTAL_START_MONTH;
    const isFuture = descriptor.monthKey > currentMonthKey;
    const isCurrentMonth = descriptor.monthKey === currentMonthKey;

    let monthStatus = 'completed';
    if (isPrePortal) monthStatus = 'pre_portal';
    else if (isFuture) monthStatus = 'future';
    else if (isCurrentMonth) monthStatus = 'current';

    let openingInit = 0;
    let received = 0;
    let transferIn = 0;
    let transferOut = 0;
    let consumed = 0;

    let backdatedCount = 0;
    let pre037DepotOutCount = 0;
    let manualTransferRemarkCount = 0;
    let unlinkedReceiptCount = 0;
    let futureTxCount = 0;
    let prePortalTxCount = 0;

    for (const tx of monthTxs) {
      if (tx.bucket === 'opening_init') openingInit = round3(openingInit + tx.quantity);
      else if (tx.bucket === 'received') received = round3(received + tx.quantity);
      else if (tx.bucket === 'transfer_in') transferIn = round3(transferIn + tx.quantity);
      else if (tx.bucket === 'transfer_out') transferOut = round3(transferOut + tx.quantity);
      else if (tx.bucket === 'consumed') consumed = round3(consumed + tx.quantity);

      if (tx.isBackdated) backdatedCount += 1;
      if (tx.isPre037DepotOut) pre037DepotOutCount += 1;
      if (tx.isManualTransferRemark) manualTransferRemarkCount += 1;
      if (tx.isUnlinkedReceipt) unlinkedReceiptCount += 1;
      if (tx.isFutureDate) futureTxCount += 1;
      if (tx.isPrePortalDate) prePortalTxCount += 1;
    }

    let inflowsAfterMonthEnd = 0;
    let outflowsAfterMonthEnd = 0;
    for (const tx of transactions) {
      if (tx.txDate && tx.txDate > descriptor.monthEnd) {
        if (tx.direction === 'in') inflowsAfterMonthEnd = round3(inflowsAfterMonthEnd + tx.quantity);
        else outflowsAfterMonthEnd = round3(outflowsAfterMonthEnd + tx.quantity);
      }
    }

    const closingRaw = round3(baseCurrentStock - inflowsAfterMonthEnd + outflowsAfterMonthEnd);
    const totalInflows = round3(openingInit + received + transferIn);
    const totalOutflows = round3(transferOut + consumed);
    const openingRaw = round3(closingRaw - totalInflows + totalOutflows);

    const hasTransactions = monthTxs.length > 0;
    const hideBalancesForUnstartedPeriod = (isPrePortal || isFuture) && !hasTransactions;

    const openingStock = hideBalancesForUnstartedPeriod ? null : openingRaw;
    const closingStock = hideBalancesForUnstartedPeriod ? null : closingRaw;

    const isNegativeOpening = openingStock !== null && openingStock < -0.001;
    const isNegativeClosing = closingStock !== null && closingStock < -0.001;
    const hasPrePortalTxAnomaly = isPrePortal && hasTransactions;
    const hasFutureTxAnomaly =
      (isFuture && hasTransactions) || futureTxCount > 0;

    const requiresReconciliation =
      isNegativeOpening ||
      isNegativeClosing ||
      hasPrePortalTxAnomaly ||
      hasFutureTxAnomaly;

    const hasAdvisories =
      backdatedCount > 0 ||
      pre037DepotOutCount > 0 ||
      manualTransferRemarkCount > 0 ||
      unlinkedReceiptCount > 0 ||
      monthCorrections.length > 0;

    return {
      ...descriptor,
      monthStatus,
      isPrePortal,
      isFuture,
      isCurrentMonth,
      hasTransactions,
      hideBalances: hideBalancesForUnstartedPeriod,
      openingStock,
      openingRaw,
      openingInit,
      received,
      transferIn,
      transferOut,
      consumed,
      closingStock,
      closingRaw,
      transactionCount: monthTxs.length,
      transactions: monthTxs,
      corrections: monthCorrections,
      isJulyBaselineMonth: descriptor.monthKey === PORTAL_START_MONTH,
      isNegativeOpening,
      isNegativeClosing,
      hasPrePortalTxAnomaly,
      hasFutureTxAnomaly,
      requiresReconciliation,
      hasAdvisories,
      backdatedCount,
      pre037DepotOutCount,
      manualTransferRemarkCount,
      unlinkedReceiptCount,
      futureTxCount,
      prePortalTxCount,
    };
  });

  // FY-level totals over rows that actually display operational or anomalous ledger data
  const activeMonths = months.filter((m) => !m.hideBalances);
  const fyTotalReceived = round3(months.reduce((acc, m) => acc + m.received, 0));
  const fyTotalTransferIn = round3(months.reduce((acc, m) => acc + m.transferIn, 0));
  const fyTotalTransferOut = round3(months.reduce((acc, m) => acc + m.transferOut, 0));
  const fyTotalConsumed = round3(months.reduce((acc, m) => acc + m.consumed, 0));
  const fyOpeningStock = activeMonths.length > 0 ? activeMonths[0].openingStock : null;
  const fyClosingStock =
    activeMonths.length > 0 ? activeMonths[activeMonths.length - 1].closingStock : null;
  const fyTransactionCount = months.reduce((acc, m) => acc + m.transactionCount, 0);

  // Global anomaly & audit aggregation (across ALL dates so cross-FY errors are never hidden)
  const reconciliationIssues = [];

  if (!hasInventoryRow && transactions.length > 0) {
    reconciliationIssues.push({
      severity: 'error',
      code: 'missing_inventory_row',
      title: 'Missing station_inventory baseline record',
      detail: `${transactions.length} movement record(s) exist for this item at this station, but no station_inventory row is present. Historical balances cannot anchor to live stock cleanly.`,
    });
  }

  const prePortalTxs = transactions.filter((tx) => tx.isPrePortalDate);
  if (prePortalTxs.length > 0) {
    const sampleDates = prePortalTxs.map((tx) => `${formatDate(tx.txDate)} (${tx.typeLabel})`).join(', ');
    reconciliationIssues.push({
      severity: 'error',
      code: 'pre_portal_transactions',
      title: 'Pre-portal dated transaction(s) detected',
      detail: `${prePortalTxs.length} record(s) carry transaction dates before 01-07-2026 (${sampleDates}). Because portal tracking started on 01-07-2026, pre-July dates indicate likely entry date typos that shift reconstructed July balances.`,
    });
  }

  const futureTxs = transactions.filter((tx) => tx.isFutureDate);
  if (futureTxs.length > 0) {
    const sampleDates = futureTxs.map((tx) => `${formatDate(tx.txDate)} (${tx.typeLabel})`).join(', ');
    reconciliationIssues.push({
      severity: 'error',
      code: 'future_transactions',
      title: 'Future-dated transaction(s) detected',
      detail: `${futureTxs.length} record(s) have dates later than today (${formatDate(todayIST)} IST): ${sampleDates}.`,
    });
  }

  const negativeMonths = months.filter((m) => m.isNegativeOpening || m.isNegativeClosing);
  if (negativeMonths.length > 0) {
    const monthLabels = negativeMonths.map((m) => m.label).join(', ');
    reconciliationIssues.push({
      severity: 'error',
      code: 'negative_balance',
      title: 'Negative reconstructed stock balance',
      detail: `Reconstructed stock goes below zero in ${monthLabels}. Negative balances are preserved (never clamped to 0) so the underlying date or entry mismatch can be reconciled.`,
    });
  }

  if (julyBaseline < -0.001 && !negativeMonths.some((m) => m.monthKey === PORTAL_START_MONTH)) {
    reconciliationIssues.push({
      severity: 'error',
      code: 'negative_july_baseline',
      title: 'Negative July 2026 implied initial baseline',
      detail: `Reconstructing back to 01-07-2026 produces a negative starting baseline (${formatHistoryQuantity(julyBaseline, item?.unit)}). Verify initial stock and early entries.`,
    });
  }

  const backdatedTxs = transactions.filter((tx) => tx.isBackdated);
  if (backdatedTxs.length > 0) {
    reconciliationIssues.push({
      severity: 'warning',
      code: 'cross_month_backdated',
      title: `${backdatedTxs.length} cross-month backdated entry/entries`,
      detail: `Transaction date falls in an earlier month than its created timestamp (IST). These rows are marked with a Backdated flag in the expanded monthly ledger.`,
    });
  }

  const pre037DepotTxs = transactions.filter((tx) => tx.isPre037DepotOut);
  if (pre037DepotTxs.length > 0) {
    reconciliationIssues.push({
      severity: 'warning',
      code: 'pre_037_depot_out',
      title: `${pre037DepotTxs.length} Depot Transfer Out entry before 06-09-2026`,
      detail: `Recorded before the 06-09-2026 Depot Transfer trigger fix; verify against Depot Transfer logs and any subsequent opening stock corrections.`,
    });
  }

  const manualTransferTxs = transactions.filter((tx) => tx.isManualTransferRemark);
  if (manualTransferTxs.length > 0) {
    reconciliationIssues.push({
      severity: 'warning',
      code: 'manual_transfer_remark',
      title: `${manualTransferTxs.length} manual consumption remark mentioning transfer`,
      detail: `Logged under Consumption instead of Inter-Station Transfer Out; balance calculation still deducts stock accurately, but monthly Transfer Out vs Consumed split reflects how it was logged.`,
    });
  }

  const postJulyCorrections = normalizedCorrections.filter((c) => c.isPostJuly);
  if (postJulyCorrections.length > 0) {
    reconciliationIssues.push({
      severity: 'warning',
      code: 'post_july_opening_correction',
      title: `${postJulyCorrections.length} opening stock correction applied after July 2026`,
      detail: `Direct stock adjustment(s) recorded in opening_stock_corrections after July 2026; already included in Live Stock and backward reconstruction.`,
    });
  }

  const isConsumable = item?.category === 'Consumable';
  const assetLifecycle =
    isConsumable && inventoryRow
      ? {
          quantityInUse: round3(inventoryRow.quantity_in_use),
          quantityDamaged: round3(inventoryRow.quantity_damaged),
          quantityDisposed: round3(inventoryRow.quantity_disposed),
          quantityScrapped: round3(inventoryRow.quantity_scrapped),
        }
      : {
          quantityInUse: 0,
          quantityDamaged: 0,
          quantityDisposed: 0,
          quantityScrapped: 0,
        };
  assetLifecycle.totalTracked = round3(
    assetLifecycle.quantityInUse +
      assetLifecycle.quantityDamaged +
      assetLifecycle.quantityDisposed +
      assetLifecycle.quantityScrapped
  );
  assetLifecycle.hasActivity = isConsumable;

  const lastUpdatedIST = inventoryRow?.last_updated ? formatISTDateTime(inventoryRow.last_updated) : '—';
  const zeroMovementInitialOrigin = Boolean(
    hasInventoryRow &&
      transactions.length === 0 &&
      liveCurrentStock !== null &&
      Math.abs(liveCurrentStock) > 0.001
  );

  const hasCurrentMonthMismatch = Boolean(
    hasInventoryRow && Math.abs(calculatedAsOfToday - liveCurrentStock) > 0.001
  );

  return {
    fy: activeFY,
    todayIST,
    currentMonthKey,
    hasInventoryRow,
    liveCurrentStock,
    calculatedAsOfToday,
    hasCurrentMonthMismatch,
    julyBaseline,
    zeroMovementInitialOrigin,
    lastUpdatedIST,
    lastUpdatedISO: inventoryRow?.last_updated || null,
    months,
    transactions,
    corrections: normalizedCorrections,
    assetLifecycle,
    fySummary: {
      openingStock: fyOpeningStock,
      totalReceived: fyTotalReceived,
      totalTransferIn: fyTotalTransferIn,
      totalTransferOut: fyTotalTransferOut,
      totalConsumed: fyTotalConsumed,
      closingStock: fyClosingStock,
      activeMonthCount: activeMonths.length,
      transactionCount: fyTransactionCount,
    },
    reconciliationIssues,
    hasReconciliationRequired: reconciliationIssues.some((i) => i.severity === 'error'),
    hasAdvisories: reconciliationIssues.some((i) => i.severity === 'warning'),
    totalRecordsAllTime: transactions.length,
  };
}
