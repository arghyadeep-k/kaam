import type { ReactNode } from 'react';
import { ConfirmHost } from '../components/confirm';
import { Drawer } from '../components/Dialog';
import { ToastRegion } from '../components/Toast';
import { useMediaQuery } from './useMediaQuery';
import styles from './DesktopShell.module.css';

export interface DesktopShellProps {
  sidebar: ReactNode;
  /** Right-hand details panel. Omit to let the main column fill the width. */
  aside?: ReactNode;
  /** Accessible name of the right panel. */
  asideLabel?: string;
  /** `calendar` uses the narrower right panel and tighter bottom padding of the calendar artboard. */
  variant?: 'tasks' | 'calendar';
  /**
   * Viewport width (px) below which the aside is a drawer over the page instead of a column
   * beside it. Needs `onAsideClose`. Omit to keep the aside inline at every width.
   */
  asideDrawerBelow?: number;
  /** Closes the aside when it is a drawer (Escape, the scrim). */
  onAsideClose?: () => void;
  children: ReactNode;
}

/** Three-column wrapping flex layout from the desktop artboards. */
export function DesktopShell({
  sidebar,
  aside,
  asideLabel = 'Task details',
  variant = 'tasks',
  asideDrawerBelow,
  onAsideClose,
  children,
}: DesktopShellProps) {
  // matchMedia is missing in some test environments: then the panel stays inline.
  const narrow = useMediaQuery(`(max-width: ${Math.max(0, (asideDrawerBelow ?? 0) - 1)}px)`);
  const drawer = asideDrawerBelow !== undefined && narrow;
  return (
    <div className={styles.root}>
      <aside aria-label="Navigation" className={styles.sidebar}>
        <div className={styles.stick}>{sidebar}</div>
      </aside>
      <main className={`${styles.main} ${variant === 'calendar' ? styles.mainCalendar : ''}`}>
        {children}
      </main>
      {aside && !drawer && (
        <aside
          aria-label={asideLabel}
          className={`${styles.aside} ${variant === 'calendar' ? styles.asideCalendar : ''}`}
        >
          <div className={styles.stick}>{aside}</div>
        </aside>
      )}
      {aside && drawer && (
        <Drawer title={asideLabel} onClose={onAsideClose ?? (() => undefined)}>
          {aside}
        </Drawer>
      )}
      <ToastRegion placement="desktop" />
      <ConfirmHost />
    </div>
  );
}
