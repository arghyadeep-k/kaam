import { useEffect } from 'react';
import { dismissToast, showToast } from '../components/Toast';
import { useStoreNotices, useData } from '../data';

/** "Kaam was updated in another tab" (this tab's database connection was closed) and failed-save toasts. */
export function StoreNotices() {
  const { fatal, saveError } = useStoreNotices();
  const { store } = useData();
  useEffect(() => {
    if (fatal) {
      showToast({
        message: 'Kaam was updated in another tab',
        tone: 'error',
        timeoutMs: 0,
        action: { label: 'Reload', onClick: () => location.reload() },
      });
      return () => dismissToast();
    }
    if (saveError) {
      const id = showToast({
        message: saveError,
        tone: 'error',
        timeoutMs: 0,
        action: { label: 'Dismiss', onClick: () => store.reportSaveError(null) },
      });
      return () => dismissToast(id);
    }
  }, [fatal, saveError, store]);
  return null;
}
