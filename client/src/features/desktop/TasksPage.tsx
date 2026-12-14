import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  bucketize,
  headerDate,
  summaryText,
  viewTitle,
  type ID,
  type TaskFilter,
} from '@kaam/shared';
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  IconButton,
  SectionHeader,
  Segmented,
  TagChip,
  Icon,
} from '../../components';
import { DesktopShell } from '../../app/DesktopShell';
import { Sidebar } from '../../app/Sidebar';
import { useLists, useSmartLists, useTags, useTaskViews, useToday } from '../../data';
import { DesktopProviders } from './DesktopProviders';
import { useTaskActions, useTaskView } from './hooks';
import { QuickAdd } from './QuickAdd';
import { useShortcut } from './shortcuts';
import { TaskDetails } from './TaskDetails';
import { TaskRow, type RowActions } from './TaskRow';
import { useUrlFilter } from './useUrlFilter';
import { useUi } from './ui';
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

function TasksInner() {
  const today = useToday();
  const url = useUrlFilter();
  const { filter, sel } = url;
  const lists = useLists();
  const smartLists = useSmartLists();
  const tags = useTags();
  const { toast } = useUi();
  const taskActions = useTaskActions();

  const views = useTaskViews(filter, today);
  const baseFilter = useMemo(() => ({ ...filter, tagIds: [] }), [filter]);
  const base = useTaskViews(baseFilter, today);
  const groups = useMemo(() => bucketize(views, today), [views, today]);
  const selView = useTaskView(sel);

  const quickRef = useRef<HTMLInputElement>(null);
  const [flashId, setFlashId] = useState<ID | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  // Latest values for callbacks that must stay referentially stable.
  const live = useRef({ ids: [] as ID[], sel });
  useEffect(() => {
    live.current = { ids: views.map((v) => v.task.id), sel };
  });

  const { setSel } = url;
  const focusRow = useCallback((id: ID) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(`task-title-${id}`);
      el?.focus();
      el?.scrollIntoView?.({ block: 'nearest' });
    });
  }, []);

  const rowActions = useMemo<RowActions>(
    () => ({
      select: (id) => setSel(id),
      toggle: (id, done) => taskActions.toggle(id, done),
      move: (id, delta) => {
        const { ids } = live.current;
        const i = ids.indexOf(id);
        const next = ids[i + delta];
        if (next) {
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
    }),
    [setSel, taskActions, focusRow],
  );

  const step = (delta: 1 | -1) => {
    const { ids, sel: cur } = live.current;
    if (ids.length === 0) return;
    const i = cur ? ids.indexOf(cur) : -1;
    const next = i === -1 ? (delta === 1 ? ids[0] : ids[ids.length - 1]) : ids[i + delta];
    if (next) {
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
    if (selView) taskActions.toggle(selView.task.id, !selView.task.done);
  });
  useShortcut('escape', () => {
    if (sel) setSel(null);
  });

  const onAdded = (id: ID) => {
    setFlashId(id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 1800);
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-task-id="${id}"]`);
      if (row) (row as HTMLElement).scrollIntoView?.({ block: 'nearest' });
      else toast({ message: 'Task added' });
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
    <DesktopShell sidebar={<Sidebar />} aside={aside} asideLabel="Task details">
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

      {groups.map((g) => (
        <section key={g.key} className={styles.group} aria-label={g.label}>
          <SectionHeader title={g.label} sub={g.sub} />
          <Card role="list" aria-label={`${g.label} tasks`}>
            {g.items.map((v) => (
              <TaskRow
                key={v.task.id}
                view={v}
                today={today}
                selected={v.task.id === sel}
                flash={v.task.id === flashId}
                actions={rowActions}
              />
            ))}
          </Card>
        </section>
      ))}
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
