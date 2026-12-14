import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import styles from './SectionHeader.module.css';

export interface SectionHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode;
  /** Muted secondary text, e.g. "Mon, Dec 14". */
  sub?: ReactNode;
  /** desktop: sub inline after a 10px gap. phone: sub pushed right. sidebar: small muted caps, optional action. */
  variant?: 'desktop' | 'phone' | 'sidebar';
  /** Trailing control (sidebar variant), e.g. the "New list" IconButton. */
  action?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
}

export function SectionHeader({
  title,
  sub,
  variant = 'desktop',
  action,
  as: Heading = 'h2',
  className,
  ...rest
}: SectionHeaderProps) {
  return (
    <div className={cx(styles.root, styles[variant], className)} {...rest}>
      <Heading className={styles.title}>{title}</Heading>
      {sub !== undefined && <span className={styles.sub}>{sub}</span>}
      {action}
    </div>
  );
}
