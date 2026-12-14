import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './TagChip.module.css';

export interface TagChipProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-pressed'
> {
  pressed: boolean;
  /** sm: desktop 32h, md: phone 36h, lg: phone filter 38h (no dot). */
  size?: 'sm' | 'md' | 'lg';
  /** Optional dot colour. Not shown for size lg. */
  color?: string;
}

export function TagChip({
  pressed,
  size = 'sm',
  color,
  className,
  children,
  type = 'button',
  ...rest
}: TagChipProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={cx(styles.root, styles[size], pressed && styles.on, className)}
      {...rest}
    >
      {color && size !== 'lg' && (
        <span aria-hidden="true" className={styles.dot} style={{ background: color }} />
      )}
      {children}
    </button>
  );
}
