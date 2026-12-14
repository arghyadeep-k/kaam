import type { HTMLAttributes } from 'react';
import { Link } from 'react-router';
import { cx } from './cx';
import styles from './Segmented.module.css';

export interface SegmentedItem<V extends string = string> {
  value: V;
  label: string;
  /** When set, the item renders as a router link instead of a button. */
  href?: string;
}

export interface SegmentedProps<V extends string = string> extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange'
> {
  'aria-label': string;
  items: SegmentedItem<V>[];
  value: V;
  onChange?: (value: V) => void;
  /** desktop: 32h/13px. mini: 26h/12px (Any/All). phone: 36h/14px, equal columns. phoneLg: 38h. */
  size?: 'desktop' | 'mini' | 'phone' | 'phoneLg';
}

export function Segmented<V extends string = string>({
  items,
  value,
  onChange,
  size = 'desktop',
  className,
  ...rest
}: SegmentedProps<V>) {
  return (
    <div role="group" className={cx(styles.track, styles[size], className)} {...rest}>
      {items.map((item) => {
        const active = item.value === value;
        const cls = cx(styles.item, active && styles.active);
        if (item.href) {
          return (
            <Link
              key={item.value}
              to={item.href}
              className={cls}
              aria-current={active ? 'page' : undefined}
            >
              {item.label}
            </Link>
          );
        }
        return (
          <button
            key={item.value}
            type="button"
            className={cls}
            aria-pressed={active}
            onClick={() => onChange?.(item.value)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
