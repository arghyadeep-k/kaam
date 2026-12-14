import type { HTMLAttributes } from 'react';
import { NavLink, useLocation } from 'react-router';
import { pickFilterSearch } from '../data/urlFilter';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import styles from './TabBar.module.css';

const TABS: { to: string; label: string; icon: IconName; keepFilter?: boolean }[] = [
  { to: '/today', label: 'Today', icon: 'today', keepFilter: true },
  { to: '/lists', label: 'Lists', icon: 'list', keepFilter: true },
  { to: '/calendar', label: 'Calendar', icon: 'calendar', keepFilter: true },
  { to: '/tags', label: 'Tags', icon: 'tag' },
];

export function TabBar({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  // The tag/list/due filter follows you between Today and Calendar (and Filter).
  const filterSearch = pickFilterSearch(useLocation().search);
  return (
    <nav aria-label="Main" className={cx(styles.root, className)} {...rest}>
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.keepFilter ? { pathname: t.to, search: filterSearch } : t.to}
          className={({ isActive }) => cx(styles.tab, isActive && styles.active)}
        >
          <Icon name={t.icon} size={22} />
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
