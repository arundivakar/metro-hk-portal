import toast from 'react-hot-toast';

/** One message however many parts of a page fail to load */
export function showLoadError() {
  toast.error('Some data could not be loaded, so figures may be missing. Check your connection and refresh the page.', {
    id: 'load-error',
    duration: 8000,
  });
}

/** Supabase returns errors instead of throwing them */
export function throwIfFailed(...results) {
  const failed = results.find((result) => result?.error);
  if (failed) throw failed.error;
}
