import React, { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, Download, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import Layout from '../components/layout/Layout';
import { Card, CardHeader } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import Spinner from '../components/ui/Spinner';
import { useAuthStore } from '../store/authStore';
import { useStationStore } from '../store/stationStore';
import { supabase } from '../lib/supabase';
import { downloadVerificationPdf, formatReportQty, groupReportItems } from '../lib/verificationPdf';
import { ROLES, ALS_GROUPS, STATION_ORDER } from '../lib/constants';
import { formatDate } from '../utils/dateHelpers';

const PAGE_SIZE = 50;

// '2026-12-P1' → 'December 2026 — 1st verification'
const formatPeriod = (period) => {
  const [year, month, part] = (period || '').split('-');
  if (!part) return period || '—';
  const monthName = new Date(Number(year), Number(month) - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return `${monthName} — ${part === 'P1' ? '1st' : '2nd'} verification`;
};

const formatTime = (value) => new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

export default function VerificationHistory() {
  const { role } = useAuthStore();
  const { selectedStation, alsGroupFilter } = useStationStore();
  const isAls = role === ROLES.ALS;
  const groupStations = ALS_GROUPS[alsGroupFilter];

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [month, setMonth] = useState('');
  const [station, setStation] = useState('All');
  const [pageState, setPageState] = useState({ key: '', page: 0 });
  const [viewing, setViewing] = useState(null);   // { row, report }
  const [downloadingId, setDownloadingId] = useState(null);
  const listRequest = useRef(0);
  const viewRequest = useRef(0);

  // Changing any filter changes this key, which returns the list to page 1
  const filterKey = [role, selectedStation?.id, alsGroupFilter, month, station].join('|');
  const page = pageState.key === filterKey ? pageState.page : 0;
  const setPage = (next) => setPageState({ key: filterKey, page: next });

  useEffect(() => {
    const load = async () => {
      const request = ++listRequest.current;
      setIsLoading(true);
      try {
        let query = supabase
          .from('stock_verifications')
          .select(`
            id, verifier_name, emp_id, verification_period, completed_at,
            stations!inner ( code, name ),
            stock_verification_reports ( item_count, unverified_count )
          `, { count: 'exact' })
          .order('completed_at', { ascending: false })
          .order('id');

        if (isAls) {
          if (groupStations) query = query.in('stations.code', groupStations);
          if (station !== 'All') query = query.eq('stations.code', station);
        } else {
          query = query.eq('station_id', selectedStation.id);
        }
        if (month) query = query.eq('verification_month', month);

        const from = page * PAGE_SIZE;
        const { data, count, error } = await query.range(from, from + PAGE_SIZE - 1);
        if (request !== listRequest.current) return;
        if (error) throw error;
        setRows(data ?? []);
        setTotal(count ?? 0);
      } catch (err) {
        if (request !== listRequest.current) return;
        console.error('Verification history error:', err);
        setRows([]);
        setTotal(0);
        toast.error('Could not load the verification history. Please try again.');
      } finally {
        if (request === listRequest.current) setIsLoading(false);
      }
    };
    load();
  }, [filterKey, page]); // eslint-disable-line

  // The item list is downloaded only when a report is opened
  const fetchReport = async (row) => {
    const { data, error } = await supabase
      .from('stock_verification_reports')
      .select('items, signature')
      .eq('verification_id', row.id)
      .single();
    if (error) throw error;
    return data;
  };

  const handleView = async (row) => {
    const request = ++viewRequest.current;
    setViewing({ row, report: null });
    try {
      const report = await fetchReport(row);
      if (request === viewRequest.current) setViewing({ row, report });
    } catch (err) {
      if (request !== viewRequest.current) return;
      console.error('Report load error:', err);
      setViewing(null);
      toast.error('Could not load this report. Please try again.');
    }
  };

  const closeView = () => {
    viewRequest.current++;
    setViewing(null);
  };

  const handleDownload = async (row, loadedReport) => {
    setDownloadingId(row.id);
    try {
      const report = loadedReport ?? await fetchReport(row);
      await downloadVerificationPdf({
        stationCode: row.stations.code,
        completedAt: row.completed_at,
        verifierName: row.verifier_name,
        empId: row.emp_id,
        items: report.items,
        signature: report.signature,
      });
    } catch (err) {
      console.error('Report PDF error:', err);
      toast.error('Could not create the PDF. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };

  const columns = [
    { key: 'completed_at', label: 'Completed On', render: (v) => <span style={{ whiteSpace: 'nowrap' }}>{formatDate(v)}, {formatTime(v)}</span> },
    ...(isAls ? [{ key: 'station', label: 'Station', render: (_, r) => <strong title={r.stations.name}>{r.stations.code}</strong> }] : []),
    { key: 'verification_period', label: 'Verification', render: formatPeriod },
    { key: 'verifier_name', label: 'Verified By', render: (v, r) => `${v} (${r.emp_id})` },
    {
      key: 'items', label: 'Items',
      render: (_, r) => {
        const report = r.stock_verification_reports;
        if (!report) return '—';
        return report.unverified_count > 0
          ? <span>{report.item_count} <span style={{ color: 'var(--color-danger-600)' }}>({report.unverified_count} not verified)</span></span>
          : `${report.item_count}, all verified`;
      },
    },
    {
      key: 'report', label: 'Report',
      render: (_, r) => r.stock_verification_reports ? (
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          <Button variant="outline" size="sm" leftIcon={<Eye size={14} />} onClick={() => handleView(r)}>View</Button>
          <Button variant="outline" size="sm" leftIcon={<Download size={14} />} isLoading={downloadingId === r.id}
            disabled={downloadingId !== null} onClick={() => handleDownload(r)}>PDF</Button>
        </div>
      ) : <span style={{ color: 'var(--color-gray-500)' }}>Details not saved</span>,
    },
  ];

  const first = page * PAGE_SIZE + 1;
  const last = page * PAGE_SIZE + rows.length;
  const stationOptions = groupStations ?? STATION_ORDER;

  return (
    <Layout title="Verification History" subtitle={isAls ? 'All stations' : selectedStation?.name}>
      <div className="filter-bar" style={{ marginBottom: 'var(--space-4)' }}>
        <input type="month" className="form-control" style={{ width: 'auto' }} aria-label="Month"
          value={month} onChange={(e) => setMonth(e.target.value)} />
        {month && <Button variant="outline" size="sm" onClick={() => setMonth('')}>All Months</Button>}
        {isAls && (
          <select className="form-control" style={{ width: 'auto' }} aria-label="Station" value={station} onChange={(e) => setStation(e.target.value)}>
            <option value="All">All Stations</option>
            {stationOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        )}
      </div>

      <Card>
        <CardHeader title="Digital Stock Verifications" icon={<ClipboardCheck size={16} />} />
        <DataTable
          columns={columns}
          data={rows}
          isLoading={isLoading}
          emptyTitle="No verifications found"
          emptyDesc="Completed digital stock verifications will appear here."
          emptyIcon={<ClipboardCheck size={28} />}
        />
        {total > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-3)', padding: 'var(--space-4)' }}>
            <span style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-gray-600)' }}>
              {isLoading ? 'Loading…' : `Showing ${first}–${last} of ${total}`}
            </span>
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="outline" size="sm" disabled={isLoading || page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button variant="outline" size="sm" disabled={isLoading || last >= total} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>

      <Modal
        isOpen={!!viewing}
        onClose={closeView}
        title={viewing ? `${viewing.row.stations.code} — Stock Verification` : ''}
        subtitle={viewing ? `${formatPeriod(viewing.row.verification_period)}, completed ${formatDate(viewing.row.completed_at)}` : ''}
        size="xl"
        footer={
          <>
            <Button variant="outline" onClick={closeView}>Close</Button>
            <Button variant="primary" leftIcon={<Download size={16} />} disabled={!viewing?.report || downloadingId !== null}
              onClick={() => handleDownload(viewing.row, viewing.report)}>
              Download PDF
            </Button>
          </>
        }
      >
        {viewing && !viewing.report && <div style={{ padding: 'var(--space-12)', textAlign: 'center' }}><Spinner size="lg" /></div>}
        {viewing?.report && (
          <>
            <div className="table-wrapper" style={{ maxHeight: '55vh', overflow: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    {['Sl. No', 'Cleaning Material', 'Brand', 'In Use', 'Damaged', 'Disposed', 'Balance Stock', 'Verified', 'Remarks']
                      .map((label) => <th key={label}>{label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {groupReportItems(viewing.report.items).map(([year, items]) => (
                    <React.Fragment key={year}>
                      <tr><td colSpan={9} style={{ fontWeight: 600, textAlign: 'center', background: 'var(--color-gray-100)' }}>TENDER {year}</td></tr>
                      {items.map((item, index) => {
                        const lifecycle = (qty) => (item.category === 'Consumable' ? formatReportQty(qty, item.unit) : '—');
                        return (
                          <tr key={index}>
                            <td>{index + 1}</td>
                            <td><strong>{item.item_name}</strong></td>
                            <td>{item.brand || '—'}</td>
                            <td>{lifecycle(item.in_use)}</td>
                            <td>{lifecycle(item.damaged)}</td>
                            <td>{lifecycle(item.disposed)}</td>
                            <td>{formatReportQty(item.stock, item.unit)}</td>
                            <td style={{ color: item.verified ? 'var(--color-success-600)' : 'var(--color-danger-600)', fontWeight: 600 }}>{item.verified ? 'Yes' : 'No'}</td>
                            <td>{item.remarks || '—'}</td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-4)', marginTop: 'var(--space-4)', fontSize: 'var(--font-size-sm)' }}>
              <div>Verified by <strong>{viewing.row.verifier_name}</strong><br />Employee ID: {viewing.row.emp_id}</div>
              {viewing.report.signature && <img src={viewing.report.signature} alt="Signature" style={{ height: '60px', maxWidth: '180px', objectFit: 'contain' }} />}
            </div>
          </>
        )}
      </Modal>
    </Layout>
  );
}
