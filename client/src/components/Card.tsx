import type { HTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './Card.module.css';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** desktop radius 12, phone radius 14. */
  variant?: 'desktop' | 'phone';
}

export function Card({ variant = 'desktop', className, ...rest }: CardProps) {
  return <div className={cx(styles.root, styles[variant], className)} {...rest} />;
}
