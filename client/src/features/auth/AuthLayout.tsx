import type { ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './AuthLayout.module.css';

interface Props {
  /** The server's name for the aside's status line. */
  serverName: string;
  /** Set when the server is not the one that served this app: its host is shown with a marker. */
  foreignHost?: string | null;
  children: ReactNode;
}

/** The dark aside (a logo bar with the server line at phone width) beside the form column. */
export function AuthLayout({ serverName, foreignHost, children }: Props) {
  return (
    <div className={styles.root}>
      <aside className={styles.aside}>
        <Link to="/" className={styles.brand} aria-label="Kaam home">
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 28 28" fill="none">
            <rect width="28" height="28" rx="8" fill="var(--aside-brand)" />
            <path
              d="M8.5 14.5l3.5 3.5 7.5-8"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className={styles.word}>Kaam</span>
        </Link>
        <div className={styles.pitch}>
          <h2 className={styles.headline}>Lists, tags and a calendar. On your server.</h2>
          <ul className={styles.points}>
            <li>
              <span aria-hidden="true" className={`${styles.bullet} ${styles.b1}`} />
              Filter by any or all of your tags
            </li>
            <li>
              <span aria-hidden="true" className={`${styles.bullet} ${styles.b2}`} />
              See the month on a calendar
            </li>
            <li>
              <span aria-hidden="true" className={`${styles.bullet} ${styles.b3}`} />
              Install it on your phone, works offline
            </li>
          </ul>
        </div>
        <div className={styles.server}>
          <span aria-hidden="true" className={styles.dot} />
          <span className={styles.serverName}>
            {foreignHost && foreignHost !== serverName
              ? `${foreignHost} · ${serverName}`
              : serverName}
          </span>
          {foreignHost && <span className={styles.foreign}>Not this site&apos;s server</span>}
        </div>
      </aside>
      <main className={styles.main}>
        <div className={styles.col}>{children}</div>
      </main>
    </div>
  );
}
