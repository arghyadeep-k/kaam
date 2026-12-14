import type { HTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './Logo.module.css';

export interface LogoProps extends HTMLAttributes<HTMLDivElement> {
  withWordmark?: boolean;
  size?: number;
}

export function Logo({ withWordmark = true, size = 28, className, ...rest }: LogoProps) {
  return (
    <div className={cx(styles.root, className)} {...rest}>
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 28 28" fill="none">
        <rect width="28" height="28" rx="8" fill="#2F4FD8" />
        <path
          d="M8.5 14.5l3.5 3.5 7.5-8"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {withWordmark && <span className={styles.word}>Kaam</span>}
    </div>
  );
}
