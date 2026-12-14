import type { ReactNode } from 'react';
import styles from './DesktopShell.module.css';

export interface DesktopShellProps {
  sidebar: ReactNode;
  /** Right-hand details panel. Omit to let the main column fill the width. */
  aside?: ReactNode;
  children: ReactNode;
}

/** Three-column wrapping flex layout from the desktop artboards. */
export function DesktopShell({ sidebar, aside, children }: DesktopShellProps) {
  return (
    <div className={styles.root}>
      <aside aria-label="Navigation" className={styles.sidebar}>
        {sidebar}
      </aside>
      <main className={styles.main}>{children}</main>
      {aside && (
        <aside aria-label="Task details" className={styles.aside}>
          {aside}
        </aside>
      )}
    </div>
  );
}
