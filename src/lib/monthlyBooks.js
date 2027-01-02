/**
 * Builds the two workbooks the stations kept in Google Sheets before the portal:
 *   "KDS Chemical Consumption" - the bill, day-wise and station-wise totals, and a day sheet per station
 *   "HK Stock Details"         - stock received, stock details, requests, damaged items, and a checklist per station
 *
 * Quantities are in ml / g / Nos as in those sheets; the multiplication factor turns
 * them into the billed Ltr / Kg / Nos. Totals are formulas, so the files can be used further.
 * Stock and bill rules are the ones used in StockMovement.jsx and MonthlyBill.jsx.
 */
import { ALS_GROUPS, REQUEST_STATUS_LABELS, STATION_ORDER } from './constants';
import { columnName, excelDate } from './xlsxWriter';
import { getDisplayUnit, toBillingQty } from '../utils/units';

const OPENING = 'Opening Stock Initialization';
const isTransferOut = (log) => /^(Inter-Station|Depot) Transfer Out/.test(log.remarks || '');
const sum = (values) => values.reduce((total, value) => total + value, 0);
const tidy = (value) => Math.round(value * 1e6) / 1e6; // 0.1 + 0.2 = 0.30000000000000004
const BASE_UNIT = { Ltr: 'ml', Kg: 'g', Nos: 'Nos' };
const CATEGORY_ORDER = ['Chemical', 'Disposable', 'Consumable'];
const GROUPS = Object.entries(ALS_GROUPS).filter(([, codes]) => codes);

const fill = (count, style) => Array.from({ length: count }, () => ({ v: '', s: style }));
const day = (iso) => (iso ? { v: excelDate(iso), s: 'date' } : { v: '', s: 'date' });
/** Date in the user's time zone of a date-time saved in UTC */
const localDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA') : '');

export function monthLabel(month) {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase();
}

/** As in the old file names: NOV 2026 */
export function monthShort(month) {
  const [name, year] = monthLabel(month).split(' ');
  return `${name.slice(0, 3)} ${year}`;
}

const startYear = (item) => {
  const tender = item.tender.toLowerCase();
  return tender.includes('before') ? 0 : parseInt(tender, 10) || 0;
};
/** Items of tenders before 2024 are not billed */
const isBilled = (item) => !item.tender.toLowerCase().includes('before 2024') && !(startYear(item) > 0 && startYear(item) < 2024);

/** Everything both workbooks need for one month */
export function prepareMonth(data, month) {
  const saved = new Map((data.savedRates[month] ?? []).map((row) => [row.item_id, row]));
  const inMonth = (date) => date?.startsWith(month);
  const after = (date) => date?.slice(0, 7) > month;
  const stations = STATION_ORDER.map((code) => data.stations.find((station) => station.code === code)).filter(Boolean);
  const codeById = new Map(data.stations.map((station) => [station.id, station.code]));

  const cells = new Map(); // "station|item" -> figures
  const at = (stationId, itemId) => {
    const key = `${stationId}|${itemId}`;
    if (!cells.has(key)) cells.set(key, { stock: 0, received: 0, out: 0, used: 0, initial: 0, later: 0, inUse: 0, damaged: 0, disposed: 0, days: {} });
    return cells.get(key);
  };
  data.stock.forEach((row) => {
    const cell = at(row.station_id, row.item_id);
    cell.stock = Number(row.current_stock);
    cell.inUse = Number(row.quantity_in_use || 0);
    cell.damaged = Number(row.quantity_damaged || 0);
    cell.disposed = Number(row.quantity_disposed || 0);
  });
  data.received.forEach((row) => {
    const cell = at(row.station_id, row.item_id);
    const quantity = Number(row.quantity);
    if (after(row.received_date)) cell.later += quantity;
    else if (inMonth(row.received_date)) cell[row.supplier === OPENING ? 'initial' : 'received'] += quantity;
  });
  data.consumed.forEach((row) => {
    const cell = at(row.station_id, row.item_id);
    const quantity = Number(row.quantity_used);
    if (after(row.consumption_date)) cell.later -= quantity;
    else if (!inMonth(row.consumption_date)) return;
    else if (isTransferOut(row)) cell.out += quantity;
    else {
      cell.used += quantity;
      const date = Number(row.consumption_date.slice(8, 10));
      cell.days[date] = tidy((cell.days[date] || 0) + quantity);
    }
  });
  const active = new Set();
  cells.forEach((cell, key) => {
    cell.used = tidy(cell.used);
    cell.net = tidy(cell.received - cell.out);
    cell.closing = tidy(cell.stock - cell.later);
    cell.opening = tidy(cell.closing - cell.net + cell.used);
    if ([cell.closing, cell.opening, cell.received, cell.out, cell.used, cell.inUse, cell.damaged, cell.disposed].some(Boolean)) active.add(key.split('|')[1]);
  });

  const items = data.items
    .filter((item) => item.is_active || active.has(item.id))
    .map((item) => {
      const rates = item.rate_master ?? {};
      const fixed = saved.get(item.id); // a finalised month keeps its own rates
      const nosPerKg = Number((fixed ? fixed.nos_per_kg : rates.nos_per_kg) || 0);
      const unit = getDisplayUnit(item.unit);
      return {
        id: item.id, name: item.name.trim(), category: item.category, dbUnit: item.unit || 'Nos', nosPerKg,
        brand: rates.brand?.trim() || '', supplier: rates.supplier?.trim() || '', tender: rates.tender_year?.trim() || 'Not specified',
        baseRate: Number((fixed ? fixed.base_rate : rates.base_rate) || 0), gst: Number((fixed ? fixed.gst_percent : rates.gst_percent) || 0),
        rate: Number((fixed ? fixed.unit_rate : rates.unit_rate) || 0),
        unit: BASE_UNIT[unit], billUnit: nosPerKg ? 'Kg' : unit,
      };
    })
    .sort((a, b) => isBilled(b) - isBilled(a) || startYear(b) - startYear(a) || a.tender.localeCompare(b.tender)
      || CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  items.forEach((item, index) => { item.no = index + 1; });

  const nothing = at('none', 'none');
  const get = (station, item) => cells.get(`${station.id}|${item.id}`) ?? nothing;
  return { month, items, stations, codeById, get, inMonth };
}

/** Item rows with a heading row for each tender year */
function withHeadings(items) {
  const entries = [];
  items.forEach((item, index) => {
    if (item.tender !== items[index - 1]?.tender) {
      entries.push({ heading: `TENDER ${item.tender.toUpperCase()}${isBilled(item) ? '' : ' (not in the bill)'}` });
    }
    entries.push({ item });
  });
  return entries;
}

const headingRow = (text, width) => [{ v: text, s: 'group' }, ...fill(width - 1, 'group')];
const itemLabel = (item) => (item ? `${item.name} - ${item.brand} - ${item.supplier} (${item.tender})` : 'Unknown item');
const formHeader = (title) => [
  [{ v: 'KOCHI METRO RAIL LIMITED', s: 'title' }, null, null, null, null, null, null, null, { v: 'KMRL-O&M-OPC-FOR-150', s: 'bold' }],
  [{ v: title, s: 'bold' }, null, null, null, null, null, null, null, { v: 'Revision No: 01', s: 'bold' }],
];

function rateSheet({ items }) {
  const heads = ['Sl. No', 'Cleaning Material', 'Brand', 'Supplier', 'Rate', 'GST %', 'Rate including GST', 'Tender Year', 'Chemical/Consumable', 'Unit', 'Multiplication Factor', 'Billed in'];
  return {
    name: 'Rate', freeze: 'C3', filter: `A2:L${items.length + 2}`,
    columns: [7, 38, 20, 26, 11, 8, 13, 13, 15, 8, 14, 9],
    rows: [
      [{ v: 'ALL CONSUMABLES AND CHEMICALS LIST WITH RATE', s: 'title' }],
      heads.map((v) => ({ v, s: 'head' })),
      ...items.map((item) => [
        { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.supplier, s: 'text' },
        { v: item.baseRate, s: 'money' }, { v: item.gst, s: 'number' }, { v: item.rate, s: 'money' }, { v: item.tender, s: 'center' },
        { v: item.category, s: 'center' }, { v: item.unit, s: 'center' }, factorCell(item), { v: item.billUnit, s: 'center' },
      ]),
    ],
  };
}

function factorCell(item) {
  const v = toBillingQty(1, item.dbUnit, item.nosPerKg);
  return item.nosPerKg ? { f: `1/${item.nosPerKg}`, v, s: 'number' } : { v, s: 'number' };
}

// ─── KDS Chemical Consumption ─────────────────────────────────────────────────

export function buildConsumptionBook(prepared) {
  const { month, items, stations, get } = prepared;
  const entries = withHeadings(items);
  const FIRST = 3; // first item row of the day sheets, Consolidated Data and Station Wise
  const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
  const DAY1 = 8; // column H
  const TOTAL = columnName(DAY1 + 31);
  const heads = ['Sl. No', 'Cleaning Material', 'Brand', 'Supplier', 'Unit', 'Rate including GST', 'Tender Year'].map((v) => ({ v, s: 'head' }));
  const widths = [7, 36, 18, 22, 7, 12, 11];
  const lead = (item) => [
    { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.supplier, s: 'text' },
    { v: item.unit, s: 'center' }, { v: item.rate, s: 'money' }, { v: item.tender, s: 'center' },
  ];
  const last = FIRST + entries.length - 1;
  const daySheet = (name, title, dayCell, totalOf) => ({
    name, freeze: 'C3', filter: `A2:${TOTAL}${last}`, columns: [...widths, ...DAYS.map(() => 7), 10],
    rows: [
      [{ v: title, s: 'title' }],
      [...heads, ...DAYS.map((v) => ({ v, s: 'head' })), { v: 'TOTAL', s: 'head' }],
      ...entries.map(({ heading, item }, i) => (heading ? headingRow(heading, DAY1 + 31) : [
        ...lead(item), ...DAYS.map((d) => dayCell(item, d, FIRST + i)),
        { f: `SUM(${columnName(DAY1)}${FIRST + i}:${columnName(DAY1 + 30)}${FIRST + i})`, v: totalOf(item), s: 'total' },
      ])),
    ],
  });
  const used = (item) => tidy(sum(stations.map((station) => get(station, item).used)));

  const stationSheets = stations.map((station) => daySheet(
    station.code, `${station.code} - ${station.name} - ${monthLabel(month)}`,
    (item, d) => ({ v: get(station, item).days[d] ?? '', s: 'number' }),
    (item) => get(station, item).used,
  ));
  const consolidated = daySheet(
    'Consolidated Data', `MONTHLY CONSUMPTION DETAILS - ALL STATIONS - ${monthLabel(month)}`,
    (item, d, row) => ({
      f: `SUM(${stations.map((station) => `${station.code}!${columnName(DAY1 + d - 1)}${row}`).join(',')})`,
      v: tidy(sum(stations.map((station) => get(station, item).days[d] || 0))), s: 'number',
    }),
    used,
  );
  const stationWise = {
    name: 'Station Wise', freeze: 'C3', filter: `A2:${columnName(8 + stations.length)}${last}`,
    columns: [...widths, ...stations.map(() => 9), 11],
    rows: [
      [{ v: `STATION WISE CONSUMPTION DETAILS - ${monthLabel(month)}`, s: 'title' }],
      [...heads, ...stations.map(({ code }) => ({ v: code, s: 'head' })), { v: 'TOTAL', s: 'head' }],
      ...entries.map(({ heading, item }, i) => (heading ? headingRow(heading, 8 + stations.length) : [
        ...lead(item),
        ...stations.map((station) => ({ f: `${station.code}!${TOTAL}${FIRST + i}`, v: get(station, item).used, s: 'number' })),
        { f: `SUM(H${FIRST + i}:${columnName(7 + stations.length)}${FIRST + i})`, v: used(item), s: 'total' },
      ])),
    ],
  };

  // Billed items come first, so they are on the same lines as in the station sheets
  const billEntries = entries.slice(0, entries.findLastIndex(({ item }) => item && isBilled(item)) + 1);
  const B = 7; // first item row of the bill
  const end = B + billEntries.length - 1;
  const groupQty = (item, codes) => tidy(toBillingQty(
    sum(stations.filter(({ code }) => codes.includes(code)).map((station) => get(station, item).used)), item.dbUnit, item.nosPerKg));
  const exact = (item) => toBillingQty(used(item), item.dbUnit, item.nosPerKg);
  const billed = billEntries.filter(({ item }) => item).map(({ item }) => item);
  const bill = {
    name: 'CONSUMABLES-STN', freeze: 'C7', columns: [7, 38, 18, 24, 11, 8, 12, 13, 12, 12, 12, 12, 13, 15],
    rows: [
      ...formHeader('Cleaning Material Consumption (Stations)'),
      [{ v: 'Name of Month:', s: 'bold' }, null, { v: monthLabel(month), s: 'bold' }, null, null, null, null, null, { v: 'Date:03/07/2019', s: 'bold' }],
      [],
      [],
      [...['Sl. No', 'Cleaning Material', 'Brand', 'Supplier', 'Tender Year', 'Unit', 'Rate including GST', 'Multiplication Factor'], ...GROUPS.map(([name]) => name), 'Total Consumption', 'Amount'].map((v) => ({ v, s: 'head' })),
      ...billEntries.map(({ heading, item }, i) => {
        if (heading) return headingRow(heading, 14);
        const row = B + i;
        const source = FIRST + i;
        return [
          { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.supplier, s: 'text' },
          { v: item.tender, s: 'center' }, { v: item.billUnit, s: 'center' }, { v: item.rate, s: 'money' }, factorCell(item),
          ...GROUPS.map(([, codes]) => ({
            f: `(${stations.filter(({ code }) => codes.includes(code)).map(({ code }) => `${code}!${TOTAL}${source}`).join('+')})*$H${row}`,
            v: groupQty(item, codes), s: 'number',
          })),
          { f: `SUM(I${row}:L${row})`, v: tidy(exact(item)), s: 'total' },
          { f: `M${row}*G${row}`, v: exact(item) * item.rate, s: 'money' },
        ];
      }),
      [
        { v: 'TOTAL AMOUNT (Rs)', s: 'totalText' }, ...fill(7, 'totalText'),
        ...GROUPS.map(([, codes], g) => ({
          f: `SUMPRODUCT($G${B}:$G${end},${columnName(9 + g)}${B}:${columnName(9 + g)}${end})`,
          v: sum(billed.map((item) => groupQty(item, codes) * item.rate)), s: 'totalMoney',
        })),
        { v: '', s: 'totalText' },
        { f: `SUM(N${B}:N${end})`, v: sum(billed.map((item) => exact(item) * item.rate)), s: 'totalMoney' },
      ],
    ],
  };
  return [bill, consolidated, stationWise, rateSheet(prepared), ...stationSheets];
}

// ─── HK Stock Details ─────────────────────────────────────────────────────────

const LIFECYCLE = { Stock: 'New from stock', in_use: 'Good', partially_damaged: 'Partially Damaged', disposed: 'Disposed', scrapped: 'Scrapped', override: 'Corrected by ALS', manual_edit: 'Corrected by ALS' };

function listSheet(name, title, heads, columns, rows, emptyText) {
  return {
    name, columns, freeze: 'A3', filter: rows.length ? `A2:${columnName(heads.length)}${rows.length + 2}` : undefined,
    rows: [
      [{ v: title, s: 'title' }], heads.map((v) => ({ v, s: 'head' })),
      ...(rows.length ? rows.map((row, i) => [{ v: i + 1, s: 'center' }, ...row]) : [[{ v: emptyText, s: 'note' }]]),
    ],
  };
}

export function buildStockBook(prepared, data, today) {
  const { month, items, stations, codeById, get, inMonth } = prepared;
  const itemById = new Map(data.items.map((item) => [item.id, item]));
  const shown = new Map(items.map((item) => [item.id, item]));
  const nameOf = (id) => itemLabel(shown.get(id) ?? { ...itemById.get(id), brand: '', supplier: '', tender: '' });
  const unitOf = (id) => BASE_UNIT[getDisplayUnit(itemById.get(id)?.unit)];
  const label = monthLabel(month);
  const person = (row) => row.users_profile?.full_name || '';

  // Stock received, with transfers taken from the giving station
  const receipts = [
    ...data.received.filter((row) => inMonth(row.received_date)).map((row) => ({
      date: row.received_date, to: codeById.get(row.station_id), item: row.item_id, quantity: Number(row.quantity),
      from: codeById.get(row.source_station_id) ?? row.supplier ?? '', giver: codeById.get(row.source_station_id) ?? '',
      invoice: row.invoice_number, remarks: row.remarks, by: person(row), created: row.created_at,
    })),
    ...data.consumed.filter((row) => inMonth(row.consumption_date) && /^Depot Transfer Out/.test(row.remarks || '')).map((row) => ({
      date: row.consumption_date, to: 'DEPOT', item: row.item_id, quantity: Number(row.quantity_used),
      from: codeById.get(row.station_id), giver: codeById.get(row.station_id), remarks: row.remarks, by: person(row), created: row.created_at,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.created || '').localeCompare(b.created || ''));
  const received = listSheet(
    'Stock Received', `STOCK RECEIVED / TRANSFERRED - ${label}`,
    ['Sl. No', 'Date', 'Station', 'Cleaning Material - Brand - Supplier (Tender Year)', 'Received From', 'Quantity', 'Unit', 'Given by Station', 'Quantity', 'Invoice No', 'Remarks', 'Entered By'],
    [7, 12, 10, 66, 20, 11, 7, 11, 11, 18, 34, 32],
    receipts.map((row) => [
      day(row.date), { v: row.to, s: 'center' }, { v: nameOf(row.item), s: 'text' }, { v: row.from, s: 'text' }, { v: row.quantity, s: 'number' },
      { v: unitOf(row.item), s: 'center' }, { v: row.giver, s: 'center' }, { v: row.giver ? -row.quantity : '', s: 'number' },
      { v: row.invoice || '', s: 'text' }, { v: row.remarks || '', s: 'text' }, { v: row.by, s: 'text' },
    ]), 'No stock was received in this month.');

  // Stock details: seven columns for each station
  const FIRST = 4;
  const entries = withHeadings(items);
  const LEAD = 7;
  const isConsumable = (item) => item.category === 'Consumable';
  const parts = [
    ['In Good condition (Currently in Use)', (cell, item) => (isConsumable(item) ? cell.inUse : '')],
    ['Partially Damaged Items available (Usable)', (cell, item) => (isConsumable(item) ? cell.damaged : '')],
    ['Disposed Items available at station (Unusable)', (cell, item) => (isConsumable(item) ? cell.disposed : '')],
    ['Opening Stock (In Good condition)', (cell) => cell.opening],
    ['Stock Received/ Transferred', (cell) => cell.net],
    ['Consumption this month', (cell) => cell.used],
    ['Closing Stock', (cell) => cell.closing],
  ];
  const colOf = (s, p) => columnName(LEAD + s * 7 + p + 1);
  const blocks = [...stations.map(({ code }) => code), 'TOTAL'];
  const details = {
    name: 'Stock Details', freeze: 'C4', filter: `A3:${colOf(blocks.length - 1, 6)}${FIRST + entries.length - 1}`,
    columns: [7, 38, 18, 22, 7, 13, 11, ...blocks.flatMap(() => [10, 10, 10, 10, 11, 12, 10])],
    merges: blocks.flatMap((_, s) => [`${colOf(s, 0)}1:${colOf(s, 6)}1`, `${colOf(s, 0)}2:${colOf(s, 2)}2`, `${colOf(s, 3)}2:${colOf(s, 6)}2`]),
    rows: [
      [{ v: `STOCK DETAILS - ${label}`, s: 'title' }, ...Array(LEAD - 1).fill(null), ...blocks.flatMap((code) => [{ v: code, s: 'head' }, ...fill(6, 'head')])],
      [{ v: `In use, damaged and disposed are as on ${today.split('-').reverse().join('-')}`, s: 'note' }, ...Array(LEAD - 1).fill(null),
        ...blocks.flatMap(() => [{ v: 'Consumables', s: 'subhead' }, ...fill(2, 'subhead'), { v: 'Stock Movement', s: 'subhead' }, ...fill(3, 'subhead')])],
      ['Sl. No', 'Cleaning Material', 'Brand', 'Supplier', 'Unit', 'Chemical/ Consumable', 'Tender Year', ...blocks.flatMap(() => parts.map(([head]) => head))].map((v) => ({ v, s: 'head' })),
      ...entries.map(({ heading, item }, i) => {
        if (heading) return headingRow(heading, LEAD + blocks.length * 7);
        const row = FIRST + i;
        const closing = (s, v, style) => ({ f: `${colOf(s, 3)}${row}+${colOf(s, 4)}${row}-${colOf(s, 5)}${row}`, v, s: style });
        return [
          { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.supplier, s: 'text' },
          { v: item.unit, s: 'center' }, { v: item.category, s: 'center' }, { v: item.tender, s: 'center' },
          ...stations.flatMap((station, s) => parts.map(([, value], p) => (p === 6
            ? closing(s, get(station, item).closing, 'total') : { v: value(get(station, item), item), s: 'number' }))),
          ...parts.map(([, value], p) => {
            const v = tidy(sum(stations.map((station) => Number(value(get(station, item), item)) || 0)));
            if (p === 6) return closing(stations.length, v, 'total');
            if (p < 3 && !isConsumable(item)) return { v: '', s: 'number' };
            return { f: `SUM(${stations.map((_, s) => `${colOf(s, p)}${row}`).join(',')})`, v, s: 'number' };
          }),
        ];
      }),
    ],
  };
  const rowOf = new Map(entries.map(({ item }, i) => [item?.id, FIRST + i]));
  const closingStock = {
    name: 'Closing Stock', freeze: 'C3', filter: `A2:${columnName(6 + stations.length)}${entries.length + 2}`,
    columns: [7, 38, 18, 7, 11, ...stations.map(() => 9), 11],
    rows: [
      [{ v: `CLOSING STOCK - ALL STATIONS - ${label}`, s: 'title' }],
      ['Sl. No', 'Cleaning Material', 'Brand', 'Unit', 'Tender Year', ...stations.map(({ code }) => code), 'TOTAL'].map((v) => ({ v, s: 'head' })),
      ...entries.map(({ heading, item }, i) => (heading ? headingRow(heading, 6 + stations.length) : [
        { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.unit, s: 'center' }, { v: item.tender, s: 'center' },
        ...stations.map((station, s) => ({ f: `'Stock Details'!${colOf(s, 6)}${FIRST + i}`, v: get(station, item).closing, s: 'number' })),
        { f: `SUM(F${i + 3}:${columnName(5 + stations.length)}${i + 3})`, v: tidy(sum(stations.map((station) => get(station, item).closing))), s: 'total' },
      ])),
    ],
  };

  // Requests, with the previously taken date and photo link
  const monthRequests = data.requests.filter((row) => inMonth(localDay(row.created_at)))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const approved = monthRequests.filter((row) => ['approved_sc', 'approved_als', 'completed'].includes(row.status));
  const comments = new Map();
  data.approvals.forEach((row) => { if (row.comments) comments.set(row.request_id, [...(comments.get(row.request_id) ?? []), row.comments]); });
  const requests = listSheet(
    'Consumables Request', `REQUESTS FOR NEW CONSUMABLES - ${label} - TOTAL AMOUNT APPROVED: Rs ${sum(approved.map((row) => Number(row.estimated_cost || 0))).toFixed(2)}`,
    ['Sl. No', 'Date', 'Station', 'Requested Cleaning Material - Brand - Supplier (Tender Year)', 'Quantity', 'Rate', 'Amount', 'Last Availed Date', 'Reason', 'Photo of Damaged Item', 'Approval Status', 'Remarks', 'Requested By'],
    [7, 12, 10, 62, 9, 11, 11, 13, 40, 14, 18, 34, 34],
    monthRequests.map((row) => {
      const taken = row.reason?.match(/^\[Previously Taken:\s*([^\]]+)\]\s*/);
      const isLink = /^https:\/\/[^\s"]{1,240}$/.test(row.image_url || '');
      return [
        day(localDay(row.created_at)), { v: codeById.get(row.station_id), s: 'center' }, { v: nameOf(row.item_id), s: 'text' },
        { v: Number(row.quantity), s: 'number' }, { v: Number(row.unit_rate || 0), s: 'money' }, { v: Number(row.estimated_cost || 0), s: 'money' },
        /^\d{4}-\d{2}-\d{2}$/.test(taken?.[1] ?? '') ? day(taken[1]) : { v: taken?.[1] ?? '', s: 'center' },
        { v: (row.reason || '').slice(taken?.[0].length ?? 0), s: 'wrap' },
        isLink ? { f: `HYPERLINK("${row.image_url}","View photo")`, v: 'View photo', s: 'link' } : { v: row.image_url || '', s: 'text' },
        { v: REQUEST_STATUS_LABELS[row.status] ?? row.status, s: 'center' }, { v: (comments.get(row.id) ?? []).join('; '), s: 'wrap' }, { v: person(row), s: 'text' },
      ];
    }), 'No requests were placed in this month.');

  const dateOf = (row) => row.transition_date || localDay(row.created_at);
  const damaged = listSheet(
    'Partially Damaged-Disposed', `PARTIALLY DAMAGED / DISPOSED - ${label}`,
    ['Sl. No', 'Date', 'Station', 'Cleaning Material - Brand - Supplier (Tender Year)', 'Initial Status', 'Current Status', 'Quantity', 'Remarks', 'Entered By'],
    [7, 12, 10, 62, 18, 18, 10, 60, 32],
    data.lifecycle.filter((row) => inMonth(dateOf(row))).sort((a, b) => dateOf(a).localeCompare(dateOf(b))).map((row) => [
      day(dateOf(row)), { v: codeById.get(row.station_id), s: 'center' }, { v: nameOf(row.item_id), s: 'text' },
      { v: LIFECYCLE[row.from_status] ?? row.from_status ?? '', s: 'center' }, { v: LIFECYCLE[row.to_status] ?? row.to_status, s: 'center' },
      { v: Number(row.quantity), s: 'number' }, { v: row.remarks || '', s: 'text' }, { v: person(row), s: 'text' },
    ]), 'No changes were entered in this month.');
  const verifications = listSheet(
    'Stock Verification', `STOCK VERIFICATIONS COMPLETED - ${label}`,
    ['Sl. No', 'Completed On', 'Station', 'Verification', 'Verified By', 'Employee ID'], [7, 14, 10, 16, 28, 16],
    data.verifications.filter((row) => row.verification_month === month).sort((a, b) => a.completed_at.localeCompare(b.completed_at)).map((row) => [
      day(localDay(row.completed_at)), { v: codeById.get(row.station_id), s: 'center' },
      { v: { P1: '1st', P2: '2nd' }[row.verification_period?.split('-').pop()] ?? '', s: 'center' }, { v: row.verifier_name, s: 'text' }, { v: row.emp_id, s: 'center' },
    ]), 'No verification was completed in this month.');

  const checklists = stations.map((station, s) => {
    const present = items.filter((item) => {
      const cell = get(station, item);
      return cell.closing || (isConsumable(item) && (cell.inUse || cell.damaged || cell.disposed));
    });
    const rows = withHeadings(present);
    const from = (p, item, style) => {
      const v = parts[p][1](get(station, item), item);
      return v === '' ? { v, s: style } : { f: `'Stock Details'!${colOf(s, p)}${rowOf.get(item.id)}`, v, s: style };
    };
    return {
      name: station.code, freeze: 'C5', columns: [7, 38, 18, 22, 7, 13, 13, 13, 13, 12, 14, 10, 26],
      rows: [
        [{ v: 'CHECK LIST - 07 : CHEMICALS AND CONSUMABLES', s: 'title' }],
        [{ v: `Station : ${station.code} - ${station.name}`, s: 'bold' }, null, null, null, { v: `Month : ${label}`, s: 'bold' }],
        [],
        ['Sl. No', 'Cleaning Material', 'Brand', 'Supplier', 'Unit', 'Chemical/ Consumable', parts[0][0], parts[1][0], parts[2][0], 'Balance Stock', 'Balance Stock as per Stock Register', 'Verified', 'Remarks'].map((v) => ({ v, s: 'head' })),
        ...rows.map(({ heading, item }) => (heading ? headingRow(heading, 13) : [
          { v: item.no, s: 'center' }, { v: item.name, s: 'text' }, { v: item.brand, s: 'text' }, { v: item.supplier, s: 'text' }, { v: item.unit, s: 'center' }, { v: item.category, s: 'center' },
          from(0, item, 'number'), from(1, item, 'number'), from(2, item, 'number'), from(6, item, 'total'), ...fill(1, 'number'), { v: '☐', s: 'center' }, { v: '', s: 'text' },
        ])),
      ],
    };
  });
  return [received, details, closingStock, requests, damaged, verifications, rateSheet(prepared), ...checklists];
}

/** Totals shown on the page after a download, and used in tests */
export function billTotal(prepared) {
  return sum(prepared.items.filter(isBilled).map((item) => toBillingQty(
    sum(prepared.stations.map((station) => prepared.get(station, item).used)), item.dbUnit, item.nosPerKg) * item.rate));
}
