import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import styles from './Fab.module.css';

export interface FabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  'aria-label': string;
}

export function Fab({ className, type = 'button', ...rest }: FabProps) {
  return (
    <button type={type} className={cx(styles.root, className)} {...rest}>
      <Icon name="plus" size={24} strokeWidth={2.25} />
    </button>
  );
}
