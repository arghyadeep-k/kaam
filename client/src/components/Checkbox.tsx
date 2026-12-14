import type { ButtonHTMLAttributes, HTMLAttributes } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import styles from './Checkbox.module.css';

export type CheckboxSize = 'sm' | 'md' | 'lg';
const TICK: Record<CheckboxSize, number> = { sm: 11, md: 13, lg: 14 };

interface CommonProps {
  checked: boolean;
  size?: CheckboxSize;
}

export interface CheckboxProps
  extends
    CommonProps,
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role' | 'aria-checked'> {
  /** Required: describes what is being toggled. */
  'aria-label': string;
  onCheckedChange?: (checked: boolean) => void;
}

/** Interactive checkbox: a `<button role="checkbox" aria-checked>`. */
export function Checkbox({
  checked,
  size = 'md',
  onCheckedChange,
  onClick,
  className,
  ...rest
}: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      className={cx(styles.box, styles[size], checked && styles.checked, className)}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onCheckedChange?.(!checked);
      }}
      {...rest}
    >
      {checked && <Icon name="check" size={TICK[size]} strokeWidth={size === 'sm' ? 3.2 : 3} />}
    </button>
  );
}

/** Non-interactive box for rows where the parent element carries the semantics. */
export function CheckboxMark({
  checked,
  size = 'md',
  className,
  ...rest
}: CommonProps & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      aria-hidden="true"
      className={cx(styles.box, styles[size], checked && styles.checked, styles.mark, className)}
      {...rest}
    >
      {checked && <Icon name="check" size={TICK[size]} strokeWidth={size === 'sm' ? 3.2 : 3} />}
    </span>
  );
}
