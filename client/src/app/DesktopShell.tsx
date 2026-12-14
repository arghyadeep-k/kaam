import type { ReactNode } from 'react';
import styles from './DesktopShell.module.css';

export interface DesktopShellProps {
  sidebar: ReactNode;
  /** Right-hand details panel. Omit to let the main column fill the width. */
  aside?: ReactNode;
  /** Accessible name of the right panel. */
  asideLabel?: string;
  /** `calendar` uses the narrower right panel and tighter bottom padding of the calendar artboard. */
  variant?: 'tasks' | 'calendar';
  children: ReactNode;
}

/** Three-column wrapping flex layout from the desktop artboards. */
export function DesktopShell({
  sidebar,
  aside,
  asideLabel = 'Task details',
  variant = 'tasks',
  children,
}: DesktopShellProps) {
  return (
    <div className={styles.root}>
      <aside aria-label="Navigation" className={styles.sidebar}>
        <div className={styles.stick}>{sidebar}</div>
      </aside>
      <main className={`${styles.main} ${variant === 'calendar' ? styles.mainCalendar : ''}`}>
        {children}
      </main>
      {aside && (
        <aside
          aria-label={asideLabel}
          className={`${styles.aside} ${variant === 'calendar' ? styles.asideCalendar : ''}`}
        >
          <div className={styles.stick}>{aside}</div>
        </aside>
      )}
    </div>
  );
}
