import { useLocation, useSearchParams } from 'react-router';
import {
  Icon,
  IconButton,
  ListSwatch,
  Logo,
  NavItem,
  SearchInput,
  SectionHeader,
  SyncDot,
  TagSwatch,
} from '../components';
import { TAG_PALETTE } from '@kaam/shared';
import styles from './Sidebar.module.css';

/** Static placeholder data; Phase 4 wires this to the local database. */
const VIEWS = [
  { key: 'all', label: 'All tasks', icon: 'inbox', count: 14 },
  { key: 'today', label: 'Today', icon: 'today', count: 3 },
  { key: 'upcoming', label: 'Upcoming', icon: 'upcoming', count: 9 },
] as const;
const LISTS = [
  { name: 'Inbox', count: 1 },
  { name: 'Personal', count: 7 },
  { name: 'Work', count: 1 },
  { name: 'Homelab', count: 4 },
  { name: 'Groceries', count: 1 },
];
const TAGS = [
  { name: 'work', color: TAG_PALETTE[0], count: 1 },
  { name: 'home', color: TAG_PALETTE[1], count: 5 },
  { name: 'homelab', color: TAG_PALETTE[2], count: 4 },
  { name: 'errands', color: TAG_PALETTE[3], count: 3 },
  { name: 'urgent', color: TAG_PALETTE[4], count: 1 },
  { name: 'bills', color: TAG_PALETTE[5], count: 2 },
];

export function Sidebar() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const onCalendar = pathname.startsWith('/calendar');
  const view = params.get('view') ?? 'all';

  return (
    <>
      <Logo className={styles.logo} />
      <SearchInput label="Search tasks" hint="/" />
      <nav aria-label="Views" className={styles.views}>
        {VIEWS.map((v) => (
          <NavItem
            key={v.key}
            to={`/tasks?view=${v.key}`}
            active={!onCalendar && view === v.key}
            icon={<Icon name={v.icon} size={18} />}
            count={v.count}
          >
            {v.label}
          </NavItem>
        ))}
        <NavItem to="/calendar" plain active={onCalendar} icon={<Icon name="calendar" size={18} />}>
          Calendar
        </NavItem>
      </nav>

      <div className={styles.group}>
        <SectionHeader
          variant="sidebar"
          title="Lists"
          action={
            <IconButton aria-label="New list" size={28} tone="muted">
              <Icon name="plus" size={16} strokeWidth={2} />
            </IconButton>
          }
        />
        {LISTS.map((l) => (
          <NavItem key={l.name} size="list" icon={<ListSwatch />} count={l.count}>
            {l.name}
          </NavItem>
        ))}
      </div>

      <div className={styles.group}>
        <SectionHeader variant="sidebar" title="Tags" className={styles.tagsHeader} />
        {TAGS.map((t) => (
          <NavItem
            key={t.name}
            size="tag"
            aria-pressed={false}
            icon={<TagSwatch color={t.color} />}
            count={t.count}
          >
            #{t.name}
          </NavItem>
        ))}
      </div>

      <div className={styles.footer}>
        <Icon name="server" size={18} className={styles.serverIcon} />
        <div className={styles.server}>
          <span className={styles.host}>[your-server.lan]</span>
          <span className={styles.status}>
            <SyncDot status="synced" />
            Synced · offline ready
          </span>
        </div>
        <IconButton aria-label="Settings" size={32}>
          <Icon name="gear" size={18} />
        </IconButton>
      </div>
    </>
  );
}
