import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toDisplayValue, getDisplayUnit, toBillingQty } from '../utils/units';
import {
  Package, PackagePlus, PackageX, TrendingDown, ClipboardList, ClipboardCheck, CheckCircle2, ChevronRight,
  AlertTriangle, ArrowLeftRight, IndianRupee, CheckSquare, Clock, TrainFront, TrendingUp,
} from 'lucide-react';
import Layout from '../components/layout/Layout';
import { Card, CardHeader, CardBody } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import ItemName from '../components/ui/ItemName';
import { Badge } from '../components/ui/Badge';
import Spinner from '../components/ui/Spinner';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { useInventory, fetchUnusedItemIds } from '../hooks/useInventory';
import { supabase, fetchAll } from '../lib/supabase';
import { ROLES, ALS_GROUPS, STATION_ORDER } from '../lib/constants';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import { getVerificationPeriodInfo, formatDate, localDate } from '../utils/dateHelpers';
import { showLoadError, throwIfFailed } from '../lib/loadError';
import Alert from '../components/ui/Alert';

const formatRupees = (value) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Summary figure with its icon; a link when there is a page behind it
function StatTile({ icon, tone, label, value, note, to }) {
  const content = (
    <>
      <span className={`stat-icon ${tone}`}>{icon}</span>
      <span className="stat-text">
        <span className="stat-label">{label}</span>
        <span className="stat-value">{value}</span>
        <span className="stat-note">{note}</span>
      </span>
    </>
  );
  return to
    ? <Link to={to} className="stat-tile">{content}<ChevronRight size={18} className="stat-arrow" /></Link>
    : <div className="stat-tile">{content}</div>;
}

// ─── Station Dashboard (HKS / SC) ────────────────────────────────────────────
function StationDashboard({ station }) {
  const { inventory, fetchInventory, getLowStockItems, isLoading } = useInventory(station?.id);
  const [stats, setStats] = useState({ receivedCount: 0, consumedCount: 0, zeroStockCount: 0, pendingRequests: 0, recentTx: [] });
  const [loadingStats, setLoadingStats] = useState(true);
  const [isPeriodVerified, setIsPeriodVerified] = useState(false);

  useEffect(() => {
    if (!station?.id) return;
    fetchInventory(station.id);
    loadStats(station.id);
    checkVerificationStatus(station.id);
  }, [station?.id]); // eslint-disable-line

  const checkVerificationStatus = async (sid) => {
    const periodInfo = getVerificationPeriodInfo(new Date());
    if (!periodInfo.isVerificationDay) {
      setIsPeriodVerified(false);
      return;
    }
    try {
      const { data, error } = await supabase
        .from('stock_verifications')
        .select('id')
        .eq('station_id', sid)
        .eq('verification_period', periodInfo.period)
        .limit(1);
      if (!error && data && data.length > 0) {
        setIsPeriodVerified(true);
      } else {
        setIsPeriodVerified(false);
      }
    } catch (err) {
      console.error('Verification check error:', err);
    }
  };

  const loadStats = async (sid) => {
    setLoadingStats(true);
    try {
      const now = new Date();
      const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

      const [received, consumedRes, requests, recentStock, recentConsumption, zeroStock, unusedIds] = await Promise.all([
        supabase.from('stock_received').select('id', { count: 'exact', head: true })
          .eq('station_id', sid).gte('received_date', monthStart)
          .or('supplier.neq.Opening Stock Initialization,supplier.is.null'),
        supabase.from('consumption_logs').select('remarks')
          .eq('station_id', sid).gte('consumption_date', monthStart),
        supabase.from('consumable_requests').select('id', { count: 'exact', head: true })
          .eq('station_id', sid).in('status', ['pending', 'forwarded_sc', 'forwarded_als']),
        supabase.from('stock_received').select('id, quantity, received_date, created_at, inventory_items(name,unit,rate_master(brand,tender_year))')
          .eq('station_id', sid).order('received_date', { ascending: false }).order('created_at', { ascending: false }).limit(10)
          .or('supplier.neq.Opening Stock Initialization,supplier.is.null'),
        supabase.from('consumption_logs').select('id, quantity_used, consumption_date, created_at, inventory_items(name,unit,rate_master(brand,tender_year))')
          .eq('station_id', sid).order('consumption_date', { ascending: false }).order('created_at', { ascending: false }).limit(10),
        supabase.from('station_inventory').select('item_id').eq('station_id', sid).lte('current_stock', 0),
        fetchUnusedItemIds(),
      ]);
      throwIfFailed(received, consumedRes, requests, recentStock, recentConsumption, zeroStock);

      // Transfers out are not consumption
      const consumedCount = (consumedRes.data ?? []).filter(r =>
        !r.remarks?.startsWith('Inter-Station Transfer Out') && !r.remarks?.startsWith('Depot Transfer Out')
      ).length;

      // Merge and sort recent transactions by date then created_at
      const txs = [
        ...(recentStock.data ?? []).map((r) => {
          const dbUnit = r.inventory_items?.unit ?? 'Nos';
          const dispUnit = getDisplayUnit(dbUnit);
          const dispVal = toDisplayValue(r.quantity, dbUnit);
          const qty = dispUnit === 'Nos' ? Math.round(dispVal) : dispVal.toFixed(2);
          return {
            id: r.id, type: 'in', item: r.inventory_items?.name, source: r.inventory_items?.rate_master,
            qty: `+${qty} ${dispUnit}`,
            date: r.received_date, time: r.created_at,
          };
        }),
        ...(recentConsumption.data ?? []).map((r) => {
          const dbUnit = r.inventory_items?.unit ?? 'Nos';
          const dispUnit = getDisplayUnit(dbUnit);
          const dispVal = toDisplayValue(r.quantity_used, dbUnit);
          const qty = dispUnit === 'Nos' ? Math.round(dispVal) : dispVal.toFixed(2);
          return {
            id: r.id, type: 'out', item: r.inventory_items?.name, source: r.inventory_items?.rate_master,
            qty: `−${qty} ${dispUnit}`,
            date: r.consumption_date, time: r.created_at,
          };
        }),
      ].sort((a, b) => {
        const dateDiff = new Date(b.date) - new Date(a.date);
        return dateDiff !== 0 ? dateDiff : new Date(b.time) - new Date(a.time);
      }).slice(0, 10);

      setStats({
        receivedCount: received.count ?? 0,
        consumedCount,
        zeroStockCount: zeroStock.data.filter((r) => !unusedIds.has(r.item_id)).length,
        pendingRequests: requests.count ?? 0,
        recentTx: txs,
      });
    } catch (err) {
      console.error('Dashboard stats error:', err);
      showLoadError();
    } finally {
      setLoadingStats(false);
    }
  };

  // Low stock rule is unchanged; items already at zero are counted separately
  const runningLow = getLowStockItems(inventory).filter((row) => Number(row.current_stock) > 0);

  const formatQty = (value, dbUnit) => {
    const unit = getDisplayUnit(dbUnit ?? 'Nos');
    const qty = toDisplayValue(value ?? 0, dbUnit ?? 'Nos');
    return unit === 'Nos' ? `${Math.round(qty)} Nos` : `${qty.toFixed(2)} ${unit}`;
  };

  const { role } = useAuthStore();
  const isSC = role === ROLES.SC;
  
  const periodInfo = getVerificationPeriodInfo(new Date());
  const showVerificationReminder = isSC && periodInfo.isVerificationDay && !isPeriodVerified;

  const lowColumns = [
    {
      key: 'item_name', label: 'Item', sortable: true,
      render: (v, r) => <ItemName name={v} source={r} />,
    },
    { key: 'current_stock', label: 'In stock', render: (v, r) => <strong className="qty-low">{formatQty(v, r.unit)}</strong> },
    { key: 'min_stock_level', label: 'Minimum', render: (v, r) => formatQty(v, r.unit) },
    {
      key: 'level', label: 'Level', width: 120,
      render: (_, r) => <div className="level-bar"><span style={{ width: `${Math.min(100, (Number(r.current_stock) / Number(r.min_stock_level)) * 100)}%` }} /></div>,
    },
  ];

  const txColumns = [
    { key: 'item', label: 'Item', sortable: true, render: (v, r) => <ItemName name={v} source={r.source} /> },
    { key: 'type', label: 'Type', render: (v) => <Badge variant={v === 'in' ? 'success' : 'warning'}>{v === 'in' ? 'Received' : 'Out'}</Badge> },
    { key: 'qty', label: 'Quantity', render: (v, r) => <span className={r.type === 'in' ? 'qty-in' : ''}>{v}</span> },
    { key: 'date', label: 'Date', render: (v) => formatDate(v) },
  ];

  return (
    <>
      {showVerificationReminder && (
        <Alert variant="warning">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <div>
              <strong>Action Required:</strong> Today is the scheduled day for Stock Verification. Please generate the checklist and verify physical stock.
            </div>
            <Button variant="primary" onClick={() => window.open('/stock-verification', '_blank')}>
              Start Verification
            </Button>
          </div>
        </Alert>
      )}

      <div className="stat-grid">
        <StatTile to="/inventory" tone="amber" icon={<AlertTriangle size={22} />} label="Running low"
          value={isLoading ? '…' : runningLow.length} note="At or below minimum" />
        <StatTile to="/inventory" tone="red" icon={<PackageX size={22} />} label="Out of stock"
          value={loadingStats ? '…' : stats.zeroStockCount} note="Items with no stock left" />
        <StatTile to="/requests" tone="blue" icon={<ClipboardList size={22} />} label="Pending requests"
          value={loadingStats ? '…' : stats.pendingRequests} note="Waiting for approval" />
        <StatTile tone="teal" icon={<ArrowLeftRight size={22} />} label="Entries this month"
          value={loadingStats ? '…' : stats.consumedCount + stats.receivedCount}
          note={loadingStats ? '' : `${stats.consumedCount} consumption, ${stats.receivedCount} received`} />
      </div>

      <div className="home-tables">
        <Card>
          <CardHeader title="Running low" icon={<AlertTriangle size={18} />}>
            <Link to="/inventory" className="card-link">Open inventory<ChevronRight size={15} /></Link>
          </CardHeader>
          <DataTable columns={lowColumns} data={runningLow} rowKey="item_id" isLoading={isLoading} maxHeight="none"
            emptyTitle="Nothing is running low" emptyDesc="Items in stock are above their minimum level." emptyIcon={<CheckCircle2 size={28} />} />
        </Card>
        <Card>
          <CardHeader title="Recent transactions" icon={<Clock size={18} />}>
            {isSC && <Link to="/stock-movement" className="card-link">Open log<ChevronRight size={15} /></Link>}
          </CardHeader>
          <DataTable columns={txColumns} data={stats.recentTx} isLoading={loadingStats} maxHeight="none"
            emptyTitle="No transactions yet" emptyDesc="Stock received and consumption entries will appear here." />
        </Card>
      </div>
    </>
  );
}

// ─── ALS Dashboard ────────────────────────────────────────────────────────────
function ALSDashboard() {
  const { role } = useAuthStore();
  const { alsGroupFilter } = useStationStore();
  const [stations, setStations] = useState([]);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  
  const [verificationsMonth, setVerificationsMonth] = useState(localDate().slice(0, 7)); // YYYY-MM
  const [verifications, setVerifications] = useState([]);
  const [loadingVerifications, setLoadingVerifications] = useState(true);

  useEffect(() => {
    loadALSData();
  }, [alsGroupFilter]);

  useEffect(() => {
    loadVerifications();
  }, [verificationsMonth, alsGroupFilter]);

  const loadVerifications = async () => {
    setLoadingVerifications(true);
    try {
      const allowedStations = ALS_GROUPS[alsGroupFilter];
      const { data, error } = await supabase
        .from('stock_verifications')
        .select('*, stations(code)')
        .eq('verification_month', verificationsMonth)
        .order('completed_at', { ascending: false });

      if (error) throw error;
      if (data) {
        let finalData = data;
        if (allowedStations) {
          finalData = finalData.filter(v => allowedStations.includes(v.stations?.code));
        }
        
        // Deduplicate by station and period (keep the latest, which is first since it's ordered by completed_at desc)
        const seen = new Set();
        finalData = finalData.filter(v => {
          const key = `${v.station_id}-${v.verification_period}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        setVerifications(finalData.map(v => ({
          id: v.id,
          station: v.stations?.code || '-',
          verifier: v.verifier_name,
          empId: v.emp_id,
          period: v.verification_period.split('-').pop(),
          date: formatDate(v.completed_at),
          time: new Date(v.completed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        })));
      }
    } catch (err) {
      console.error('Verifications fetch error:', err);
      showLoadError();
    } finally {
      setLoadingVerifications(false);
    }
  };

  const loadALSData = async () => {
    setIsLoading(true);
    try {
      const allowedStations = ALS_GROUPS[alsGroupFilter];

      // 1. Fetch all stations and filter
      const { data: stationsData, error: stErr } = await supabase
        .from('stations')
        .select('id, code, name')
        .eq('is_active', true)
        .order('code');

      if (stErr) throw stErr;

      // Fetch global consumption for the current month to show spend on station cards
      const now = new Date();
      const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      
      const allLogsQuery = supabase
        .from('consumption_logs')
        .select('station_id, quantity_used, remarks, inventory_items(unit, rate_master(unit_rate, nos_per_kg, tender_year))')
        .gte('consumption_date', monthStart);
        
      const { data: allLogs, error: logsErr } = await fetchAll(allLogsQuery);
      if (logsErr) throw logsErr;

      const spendByStation = {};
      if (allLogs) {
        allLogs.forEach(r => {
           if (r.remarks?.startsWith('Inter-Station Transfer Out') || r.remarks?.startsWith('Depot Transfer Out')) {
             return;
           }
           // Apply tender_year filter to match Approvals logic
           const tYearStr = r.inventory_items?.rate_master?.tender_year || '';
           if (tYearStr.toLowerCase().includes('before 2024')) return;
           const startYear = parseInt(tYearStr.split('-')[0]) || 0;
           if (startYear > 0 && startYear < 2024) return;
           
           const rate = r.inventory_items?.rate_master?.unit_rate || 0;
           const nosPerKg = r.inventory_items?.rate_master?.nos_per_kg || null;
           const cost = toBillingQty(r.quantity_used, r.inventory_items?.unit, nosPerKg) * rate;
           
           spendByStation[r.station_id] = (spendByStation[r.station_id] || 0) + cost;
        });
      }

      const filteredStations = stationsData
        .filter((s) => !allowedStations || allowedStations.includes(s.code))
        .map(s => ({ ...s, monthlySpend: spendByStation[s.id] || 0 }))
        .sort((a, b) => {
          const indexA = STATION_ORDER.indexOf(a.code);
          const indexB = STATION_ORDER.indexOf(b.code);
          return (indexA === -1 ? 999 : indexA) - (indexB === -1 ? 999 : indexB);
        });

      const stationIds = filteredStations.map((s) => s.id);

      // 2. Fetch pending approvals for those stations
      let query = supabase.from('consumable_requests')
        .select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'forwarded_sc', 'forwarded_als']);

      if (allowedStations && stationIds.length > 0) {
        query = query.in('station_id', stationIds);
      } else if (allowedStations && stationIds.length === 0) {
        // If filter is applied but no stations found, force 0 results
        query = query.eq('id', '00000000-0000-0000-0000-000000000000'); 
      }
      
      const pendingRes = await query;
      throwIfFailed(pendingRes);

      setStations(filteredStations);
      setPendingApprovals(pendingRes.count ?? 0);
    } catch (err) {
      console.error('ALS dashboard error:', err);
      showLoadError();
    } finally {
      setIsLoading(false);
    }
  };

  // Station Detail Modal State
  const [selectedStationDetail, setSelectedStationDetail] = useState(null);
  const [modalTab, setModalTab] = useState('stock'); // 'stock' or 'consumption'
  const [modalMonth, setModalMonth] = useState(localDate().slice(0, 7)); // YYYY-MM
  const [stationStock, setStationStock] = useState([]);
  const [stationConsumption, setStationConsumption] = useState([]);
  const [isModalLoading, setIsModalLoading] = useState(false);

  useEffect(() => {
    if (selectedStationDetail) {
      loadStationDetails();
    }
  }, [selectedStationDetail, modalMonth, modalTab]); // eslint-disable-line

  const loadStationDetails = async () => {
    if (!selectedStationDetail) return;
    setIsModalLoading(true);
    try {
      const [yearStr, monthStr] = modalMonth.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const startDate = `${yearStr}-${monthStr}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`; // Last day of month

      if (modalTab === 'stock') {
        const { data, error } = await supabase
          .from('v_station_inventory_summary')
          .select('*')
          .eq('station_id', selectedStationDetail.id);
        if (error) throw error;
        setStationStock(data ?? []);
      } else {
        const { data, error } = await supabase
          .from('consumption_logs')
          .select('*, inventory_items(name, unit, rate_master(unit_rate, nos_per_kg, brand, tender_year))')
          .eq('station_id', selectedStationDetail.id)
          .gte('consumption_date', startDate)
          .lte('consumption_date', endDate);
        if (error) throw error;
        setStationConsumption(data ?? []);
      }
    } catch (err) {
      console.error('Modal fetch error:', err);
      showLoadError();
    } finally {
      setIsModalLoading(false);
    }
  };

  const verifiedCodes = verifications.map((v) => v.station);
  const unverifiedStations = stations.filter((s) => !verifiedCodes.includes(s.code));
  const totalSpend = stations.reduce((sum, s) => sum + s.monthlySpend, 0);
  const topStation = stations.reduce((top, s) => (s.monthlySpend > (top?.monthlySpend ?? 0) ? s : top), null);
  const monthLabel = verificationsMonth
    ? new Date(`${verificationsMonth}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'no month selected';
  // One row of the line for each ALS group
  const lineSections = Object.entries(ALS_GROUPS)
    .filter(([, codes]) => codes)
    .map(([name, codes]) => ({ name, stations: stations.filter((s) => codes.includes(s.code)) }))
    .filter((section) => section.stations.length > 0);

  return (
    <>
      <div className="stat-grid">
        <StatTile tone="teal" icon={<IndianRupee size={22} />} label="Spend this month"
          value={isLoading ? '…' : formatRupees(totalSpend)} note={alsGroupFilter === 'ALL STATIONS' || role !== ROLES.ALS ? 'All stations' : alsGroupFilter} />
        <StatTile to="/approvals" tone="amber" icon={<CheckSquare size={22} />} label="Pending approvals"
          value={isLoading ? '…' : pendingApprovals} note="Waiting for action" />
        <StatTile tone="blue" icon={<ClipboardCheck size={22} />} label="Stations verified"
          value={isLoading || loadingVerifications ? '…' : `${stations.length - unverifiedStations.length} of ${stations.length}`} note={monthLabel} />
        <StatTile tone="lime" icon={<TrendingUp size={22} />} label="Highest spend"
          value={isLoading || !topStation ? '…' : topStation.code} note={topStation ? formatRupees(topStation.monthlySpend) : ''} />
      </div>

      <div className="als-home">
        <Card>
          <CardHeader title="Station spend this month" icon={<TrainFront size={18} />}>
            <span className="card-hint">Select a station for its stock and consumption</span>
          </CardHeader>
          {isLoading ? <div className="home-loading"><Spinner size="lg" /></div> : (
            <div className="line-map">
              {lineSections.map((section) => (
                <div key={section.name} className="line-section">
                  <div className="line-head">
                    <span>{section.name}</span>
                    <strong>{formatRupees(section.stations.reduce((sum, s) => sum + s.monthlySpend, 0))}</strong>
                  </div>
                  <div className="line-stops">
                    {section.stations.map((s) => (
                      <button key={s.id} type="button" className="line-stop" onClick={() => setSelectedStationDetail(s)} aria-label={`View details of ${s.name}`}>
                        <span className="line-stop-code">{s.code}</span>
                        <span className="line-stop-name">{s.name}</span>
                        <span className="line-stop-spend">{formatRupees(s.monthlySpend)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <div className="als-side">
          <Card>
            <CardHeader title="Stock verification" icon={<ClipboardCheck size={18} />}>
              <input type="month" className="form-control month-compact" aria-label="Verification month"
                value={verificationsMonth} onChange={(e) => setVerificationsMonth(e.target.value)} />
            </CardHeader>
            {isLoading || loadingVerifications ? <div className="home-loading"><Spinner size="lg" /></div> : (
              <CardBody>
                <p className="verify-count"><strong>{stations.length - unverifiedStations.length}</strong> of {stations.length} stations verified</p>
                <div className="verify-track"><span style={{ width: `${stations.length ? ((stations.length - unverifiedStations.length) / stations.length) * 100 : 0}%` }} /></div>
                {unverifiedStations.length > 0 ? (
                  <>
                    <p className="verify-pending">Not yet verified</p>
                    <div className="verify-chips">
                      {unverifiedStations.map((s) => <span key={s.id} title={s.name}>{s.code}</span>)}
                    </div>
                  </>
                ) : stations.length > 0 && (
                  <p className="verify-done"><CheckCircle2 size={14} /> All stations are verified.</p>
                )}
                {role === ROLES.ALS && <Link to="/verification-history" className="verify-link">View reports<ChevronRight size={14} /></Link>}
              </CardBody>
            )}
          </Card>
        </div>
      </div>

      {/* HKTL has no Verification History page, so the list stays here */}
      {role === ROLES.HKTL && (
        <Card>
          <CardHeader title="Completed verifications" icon={<ClipboardCheck size={18} />} />
          <DataTable
            columns={[
              { key: 'station', label: 'Station' },
              { key: 'period', label: 'Period' },
              { key: 'verifier', label: 'Completed By' },
              { key: 'empId', label: 'Emp ID' },
              { key: 'date', label: 'Date' },
              { key: 'time', label: 'Time' },
            ]}
            data={verifications}
            isLoading={loadingVerifications}
            emptyTitle="No verifications found"
            emptyDesc={`No digital stock verifications recorded for ${verificationsMonth}.`}
          />
        </Card>
      )}

      <Modal
        isOpen={!!selectedStationDetail}
        onClose={() => { setSelectedStationDetail(null); setModalTab('stock'); }}
        title={`${selectedStationDetail?.code} — ${selectedStationDetail?.name} Overview`}
        size="lg"
        footer={<Button variant="outline" onClick={() => setSelectedStationDetail(null)}>Close</Button>}
      >
        <div style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-4)', borderBottom: '1px solid var(--color-border)' }}>
          <button 
            className={`btn ${modalTab === 'stock' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setModalTab('stock')}
            style={{ borderRadius: 'var(--radius-md) var(--radius-md) 0 0', borderBottom: modalTab === 'stock' ? 'none' : '' }}
          >
            <Package size={16} /> Current Stock
          </button>
          <button 
            className={`btn ${modalTab === 'consumption' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setModalTab('consumption')}
            style={{ borderRadius: 'var(--radius-md) var(--radius-md) 0 0', borderBottom: modalTab === 'consumption' ? 'none' : '' }}
          >
            <TrendingDown size={16} /> Monthly Consumption
          </button>
        </div>

        {modalTab === 'stock' && (
          <DataTable
            columns={[
              { key: 'item_name', label: 'Item Name', sortable: true, render: (v, r) => <ItemName name={v} source={r} /> },
              { key: 'category', label: 'Category' },
              { key: 'current_stock', label: 'Quantity on Hand', render: (v, r) => {
                const dbUnit   = r.unit ?? 'Nos';
                const dispUnit = getDisplayUnit(dbUnit);
                const dispVal  = toDisplayValue(v, dbUnit);
                return dispUnit === 'Nos' ? `${Math.round(dispVal)} Nos` : `${dispVal.toFixed(2)} ${dispUnit}`;
              }},
            ]}
            data={stationStock.map(r => ({ ...r, id: r.item_id }))}
            isLoading={isModalLoading}
            emptyTitle="No stock data"
            emptyDesc="This station currently has no inventory records."
          />
        )}

        {modalTab === 'consumption' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 'var(--space-4)' }}>
              <div>
                <div style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-gray-600)', marginBottom: 'var(--space-1)' }}>Total Estimated Cost</div>
                <div style={{ fontSize: 'var(--font-size-2xl)', fontWeight: 700, color: 'var(--color-danger-600)' }}>
                  ₹{stationConsumption.reduce((sum, r) => sum + (toBillingQty(r.quantity_used, r.inventory_items?.unit, r.inventory_items?.rate_master?.nos_per_kg) * Number(r.inventory_items?.rate_master?.unit_rate || 0)), 0).toFixed(2)}
                </div>
              </div>
              <input 
                type="month" 
                className="form-control" 
                style={{ width: 'auto' }}
                value={modalMonth}
                onChange={(e) => setModalMonth(e.target.value)}
              />
            </div>
            <DataTable
              columns={[
                { key: 'consumption_date', label: 'Date', sortable: true, render: (v) => formatDate(v) },
                { key: 'item_name', label: 'Item', render: (_, r) => <ItemName name={r.inventory_items?.name} source={r.inventory_items?.rate_master} /> },
                { key: 'quantity_used', label: 'Quantity Used', render: (v, r) => {
                  const dbUnit   = r.inventory_items?.unit ?? 'Nos';
                  const dispUnit = getDisplayUnit(dbUnit);
                  const dispVal  = toDisplayValue(v, dbUnit);
                  return dispUnit === 'Nos' ? `${Math.round(dispVal)} Nos` : `${dispVal.toFixed(2)} ${dispUnit}`;
                }},
                { key: 'cost', label: 'Estimated Cost', render: (_, r) => {
                  const rate = r.inventory_items?.rate_master?.unit_rate || 0;
                  return rate > 0 ? `₹${(toBillingQty(r.quantity_used, r.inventory_items?.unit, r.inventory_items?.rate_master?.nos_per_kg) * rate).toFixed(2)}` : '—';
                }},
              ]}
              data={stationConsumption.map(r => ({ ...r, id: r.id }))}
              isLoading={isModalLoading}
              emptyTitle="No consumption"
              emptyDesc={`No items were consumed in ${modalMonth}.`}
            />
          </>
        )}
      </Modal>
    </>
  );
}

// ─── Dashboard Page ───────────────────────────────────────────────────────────
export default function Dashboard() {
  const { role, profile } = useAuthStore();
  const { selectedStation } = useStationStore();
  const navigate = useNavigate();
  const isGlobal = role === ROLES.ALS || role === ROLES.HKTL;

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const today = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const actions = role === ROLES.SC ? (
    <div>
      <Button variant="outline" leftIcon={<ClipboardCheck size={16} />} onClick={() => window.open('/stock-verification', '_blank')}>Digital Stock Verification</Button>
      <Button variant="outline" leftIcon={<PackagePlus size={16} />} onClick={() => navigate('/stock-received')}>Stock Received</Button>
      <Button variant="accent" leftIcon={<TrendingDown size={16} />} onClick={() => navigate('/stock-movement')}>Consumption Log</Button>
    </div>
  ) : undefined;

  return (
    <Layout title={`${greeting}, ${profile?.full_name?.split(' ')[0] || 'User'}`} subtitle={today} actions={actions}>
      {isGlobal ? <ALSDashboard /> : <StationDashboard station={selectedStation} />}
    </Layout>
  );
}
