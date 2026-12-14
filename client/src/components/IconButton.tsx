import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './IconButton.module.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: icon-only controls need an accessible name. */
  'aria-label': string;
  /** 28 (radius 7), 32 (8), 36 (9), 44 (12). */
  size?: 28 | 32 | 36 | 44;
  /** 1px border and surface background (calendar nav, phone filter). */
  bordered?: boolean;
  tone?: 'muted' | 'text2' | 'ink';
}

export function IconButton({
  size = 32,
  bordered,
  tone = 'text2',
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        styles.root,
        styles[`s${size}`],
        styles[tone],
        bordered && styles.bordered,
        className,
      )}
      {...rest}
    />
  );
}
