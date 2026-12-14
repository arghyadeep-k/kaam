import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import styles from './EmptyState.module.css';

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode;
  body?: ReactNode;
  /** dashed: desktop bordered box. plain: phone, no border. */
  variant?: 'dashed' | 'plain';
}

export function EmptyState({
  title,
  body,
  variant = 'dashed',
  className,
  ...rest
}: EmptyStateProps) {
  return (
    <div className={cx(styles.root, styles[variant], className)} {...rest}>
      <div className={styles.title}>{title}</div>
      {body && <div className={styles.body}>{body}</div>}
    </div>
  );
}
