import { toBillingQty, toDisplayValue } from './units';

const PORTAL_START = '2026-07'; // earlier entries are only a few, so averages start here
const sum = (values) => values.reduce((total, value) => total + value, 0);
const tidy = (value) => Math.round(value * 1e6) / 1e6; // 0.1 + 0.2 = 0.30000000000000004
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-11' -> 'Nov 2026' */
export const monthName = (month) => `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

export const previousMonth = (month) => {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
};

/** Start year of the financial year (April to March) a date is in */
export const fyStartOf = (date) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);

/** Same rule as the monthly bill: stock sent to another station or the Depot is not consumption */
export const isTransferOut = (log) => /^(Inter-Station|Depot) Transfer Out/.test(log.remarks || '');

/**
 * Consumption of one item by station and month, in display units (Ltr, Kg, Nos).
 * @param {Array} logs - entries of the financial year and of the March before it
 * @param {Array} stock - station_inventory rows, empty when the login cannot read them
 */
export function buildItemConsumption({ item, stations, logs, stock, startYear, currentMonth }) {
  const unit = item.unit || 'Nos';
  const used = logs.filter((log) => !isTransferOut(log));
  const raw = new Map();
  used.forEach((log) => {
    const key = `${log.station_id}|${log.consumption_date.slice(0, 7)}`;
    raw.set(key, (raw.get(key) || 0) + Number(log.quantity_used));
  });
  const ids = new Set(stations.map((station) => station.id));
  const ofYear = used.filter((log) => ids.has(log.station_id) && log.consumption_date >= `${startYear}-04`);

  // From the first month with an entry to this month
  const firstMonth = ofYear.reduce((first, log) => (log.consumption_date.slice(0, 7) < first ? log.consumption_date.slice(0, 7) : first), '9999-99');
  const months = Array.from({ length: 12 }, (_, i) => (i < 9 ? `${startYear}-${String(i + 4).padStart(2, '0')}` : `${startYear + 1}-0${i - 8}`))
    .filter((month) => month >= firstMonth && month <= currentMonth);
  const completed = months.filter((month) => month < currentMonth && month >= PORTAL_START);

  const stockById = new Map(stock.map((row) => [row.station_id, Number(row.current_stock)]));
  const valueOf = (stationId, month) => tidy(toDisplayValue(raw.get(`${stationId}|${month}`) || 0, unit));
  const rows = stations.map((station) => {
    const values = Object.fromEntries(months.map((month) => [month, valueOf(station.id, month)]));
    return {
      station, values,
      total: tidy(sum(Object.values(values))),
      average: completed.length ? tidy(sum(completed.map((month) => values[month])) / completed.length) : null,
      stock: stock.length ? tidy(toDisplayValue(stockById.get(station.id) || 0, unit)) : null,
    };
  });
  const all = {
    values: Object.fromEntries(months.map((month) => [month, tidy(sum(rows.map((row) => row.values[month])))])),
    total: tidy(sum(rows.map((row) => row.total))),
    average: completed.length ? tidy(sum(rows.map((row) => row.average))) : null,
    stock: stock.length ? tidy(sum(rows.map((row) => row.stock))) : null,
  };

  const rate = Number(item.rate_master?.unit_rate || 0);
  const amount = toBillingQty(sum(ofYear.map((log) => Number(log.quantity_used))), unit, item.rate_master?.nos_per_kg) * rate;

  /** Change from the month before, for one station or (without an id) all of them */
  const changeOf = (month, stationId) => {
    const at = (key) => (stationId ? valueOf(stationId, key) : tidy(sum(stations.map((station) => valueOf(station.id, key)))));
    const before = at(previousMonth(month));
    const now = at(month);
    return { before, now, difference: tidy(now - before), percent: before > 0 ? ((now - before) / before) * 100 : null };
  };
  const entriesOf = (stationId, month) => used
    .filter((log) => log.station_id === stationId && log.consumption_date.startsWith(month))
    .sort((a, b) => a.consumption_date.localeCompare(b.consumption_date));

  return { months, completed, rows, all, amount, changeOf, entriesOf };
}
