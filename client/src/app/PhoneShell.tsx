import type { ReactNode } from 'react';
import { TabBar } from '../components';
import { SyncStatus } from './SyncStatus';
import styles from './PhoneShell.module.css';

export interface PhoneShellProps {
  children: ReactNode;
  /** Floating action button slot (e.g. the Today add button). */
  fab?: ReactNode;
}

export function PhoneShell({ children, fab }: PhoneShellProps) {
  return (
    <div className={styles.root}>
      <div className={styles.statusBar}>
        <SyncStatus />
      </div>
      <main className={styles.content}>{children}</main>
      {fab && <div className={styles.fab}>{fab}</div>}
      <TabBar />
    </div>
  );
}
