import type { HTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './TagPill.module.css';

export interface TagPillProps extends HTMLAttributes<HTMLSpanElement> {
  color: string;
}

export function TagPill({ color, children, className, ...rest }: TagPillProps) {
  return (
    <span className={cx(styles.root, className)} {...rest}>
      <span aria-hidden="true" className={styles.dot} style={{ background: color }} />
      {children}
    </span>
  );
}
