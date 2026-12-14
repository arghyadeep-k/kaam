import { useStoreNotices, useData } from '../data';
import styles from './UpdateToast.module.css';

/** "Kaam was updated in another tab" (this tab's database connection was closed) and failed-save toasts. */
export function StoreNotices() {
  const { fatal, saveError } = useStoreNotices();
  const { store } = useData();
  if (fatal) {
    return (
      <div role="alert" className={styles.toast}>
        <span>Kaam was updated in another tab ·</span>{' '}
        <button type="button" className={styles.btn} onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
  if (saveError) {
    return (
      <div role="alert" className={styles.toast}>
        <span>{saveError}</span>
        <button type="button" className={styles.btn} onClick={() => store.reportSaveError(null)}>
          Dismiss
        </button>
      </div>
    );
  }
  return null;
}
