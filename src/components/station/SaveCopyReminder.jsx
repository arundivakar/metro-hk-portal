import { useEffect, useState } from 'react';
import { Archive, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../store/authStore';
import { formatDate, localDate } from '../../utils/dateHelpers';
import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Modal from '../ui/Modal';

const DUE_AFTER_DAYS = 7;
const LATER_KEY = 'save-copy-later'; // the day "Remind me later" was chosen

const readLater = () => {
  try { return localStorage.getItem(LATER_KEY); } catch { return null; }
};

/** Home page of the PNCU SC: asks every week to download and keep a copy of the sheets of all stations */
export default function SaveCopyReminder() {
  const userId = useAuthStore((state) => state.profile?.id);
  const [last, setLast] = useState(undefined); // undefined: not known yet, null: never downloaded
  const [later, setLater] = useState(() => readLater() === localDate());
  const [progress, setProgress] = useState('');

  useEffect(() => {
    if (!userId) return undefined;
    let isCurrent = true;
    supabase.from('export_logs').select('created_at')
      .eq('triggered_by', userId).eq('month_scope', 'ALL MONTHS')
      .order('created_at', { ascending: false }).limit(1)
      .then(({ data, error }) => { if (isCurrent && !error) setLast(data[0]?.created_at ?? null); });
    return () => { isCurrent = false; };
  }, [userId]);

  if (last === undefined) return null;

  const lastDay = last && localDate(new Date(last));
  const days = last ? Math.round((new Date(localDate()) - new Date(lastDay)) / 86400000) : null;
  const isDue = days === null || days >= DUE_AFTER_DAYS;
  const isBusy = Boolean(progress);
  const status = last ? `Last downloaded on ${formatDate(lastDay)}${days > 0 ? ` (${days} ${days === 1 ? 'day' : 'days'} ago)` : ''}.` : 'No copy has been downloaded from this login yet.';

  const remindLater = () => {
    try { localStorage.setItem(LATER_KEY, localDate()); } catch { /* asks again on the next visit */ }
    setLater(true);
  };

  const download = async () => {
    setProgress('Loading entries…');
    try {
      const { downloadFullCopy } = await import('../../lib/businessContinuityExporter');
      await downloadFullCopy(supabase, { userId, today: localDate(), onProgress: setProgress });
      setLast(new Date().toISOString());
      toast.success('Downloaded. Now save the ZIP file in Google Drive.', { duration: 10000 });
    } catch (err) {
      console.error('Full copy error:', err);
      toast.error(`Nothing was downloaded. ${err.message}`, { duration: 8000 });
    } finally {
      setProgress('');
    }
  };

  const downloadButton = (variant) => (
    <Button variant={variant} leftIcon={<Download size={16} />} isLoading={isBusy} disabled={isBusy} onClick={download}>
      {isBusy ? progress : 'Download ZIP'}
    </Button>
  );

  return (
    <>
      <Alert variant={isDue ? 'warning' : 'info'}>
        <div className="save-copy">
          <div>
            <strong>{isDue ? 'Download and save this week’s copy.' : 'Weekly copy saved.'}</strong> {status}
            {isDue && ' Keep the ZIP file in Google Drive, so work can continue if the portal stops.'}
          </div>
          {downloadButton(isDue ? 'primary' : 'outline')}
        </div>
      </Alert>

      <Modal isOpen={isDue && !later} onClose={isBusy ? undefined : remindLater} icon={Archive} title="Save this week’s copy" subtitle={status}
        footer={(
          <>
            <Button variant="outline" disabled={isBusy} onClick={remindLater}>Remind me tomorrow</Button>
            {downloadButton('primary')}
          </>
        )}>
        <p>If the portal stops working, only the files you have already saved can be used.</p>
        <ol className="save-copy-steps">
          <li>Press <strong>Download ZIP</strong>. It has the Chemical Consumption and Stock Details sheets of all 25 stations, for every month.</li>
          <li>Save the file in Google Drive.</li>
        </ol>
      </Modal>
    </>
  );
}
