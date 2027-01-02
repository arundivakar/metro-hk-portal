import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';

// After an update the old page files are gone, so a tab left open cannot open a
// page it has not loaded yet. Reload once to get the new version, but not when the
// server cannot be reached: PageErrorBoundary then explains the problem.
window.addEventListener('vite:preloadError', async () => {
  const last = Number(sessionStorage.getItem('reloaded_for_update') || 0);
  if (Date.now() - last < 30000) return;
  const online = await fetch('/version.json', { cache: 'no-store' }).then((res) => res.ok, () => false);
  if (!online) return;
  sessionStorage.setItem('reloaded_for_update', String(Date.now()));
  window.location.reload();
});

// Prevent scrolling on number inputs from changing the value
document.addEventListener('wheel', () => {
  if (document.activeElement.type === 'number') {
    document.activeElement.blur();
  }
});
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
