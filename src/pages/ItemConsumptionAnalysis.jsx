import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, BarChart2, Building2, TrendingUp, X } from 'lucide-react';
import Layout from '../components/layout/Layout';
import { Card, CardHeader } from '../components/ui/Card';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Modal from '../components/ui/Modal';
import Spinner from '../components/ui/Spinner';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { supabase, fetchAll } from '../lib/supabase';
import { throwIfFailed } from '../lib/loadError';
import { ROLES, STATION_ORDER } from '../lib/constants';
import { formatDate, localDate } from '../utils/dateHelpers';
import { getDisplayUnit, toDisplayValue } from '../utils/units';
import { brandAndTender } from '../utils/itemLabel';
import { buildItemConsumption, fyStartOf, monthName, previousMonth } from '../utils/itemConsumption';
import './ItemConsumptionAnalysis.css';

const fyLabel = (startYear) => `FY ${startYear}-${String(startYear + 1).slice(-2)}`;
const HIGH_INCREASE = 25; // percent

/** Change in quantity and percent, always with an arrow or words, not only a colour */
function Change({ change, format }) {
  const { before, now, difference, percent } = change;
  if (difference === 0) return <span className="ic-same">{now === 0 ? '—' : 'Same'}</span>;
  const isUp = difference > 0;
  return (
    <span className={isUp ? 'ic-up' : 'ic-down'}>
      {isUp ? <ArrowUp size={13} aria-label="More" /> : <ArrowDown size={13} aria-label="Less" />}
      {format(Math.abs(difference))} <small>{before === 0 ? 'new' : `${Math.abs(percent).toFixed(0)}%`}</small>
    </span>
  );
}

function MonthChart({ months, values, averages, currentMonth, format, unit }) {
  const max = Math.max(...months.map((month) => Math.max(values[month], averages?.[month] ?? 0)), 0) || 1;
  return (
    <>
      <div className="ic-chart" role="img" aria-label={months.map((month) => `${monthName(month)}: ${format(values[month])} ${unit}`).join(', ')}>
        {months.map((month) => (
          <div className="ic-month" key={month} title={`${monthName(month)}: ${format(values[month])} ${unit}${averages ? `, station average ${format(averages[month])} ${unit}` : ''}`}>
            <div className="ic-plot">
              <div className={`ic-column ${month === currentMonth ? 'is-partial' : ''}`} style={{ height: `${(values[month] / max) * 100}%` }}>
                <span>{format(values[month])}</span>
              </div>
              {averages && <i className="ic-average" style={{ bottom: `${(averages[month] / max) * 100}%` }} />}
            </div>
            <div className="ic-month-name">{monthName(month).slice(0, 3)}{month === currentMonth && <small>so far</small>}</div>
          </div>
        ))}
      </div>
      {averages && (
        <div className="ic-legend">
          <span><b className="ic-key-column" /> This station</span>
          <span><b className="ic-key-average" /> Average of all stations</span>
        </div>
      )}
    </>
  );
}

export default function ItemConsumptionAnalysis() {
  const { itemId } = useParams();
  const origin = useLocation().state; // the Consumption Log month and tab it was opened from
  const { role } = useAuthStore();
  const { selectedStation } = useStationStore();
  const [today] = useState(() => localDate());
  const currentMonth = today.slice(0, 7);

  const [startYear, setStartYear] = useState(fyStartOf(today));
  const [loaded, setLoaded] = useState(null); // { key, item, stations, stock, logs, firstYear }
  const [failed, setFailed] = useState(null); // { key, message }
  const [stationId, setStationId] = useState(null); // null: all stations
  const [chosenMonth, setChosenMonth] = useState('');
  const [sort, setSort] = useState({ by: 'line', descending: false });
  const [opened, setOpened] = useState(null); // { station, month } whose entries are shown

  const ownStationId = role === ROLES.HKS || role === ROLES.SC ? selectedStation?.id : null;
  const readsStock = role === ROLES.ALS || Boolean(ownStationId);
  const key = `${itemId}|${startYear}|${ownStationId}`;

  useEffect(() => {
    let isCurrent = true;
    const load = async () => {
      let logsQuery = supabase.from('consumption_logs')
        .select('id, station_id, quantity_used, consumption_date, shift, remarks')
        .eq('item_id', itemId)
        .gte('consumption_date', `${startYear}-03-01`) // April is compared with March
        .lte('consumption_date', `${startYear + 1}-03-31`);
      if (ownStationId) logsQuery = logsQuery.eq('station_id', ownStationId);
      const [itemRes, stationsRes, stockRes, oldestRes, logsRes] = await Promise.all([
        supabase.from('inventory_items')
          .select('id, name, category, unit, is_active, rate_master:rate_master_id (brand, tender_year, unit_rate, nos_per_kg, supplier)')
          .eq('id', itemId).maybeSingle(),
        supabase.from('stations').select('id, name, code').eq('is_active', true),
        readsStock
          ? supabase.from('station_inventory').select('station_id, current_stock').eq('item_id', itemId)
          : { data: [] },
        supabase.from('consumption_logs').select('consumption_date').eq('item_id', itemId)
          .order('consumption_date', { ascending: true }).limit(1),
        fetchAll(logsQuery),
      ]);
      throwIfFailed(itemRes, stationsRes, stockRes, oldestRes, logsRes);
      if (!itemRes.data) throw new Error('This item is not in the master list.');
      if (!isCurrent) return;
      setLoaded({
        key, item: itemRes.data, stock: stockRes.data, logs: logsRes.data,
        stations: stationsRes.data
          .filter((station) => STATION_ORDER.includes(station.code) && (!ownStationId || station.id === ownStationId))
          .sort((a, b) => STATION_ORDER.indexOf(a.code) - STATION_ORDER.indexOf(b.code)),
        firstYear: oldestRes.data[0] ? fyStartOf(oldestRes.data[0].consumption_date) : startYear,
      });
      setFailed(null);
    };
    load().catch((err) => { if (isCurrent) setFailed({ key, message: err.message }); });
    return () => { isCurrent = false; };
  }, [itemId, startYear, ownStationId, readsStock, key]);

  const isLoading = loaded?.key !== key && failed?.key !== key;
  const error = failed?.key === key ? failed.message : '';
  const item = loaded?.item;
  const data = useMemo(
    () => (loaded?.key === key ? buildItemConsumption({ ...loaded, startYear, currentMonth }) : null),
    [loaded, key, startYear, currentMonth],
  );

  const unit = getDisplayUnit(item?.unit);
  const format = (value) => value.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: unit === 'Nos' ? 0 : 2 });

  const years = [];
  for (let year = fyStartOf(today); year >= Math.min(loaded?.firstYear ?? startYear, startYear); year -= 1) years.push(year);

  // The last completed month, unless another one was chosen
  const compareMonth = data?.months.includes(chosenMonth) ? chosenMonth : data?.completed.at(-1) ?? data?.months.at(-1);

  const back = origin?.from === 'consumption'
    ? { to: '/stock-movement', state: { month: origin.month, tab: origin.tab }, label: 'Consumption Log' }
    : { to: '/inventory', label: 'Inventory' };

  const renderBody = () => {
    if (error) return <Alert variant="danger"><strong>The item could not be loaded.</strong> {error}</Alert>;
    if (isLoading) return <div style={{ padding: 'var(--space-12)', textAlign: 'center' }}><Spinner size="lg" /></div>;
    if (data.months.length === 0) {
      return (
        <Card>
          <EmptyState icon={<BarChart2 size={28} />} title={`No consumption in ${fyLabel(startYear)}`}
            description={data.all.stock ? `Stock now: ${format(data.all.stock)} ${unit}.` : 'No station has logged this item in this financial year.'} />
        </Card>
      );
    }

    const { months, rows, all, changeOf, entriesOf } = data;
    const selected = rows.find((row) => row.station.id === stationId);
    const shown = selected ?? all;
    const averages = selected && rows.length > 1
      ? Object.fromEntries(months.map((month) => [month, all.values[month] / rows.length])) : null;
    const overall = changeOf(compareMonth);
    const changes = new Map(rows.map((row) => [row.station.id, changeOf(compareMonth, row.station.id)]));
    const unused = rows.filter((row) => row.total === 0).length;
    const isPartial = compareMonth === currentMonth;

    const increases = rows.map((row) => ({ ...row, change: changes.get(row.station.id) }))
      .filter((row) => row.change.difference > 0)
      .sort((a, b) => b.change.difference - a.change.difference);
    const high = increases.filter(({ change }) => change.percent === null || change.percent >= HIGH_INCREASE).length;

    const highest = Math.max(...rows.flatMap((row) => months.map((month) => row.values[month])), 0);
    const shade = (value) => (value > 0 ? { background: `color-mix(in srgb, var(--color-primary-300) ${Math.round((value / highest) * 55)}%, transparent)` } : undefined);

    const sortValue = {
      line: (row) => rows.indexOf(row), total: (row) => row.total, stock: (row) => row.stock,
      change: (row) => changes.get(row.station.id).difference,
      ...Object.fromEntries(months.map((month) => [month, (row) => row.values[month]])),
    }[sort.by] ?? ((row) => rows.indexOf(row));
    const sortedRows = [...rows].sort((a, b) => (sort.descending ? -1 : 1) * (sortValue(a) - sortValue(b)) || rows.indexOf(a) - rows.indexOf(b));
    const heading = (by, label) => {
      const isSorted = sort.by === by;
      return (
        <th key={by} className={by === 'line' ? '' : 'is-num'} aria-sort={isSorted ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
          <button type="button" onClick={() => setSort({ by, descending: isSorted ? !sort.descending : by !== 'line' })}>
            {label}{isSorted && by !== 'line' && (sort.descending ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
          </button>
        </th>
      );
    };

    const figures = [
      { label: `Consumed, ${fyLabel(startYear)}`, value: `${format(all.total)} ${unit}`, note: `From ${monthName(months[0])}`, main: true },
      { label: 'Amount with GST', value: `₹${Math.round(data.amount).toLocaleString('en-IN')}`, note: 'At the present rate' },
      { label: 'Average in a month', value: all.average === null ? '—' : `${format(all.average)} ${unit}`, note: 'Completed months' },
      { label: isPartial ? `${monthName(compareMonth)}, so far` : monthName(compareMonth), value: `${format(overall.now)} ${unit}`, note: <><Change change={overall} format={format} /> from {monthName(previousMonth(compareMonth)).slice(0, 3)}</> },
      ...(all.stock === null ? [] : [{
        label: rows.length > 1 ? 'Stock now, all stations' : 'Stock now', value: `${format(all.stock)} ${unit}`,
        note: all.average > 0 ? `Enough for about ${(all.stock / all.average).toFixed(1)} months` : '',
      }]),
      ...(rows.length > 1 ? [{ label: 'Stations using it', value: `${rows.length - unused} of ${rows.length}`, note: unused ? `${unused} with no consumption` : 'All stations' }] : []),
    ];

    return (
      <div className="ic-page">
        <div className="ic-figures">
          {figures.map(({ label, value, note, main }) => (
            <div key={label} className={main ? 'is-main' : ''}><span>{label}</span><strong>{value}</strong><small>{note}</small></div>
          ))}
        </div>

        <div className={`ic-top ${rows.length > 1 ? '' : 'is-single'}`}>
          <Card>
            <CardHeader icon={<BarChart2 size={18} />}
              title={`${selected ? `${selected.station.name} (${selected.station.code})` : rows.length > 1 ? 'All stations' : rows[0].station.name}, month by month (${unit})`}
              actions={selected && <Button variant="outline" size="sm" onClick={() => setStationId(null)}><X size={13} /> Show all stations</Button>} />
            <MonthChart months={months} values={shown.values} averages={averages} currentMonth={currentMonth} format={format} unit={unit} />
          </Card>

          {rows.length > 1 && (
            <Card>
              <CardHeader icon={<TrendingUp size={18} />} title="Biggest increases" />
              <div className="ic-increases">
                <p>
                  {monthName(compareMonth)}{isPartial ? ' (so far)' : ''} compared with {monthName(previousMonth(compareMonth))}.{' '}
                  {increases.length > 0 && <strong>{high} {high === 1 ? 'station' : 'stations'} used at least {HIGH_INCREASE}% more.</strong>}
                </p>
                {increases.length === 0 && <p>No station used more than the month before.</p>}
                <ul>
                  {increases.slice(0, 5).map(({ station, change }) => (
                    <li key={station.id}>
                      <button type="button" onClick={() => setStationId(station.id)}>{station.name}</button>
                      <span>{format(change.before)} → {format(change.now)}</span>
                      <Change change={change} format={format} />
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader icon={<Building2 size={18} />} title={`Station-wise consumption (${unit})`}
            actions={(
              <label className="ic-compare">Compare month
                <select className="form-control" value={compareMonth} onChange={(e) => setChosenMonth(e.target.value)}>
                  {[...months].reverse().map((month) => <option key={month} value={month}>{monthName(month)}{month === currentMonth ? ' (so far)' : ''}</option>)}
                </select>
              </label>
            )} />
          <p className="ic-hint">Click a station to see its chart. Click a figure to see its daily entries. Darker means more.</p>
          <div className="ic-table-wrap">
            <table className="ic-table">
              <thead>
                <tr>
                  {heading('line', 'Station')}
                  {months.map((month) => heading(month, month === currentMonth ? `${monthName(month).slice(0, 3)} so far` : monthName(month).slice(0, 3)))}
                  {heading('total', 'Total')}
                  {heading('change', `${monthName(compareMonth).slice(0, 3)} change`)}
                  {all.stock !== null && heading('stock', 'Stock now')}
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => (
                  <tr key={row.station.id} className={row.station.id === stationId ? 'is-selected' : ''}>
                    <th scope="row">
                      <button type="button" aria-pressed={row.station.id === stationId} onClick={() => setStationId(row.station.id === stationId ? null : row.station.id)}>
                        {row.station.name} <small>{row.station.code}</small>
                      </button>
                    </th>
                    {months.map((month) => (
                      <td key={month} className="is-num" style={shade(row.values[month])}>
                        {row.values[month] > 0
                          ? <button type="button" aria-label={`${row.station.name}, ${monthName(month)}: ${format(row.values[month])} ${unit}. Show entries`} onClick={() => setOpened({ station: row.station, month })}>{format(row.values[month])}</button>
                          : <span className="ic-same">0</span>}
                      </td>
                    ))}
                    <td className="is-num"><strong>{format(row.total)}</strong></td>
                    <td className="is-num"><Change change={changes.get(row.station.id)} format={format} /></td>
                    {all.stock !== null && <td className="is-num">{format(row.stock)}</td>}
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 && (
                <tfoot>
                  <tr>
                    <th scope="row">All stations</th>
                    {months.map((month) => <td key={month} className="is-num">{format(all.values[month])}</td>)}
                    <td className="is-num">{format(all.total)}</td>
                    <td className="is-num"><Change change={overall} format={format} /></td>
                    {all.stock !== null && <td className="is-num">{format(all.stock)}</td>}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </Card>

        <Modal isOpen={Boolean(opened)} onClose={() => setOpened(null)} size="md"
          title={opened ? `${opened.station.name}, ${monthName(opened.month)}` : ''} subtitle={`${item.name} | ${brandAndTender(item.rate_master)}`}>
          {opened && (() => {
            const entries = entriesOf(opened.station.id, opened.month);
            return (
              <table className="ic-table ic-entries">
                <thead><tr><th>Date</th><th>Shift</th><th className="is-num">Quantity ({unit})</th><th>Remarks</th></tr></thead>
                <tbody>
                  {entries.map((log) => (
                    <tr key={log.id}>
                      <td>{formatDate(log.consumption_date)}</td><td>{log.shift || '—'}</td>
                      <td className="is-num">{format(toDisplayValue(log.quantity_used, item.unit))}</td><td>{log.remarks || '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</td>
                    <td className="is-num">{format(rows.find((row) => row.station.id === opened.station.id).values[opened.month])}</td><td />
                  </tr>
                </tfoot>
              </table>
            );
          })()}
        </Modal>
      </div>
    );
  };

  return (
    <Layout
      title={item?.name ?? 'Item Consumption'}
      subtitle={item && [
        brandAndTender(item.rate_master), item.rate_master?.supplier && `Supplier: ${item.rate_master.supplier}`,
        item.rate_master?.unit_rate && `Rate: ₹${Number(item.rate_master.unit_rate).toFixed(2)}${item.rate_master.nos_per_kg ? ' per Kg' : ''}`, item.category,
        item.is_active === false && 'Inactive item',
      ].filter(Boolean).join(' | ')}
      actions={(
        <div>
          <select className="ic-banner-control" aria-label="Financial year" value={startYear} onChange={(e) => setStartYear(Number(e.target.value))}>
            {years.map((year) => <option key={year} value={year}>{fyLabel(year)}</option>)}
          </select>
          <Link className="ic-banner-control" to={back.to} state={back.state}><ArrowLeft size={16} /> {back.label}</Link>
        </div>
      )}
    >
      {renderBody()}
    </Layout>
  );
}
