import type { HTMLAttributes } from 'react';
import type { SyncState } from '@kaam/shared';
import { cx } from './cx';
import styles from './SyncDot.module.css';

export interface SyncDotProps extends HTMLAttributes<HTMLSpanElement> {
  status: SyncState;
}

/** 7px status dot. Decorative unless an `aria-label` is passed. */
export function SyncDot({ status, className, ...rest }: SyncDotProps) {
  const labelled = rest['aria-label'] !== undefined;
  return (
    <span
      role={labelled ? 'img' : undefined}
      aria-hidden={labelled ? undefined : true}
      data-status={status}
      className={cx(styles.root, styles[status], className)}
      {...rest}
    />
  );
}
