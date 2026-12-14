import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import styles from './Button.module.css';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    'primary' | 'danger' | 'outline' | 'outlineSoft' | 'ghost' | 'linkAccent' | 'dangerText';
  /** xs 30h, sm 32h, link 32h 14px/500 (inline "+ Add subtask"), toolbar 36h, md 38h, lg 44h, xl 52h (phone footer). */
  size?: 'xs' | 'sm' | 'link' | 'toolbar' | 'md' | 'lg' | 'xl';
  /** Leading plus icon (desktop "New task"). */
  plus?: boolean;
}

export function Button({
  variant = 'outline',
  size = 'md',
  plus,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(styles.root, styles[variant], styles[size], className)}
      {...rest}
    >
      {plus && <Icon name="plus" size={16} strokeWidth={2.25} />}
      {children}
    </button>
  );
}
