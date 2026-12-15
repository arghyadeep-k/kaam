import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  bucketize,
  headerDate,
  summaryText,
  viewTitle,
  type ID,
  type TaskFilter,
  type TaskView,
} from '@kaam/shared';
import {
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  Segmented,
  TagChip,
  Icon,
  VirtualGroups,
  showToast,
  type RowInfo,
  type VirtualGroupsHandle,
} from '../../components';
import { DesktopShell } from '../../app/DesktopShell';
import { Sidebar } from '../../app/Sidebar';
import { useTaskActions } from '../../app/useTaskActions';
import { useUrlFilter } from '../../app/useUrlFilter';
import { useLists, useSmartLists, useTags, useTaskViews, useToday } from '../../data';
import { DesktopProviders } from './DesktopProviders';
import { useTaskView } from './hooks';
import { QuickAdd } from './QuickAdd';
import { useShortcut } from './shortcuts';
import { TaskDetails } from './TaskDetails';
import { TaskRow, type RowActions } from './TaskRow';
import styles from './TasksPage.module.css';

export function emptyCopy(filter: TaskFilter): { title: string; body: string } {
  const filtered =
    filter.tagIds.length > 0 ||
    filter.listIds.length > 0 ||
    filter.due !== 'any' ||
    filter.search.trim() !== '';
  if (filtered) {
    return {
      title: 'No tasks match this filter',
      body: 'Switch to Any, pick another list, or clear the tags.',
    };
  }
  if (filter.view === 'today') {
    return { title: 'Nothing due today', body: 'Enjoy the quiet, or add a task above.' };
  }
  if (filter.view === 'upcoming') {
    return { title: 'Nothing coming up', body: 'Tasks with a future due date show up here.' };
  }
  return { title: 'No tasks yet', body: 'Type in the box above to add your first one.' };
}

/** Below this width the details panel no longer fits beside the list and opens as a drawer. */
const DETAILS_INLINE_MIN = 1128;
const taskKey = (v: TaskView) => v.task.id;

function TasksInner() {
  const today = useToday();
  const url = useUrlFilter();
  const { filter, sel } = url;
  const lists = useLists();
  const smartLists = useSmartLists();
  const tags = useTags();
  const taskActions = useTaskActions();

  const views = useTaskViews(filter, today, sel);
  const baseFilter = useMemo(() => ({ ...filter, tagIds: [] }), [filter]);
  const base = useTaskViews(baseFilter, today, sel);
  // Rows inside a group stay in time order (see sortViews): the group is a day, the order is the day's.
  const groups = useMemo(() => bucketize(views, today), [views, today]);
  const selView = useTaskView(sel);

  const quickRef = useRef<HTMLInputElement>(null);
  const [flashId, setFlashId] = useState<ID | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  // Latest values for callbacks that must stay referentially stable.
  const live = useRef({
    ids: [] as ID[],
    sel,
    groups: [] as { key: string; label: string; ids: ID[] }[],
  });
  useEffect(() => {
    live.current = {
      ids: views.map((v) => v.task.id),
      sel,
      groups: groups.map((g) => ({
        key: g.key,
        label: g.label,
        ids: g.items.map((v) => v.task.id),
      })),
    };
  });
  // Where the last j/k/arrow/Home/End put the selection. The URL (and so `sel`) catches up a render
  // or two later; fast key presses must build on this, not on the stale value.
  const cursor = useRef<{ id: ID | null; at: number }>({ id: null, at: 0 });
  const moveCursor = useCallback((id: ID) => {
    cursor.current = { id, at: performance.now() };
  }, []);
  const currentSel = () =>
    performance.now() - cursor.current.at < 500 ? cursor.current.id : live.current.sel;

  const { setSel } = url;
  const list = useRef<VirtualGroupsHandle>(null);
  const [activeId, setActiveId] = useState<ID | null>(null);
  // The list has one Tab stop: the selected row, else the last row that had focus, else the first.
  const firstId = views[0]?.task.id ?? null;
  const has = (id: ID | null) => !!id && views.some((v) => v.task.id === id);
  const tabId = has(sel) ? sel : has(activeId) ? activeId : firstId;

  // Rows outside the window are not in the DOM: scroll to one, then focus it once it is.
  const focusRow = useCallback((id: ID) => {
    list.current?.scrollToKey(id);
    let tries = 0;
    const tick = () => {
      const el = document.getElementById(`task-title-${id}`);
      if (el) {
        el.focus();
        el.scrollIntoView?.({ block: 'nearest' });
      } else if (++tries < 30) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, []);

  // A row that had focus and then leaves the list (a completed task after its linger) must not
  // drop focus to <body>: it goes to the next row, else the previous one, else quick add.
  // `held` is the row that has focus right now: cleared when focus leaves the rows on purpose, but
  // not when the focused row is simply removed (browsers fire no blur for that).
  const held = useRef<ID | null>(null);
  useEffect(() => {
    const onOut = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      const to = e.relatedTarget as HTMLElement | null;
      if (t?.isConnected && !to?.closest?.('[data-task-id]')) held.current = null;
    };
    document.addEventListener('focusout', onOut);
    return () => document.removeEventListener('focusout', onOut);
  }, []);
  const prevIds = useRef<ID[]>([]);
  useEffect(() => {
    const ids = views.map((v) => v.task.id);
    const prev = prevIds.current;
    prevIds.current = ids;
    const gone = held.current;
    if (!gone || ids.includes(gone) || !prev.includes(gone)) return;
    held.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const i = prev.indexOf(gone);
    const next =
      prev.slice(i + 1).find((x) => ids.includes(x)) ??
      prev
        .slice(0, i)
        .reverse()
        .find((x) => ids.includes(x));
    if (next) focusRow(next);
    else quickRef.current?.focus();
  }, [views, focusRow]);

  const rowActions = useMemo<RowActions>(
    () => ({
      select: (id) => {
        moveCursor(id);
        setSel(id);
      },
      toggle: (id, done) => taskActions.toggle(id, done),
      move: (id, delta) => {
        const { ids } = live.current;
        const i = ids.indexOf(currentSel() ?? id);
        const next = ids[(i === -1 ? ids.indexOf(id) : i) + delta];
        if (next) {
          moveCursor(next);
          setSel(next);
          focusRow(next);
        }
      },
      jump: (to) => {
        const { ids } = live.current;
        const next = to === 'first' ? ids[0] : ids[ids.length - 1];
        if (next) {
          moveCursor(next);
          setSel(next);
          focusRow(next);
        }
      },
      remove: (id, title) => {
        void taskActions.remove(id, title).then((gone) => {
          if (gone && live.current.sel === id) setSel(null);
        });
      },
      clear: () => setSel(null),
      activate: (id) => {
        held.current = id;
        setActiveId(id);
      },
    }),
    [setSel, taskActions, focusRow, moveCursor],
  );

  const step = (delta: 1 | -1) => {
    const { ids } = live.current;
    if (ids.length === 0) return;
    const cur = currentSel();
    const i = cur ? ids.indexOf(cur) : -1;
    const next = i === -1 ? (delta === 1 ? ids[0] : ids[ids.length - 1]) : ids[i + delta];
    if (next) {
      moveCursor(next);
      setSel(next);
      focusRow(next);
    }
  };
  const focusQuick = () => {
    quickRef.current?.focus();
    quickRef.current?.select();
  };
  useShortcut('new', focusQuick);
  useShortcut('next', () => step(1));
  useShortcut('prev', () => step(-1));
  useShortcut('toggle', () => {
    // The task the last key press selected, even if the URL has not caught up yet.
    const id = currentSel();
    const v = id ? views.find((x) => x.task.id === id) : undefined;
    if (v) taskActions.toggle(v.task.id, !v.task.done);
  });
  useShortcut('escape', () => {
    if (sel) setSel(null);
  });

  const onAdded = (id: ID) => {
    setFlashId(id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1800);
    requestAnimationFrame(() => {
      // The page does not scroll: the quick-add field stays where the user is typing. A row that
      // is on screen just flashes; one that is not gets a toast that takes you to it.
      const row = document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
      if (row) {
        const r = row.getBoundingClientRect();
        if (r.top >= 0 && r.bottom <= window.innerHeight) return;
      }
      const group = live.current.groups.find((g) => g.ids.includes(id));
      showToast({
        message: group ? `Added to ${group.label}` : 'Task added',
        ...(group
          ? {
              action: {
                label: 'Show',
                onClick: () => {
                  moveCursor(id);
                  setSel(id);
                  focusRow(id);
                },
              },
            }
          : {}),
      });
    });
  };

  const selectedTagNames = filter.tagIds
    .map((id) => tags.find((t) => t.id === id)?.name)
    .filter((n): n is string => !!n);
  const summary = summaryText(
    views.length,
    base.length,
    base.filter((v) => !v.task.done).length,
    selectedTagNames,
    filter.mode,
  );
  const empty = emptyCopy(filter);

  const calendarParams = url.paramsFor({
    view: 'all',
    listIds: [],
    due: 'any',
    showDone: false,
  });
  const listParams = url.paramsFor();

  const renderRow = useCallback(
    (v: TaskView, info: RowInfo): ReactNode => (
      <TaskRow
        view={v}
        today={today}
        selected={v.task.id === sel}
        flash={v.task.id === flashId}
        tabStop={v.task.id === tabId}
        pos={info.pos}
        size={info.size}
        actions={rowActions}
        fades={!filter.showDone && v.task.id !== sel}
      />
    ),
    [today, sel, flashId, tabId, rowActions, filter.showDone],
  );

  const aside = sel ? (
    selView ? (
      <TaskDetails
        key={selView.task.id}
        view={selView}
        today={today}
        onClose={() => setSel(null)}
      />
    ) : (
      <>
        <div className={styles.missingHead}>
          <span className={styles.eyebrow}>Task details</span>
          <IconButton aria-label="Close details" onClick={() => setSel(null)}>
            <Icon name="x" size={18} />
          </IconButton>
        </div>
        <p className={styles.missing}>This task is not available on this device.</p>
      </>
    )
  ) : undefined;

  return (
    <DesktopShell
      sidebar={<Sidebar />}
      aside={aside}
      asideLabel="Task details"
      asideDrawerBelow={DETAILS_INLINE_MIN}
      onAsideClose={() => setSel(null)}
    >
      <div className={styles.top}>
        <div className={styles.heading}>
          <div className={styles.date}>{headerDate(today)}</div>
          <h1 className={styles.h1}>{viewTitle(filter.view, lists, smartLists)}</h1>
        </div>
        <div className={styles.tools}>
          <Segmented
            aria-label="Layout"
            value="list"
            items={[
              { value: 'list', label: 'List', href: `/tasks?${listParams.toString()}` },
              {
                value: 'calendar',
                label: 'Calendar',
                href: `/calendar?${calendarParams.toString()}`,
              },
            ]}
          />
          <Button variant="primary" size="md" plus onClick={focusQuick}>
            New task
          </Button>
        </div>
      </div>

      <QuickAdd today={today} inputRef={quickRef} onAdded={onAdded} />

      <div className={styles.chips}>
        <span className={styles.chipsLabel}>Filter by tag</span>
        {tags.map((t) => (
          <TagChip
            key={t.id}
            size="sm"
            color={t.color}
            pressed={filter.tagIds.includes(t.id)}
            onClick={() => url.toggleTag(t.id)}
          >
            #{t.name}
          </TagChip>
        ))}
        <span aria-hidden="true" className={styles.sep} />
        <Segmented
          size="mini"
          aria-label="Tag match"
          value={filter.mode}
          onChange={url.setMode}
          items={[
            { value: 'any', label: 'Any' },
            { value: 'all', label: 'All' },
          ]}
        />
        {filter.tagIds.length > 0 && (
          <button type="button" className={styles.clear} onClick={url.clearTags}>
            Clear
          </button>
        )}
      </div>
      <div className={styles.summaryRow}>
        <span className={styles.summary}>{summary}</span>
        {/* The checkbox is a button, which a label can name and activate. */}
        {/* eslint-disable-next-line jsx-a11y/label-has-associated-control */}
        <label className={styles.showDone}>
          <Checkbox
            size="sm"
            checked={filter.showDone}
            aria-label="Show completed"
            onCheckedChange={(v) => url.update({ showDone: v })}
          />
          Show completed
        </label>
      </div>

      {groups.length > 0 && (
        <VirtualGroups
          groups={groups}
          itemKey={taskKey}
          renderItem={renderRow}
          scroller="window"
          headerVariant="desktop"
          radius={12}
          groupGap={18}
          estimateRow={52}
          estimateHeader={40}
          keepKey={tabId}
          handleRef={list}
        />
      )}
      {groups.length === 0 && <EmptyState title={empty.title} body={empty.body} />}
    </DesktopShell>
  );
}

export function TasksPage() {
  return (
    <DesktopProviders>
      <TasksInner />
    </DesktopProviders>
  );
}
