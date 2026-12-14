import type { ReactNode } from 'react';
import { TabBar, cx } from '../components';
import { ConfirmHost } from '../components/confirm';
import { ToastRegion } from '../components/Toast';
import styles from './PhoneShell.module.css';

export interface PhoneShellProps {
  children: ReactNode;
  /** Floating action button slot (e.g. the Today add button). */
  fab?: ReactNode;
  /**
   * true (default): the shell scrolls its content, with room at the bottom for the tab bar and the
   * Add button. false: the screen lays itself out (fixed header, its own scroll area).
   */
  scroll?: boolean;
  /** false hides the 4-tab bar (the Filter screen has its own bottom bar). */
  tabBar?: boolean;
}

export function PhoneShell({ children, fab, scroll = true, tabBar = true }: PhoneShellProps) {
  return (
    <div className={styles.root}>
      <main className={cx(styles.content, scroll ? styles.scroll : styles.fixed)}>{children}</main>
      {fab && <div className={styles.fab}>{fab}</div>}
      {tabBar && <TabBar />}
      <ToastRegion placement="phone" lift={tabBar} />
      <ConfirmHost />
    </div>
  );
}
