import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { INBOX_LIST_ID, type List, type SmartList, type ViewKey } from '@kaam/shared';
import {
  Icon,
  IconButton,
  ListSwatch,
  Logo,
  NavItem,
  SearchInput,
  SectionHeader,
  TagSwatch,
} from '../components';
import {
  createList,
  deleteList,
  deleteSmartList,
  renameList,
  undo,
  updateSmartList,
  useLists,
  useNavCounts,
  useSmartLists,
  useTags,
  useToday,
} from '../data';
import { confirm } from '../components/confirm';
import { showToast } from '../components/Toast';
import { SEARCH_FOCUS_ID } from './ids';
import { useDraft } from './useDraft';
import { useUrlFilter } from './useUrlFilter';
import { SyncStatus, useAccountLine } from './SyncStatus';
import styles from './Sidebar.module.css';

const VIEWS = [
  { key: 'all', label: 'All tasks', icon: 'inbox' },
  { key: 'today', label: 'Today', icon: 'today' },
  { key: 'upcoming', label: 'Upcoming', icon: 'upcoming' },
] as const;

function sameView(a: ViewKey, b: ViewKey): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if ('list' in a && 'list' in b) return a.list === b.list;
  if ('smart' in a && 'smart' in b) return a.smart === b.smart;
  return false;
}

export function Sidebar() {
  const { serverName, username } = useAccountLine();
  const { pathname } = useLocation();
  const url = useUrlFilter();
  const { filter } = url;
  const today = useToday();
  const counts = useNavCounts(today);
  const lists = useLists();
  const smartLists = useSmartLists();
  const tags = useTags();
  const navigate = useNavigate();
  const onCalendar = pathname.startsWith('/calendar');
  const onTasks = pathname.startsWith('/tasks');
  const [adding, setAdding] = useState(false);
  // The box keeps what is typed while focused; the URL follows (router updates land a beat late).
  const search = useDraft(filter.search, (v) => url.setSearch(v), { commitOnChange: true });

  const hrefFor = (view: ViewKey) => `/tasks?${url.paramsFor({ view }).toString()}`;
  const viewActive = (view: ViewKey) => onTasks && sameView(filter.view, view);

  return (
    <>
      <Logo className={styles.logo} />
      <SearchInput
        id={SEARCH_FOCUS_ID}
        label="Search tasks"
        hint="/"
        value={search.value}
        onFocus={search.onFocus}
        onBlur={search.onBlur}
        onChange={(e) => search.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            search.onChange('');
            e.currentTarget.blur();
          }
        }}
      />
      <nav aria-label="Views" className={styles.views}>
        {VIEWS.map((v) => (
          <NavItem
            key={v.key}
            to={hrefFor(v.key)}
            active={viewActive(v.key)}
            icon={<Icon name={v.icon} size={18} />}
            count={counts[v.key]}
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
            <IconButton
              aria-label="New list"
              size={28}
              tone="muted"
              aria-expanded={adding}
              onClick={() => setAdding(true)}
            >
              <Icon name="plus" size={16} strokeWidth={2} />
            </IconButton>
          }
        />
        {adding && (
          <InlineName
            label="New list name"
            placeholder="List name"
            onCancel={() => setAdding(false)}
            onSubmit={async (name) => {
              setAdding(false);
              const id = await createList(name);
              void navigate(hrefFor({ list: id }));
            }}
          />
        )}
        {lists.map((l) => (
          <ListRow
            key={l.id}
            list={l}
            count={counts.lists[l.id] ?? 0}
            active={viewActive({ list: l.id })}
            href={hrefFor({ list: l.id })}
            onDeleted={() => {
              if (viewActive({ list: l.id })) void navigate('/tasks', { replace: true });
            }}
          />
        ))}
        {smartLists.map((s) => (
          <SmartRow
            key={s.id}
            smart={s}
            count={counts.smart[s.id] ?? 0}
            active={viewActive({ smart: s.id })}
            href={hrefFor({ smart: s.id })}
            onDeleted={() => {
              if (viewActive({ smart: s.id })) void navigate('/tasks', { replace: true });
            }}
          />
        ))}
      </div>

      <div className={styles.group}>
        <SectionHeader variant="sidebar" title="Tags" className={styles.tagsHeader} />
        {tags.map((t) => {
          const pressed = filter.tagIds.includes(t.id);
          return (
            <NavItem
              key={t.id}
              size="tag"
              active={pressed}
              aria-pressed={pressed}
              icon={<TagSwatch color={t.color} />}
              count={counts.tags[t.id] ?? 0}
              onClick={() => url.toggleTag(t.id)}
            >
              #{t.name}
            </NavItem>
          );
        })}
      </div>

      <div className={styles.footer}>
        <Icon name="server" size={18} className={styles.serverIcon} />
        <div className={styles.server}>
          <Link
            to="/settings#account"
            className={styles.host}
            data-testid="account-line"
            title="Account settings"
          >
            {username ? `${serverName} · ${username}` : serverName}
          </Link>
          <SyncStatus />
        </div>
        <Link to="/settings" aria-label="Settings" className={styles.gear}>
          <Icon name="gear" size={18} />
        </Link>
      </div>
    </>
  );
}

/** A one-line text field for naming a list: Enter saves, Escape cancels. */
function InlineName({
  label,
  initial = '',
  placeholder,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  placeholder?: string;
  onSubmit: (name: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = text.trim();
    if (save && name && name !== initial) void onSubmit(name);
    else onCancel();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  };
  return (
    <input
      ref={ref}
      className={styles.inline}
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKey}
      onBlur={() => finish(false)}
    />
  );
}

interface MenuProps {
  name: string;
  onRename: () => void;
  onDelete: () => void;
}

/** "…" button that opens a small Rename / Delete menu. */
function RowMenu({ name, onRename, onDelete }: MenuProps) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={styles.menuWrap}>
      <button
        ref={btn}
        type="button"
        className={styles.menuBtn}
        aria-label={`Options for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div
          id={id}
          ref={menu}
          role="menu"
          aria-label={`${name} options`}
          className={styles.menu}
          onKeyDown={onMenuKey}
        >
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => {
              close(false);
              onRename();
            }}
          >
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className={`${styles.menuItem} ${styles.menuDanger}`}
            onClick={() => {
              close(false);
              onDelete();
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function ListRow({
  list,
  count,
  active,
  href,
  onDeleted,
}: {
  list: List;
  count: number;
  active: boolean;
  href: string;
  onDeleted: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const isInbox = list.id === INBOX_LIST_ID;
  if (renaming) {
    return (
      <InlineName
        label={`Rename list ${list.name}`}
        initial={list.name}
        onCancel={() => setRenaming(false)}
        onSubmit={async (name) => {
          setRenaming(false);
          await renameList(list.id, name);
        }}
      />
    );
  }
  return (
    <div className={styles.rowWrap}>
      <NavItem to={href} size="list" active={active} icon={<ListSwatch />} count={count}>
        {list.name}
      </NavItem>
      {!isInbox && (
        <RowMenu
          name={list.name}
          onRename={() => setRenaming(true)}
          onDelete={async () => {
            const ok = await confirm({
              title: `Delete “${list.name}”?`,
              body: 'Its tasks move to the Inbox.',
              confirmLabel: 'Delete',
              danger: true,
            });
            if (!ok) return;
            await deleteList(list.id);
            onDeleted();
            showToast({
              message: 'List deleted',
              action: { label: 'Undo', onClick: () => void undo() },
              timeoutMs: 8000,
            });
          }}
        />
      )}
    </div>
  );
}

function SmartRow({
  smart,
  count,
  active,
  href,
  onDeleted,
}: {
  smart: SmartList;
  count: number;
  active: boolean;
  href: string;
  onDeleted: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  if (renaming) {
    return (
      <InlineName
        label={`Rename saved list ${smart.name}`}
        initial={smart.name}
        onCancel={() => setRenaming(false)}
        onSubmit={async (name) => {
          setRenaming(false);
          await updateSmartList(smart.id, { name });
        }}
      />
    );
  }
  return (
    <div className={styles.rowWrap}>
      <NavItem
        to={href}
        size="list"
        active={active}
        icon={<Icon name="sliders" size={14} className={styles.smartIcon} />}
        count={count}
      >
        {smart.name}
      </NavItem>
      <RowMenu
        name={smart.name}
        onRename={() => setRenaming(true)}
        onDelete={async () => {
          const ok = await confirm({
            title: `Delete “${smart.name}”?`,
            body: 'The saved filter is removed. Your tasks are not affected.',
            confirmLabel: 'Delete',
            danger: true,
          });
          if (!ok) return;
          await deleteSmartList(smart.id);
          onDeleted();
          showToast({
            message: 'Saved list deleted',
            action: { label: 'Undo', onClick: () => void undo() },
            timeoutMs: 8000,
          });
        }}
      />
    </div>
  );
}
