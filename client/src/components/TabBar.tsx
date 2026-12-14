import type { HTMLAttributes } from 'react';
import { NavLink } from 'react-router';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import styles from './TabBar.module.css';

const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/today', label: 'Today', icon: 'today' },
  { to: '/lists', label: 'Lists', icon: 'list' },
  { to: '/calendar', label: 'Calendar', icon: 'calendar' },
  { to: '/tags', label: 'Tags', icon: 'tag' },
];

export function TabBar({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <nav aria-label="Main" className={cx(styles.root, className)} {...rest}>
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          className={({ isActive }) => cx(styles.tab, isActive && styles.active)}
        >
          <Icon name={t.icon} size={22} />
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
