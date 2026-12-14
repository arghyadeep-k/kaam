import { useCallback, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  DEFAULT_FILTER,
  addDays,
  groupByDate,
  monthParam,
  parseMonthParam,
  parseWeekParam,
  weekDays,
  type MonthKey,
  addMonthKey,
  monthDay,
  monthGrid,
  monthTitle,
  parseISODate,
  type ID,
  type ISODate,
  type TaskFilter,
  type TaskView,
} from '@kaam/shared';
import { Button, Icon, IconButton, Modal, Segmented, TagChip, showToast } from '../../components';
import { DesktopShell } from '../../app/DesktopShell';
import { Sidebar } from '../../app/Sidebar';
import { useTaskActions } from '../../app/useTaskActions';
import { useUrlFilter } from '../../app/useUrlFilter';
import { updateTask, useTags, useTaskViews, useToday } from '../../data';
import {
  DayCell,
  DayDialog,
  MoveDialog,
  UnscheduledCard,
  WeekColumn,
  type DropHandlers,
} from './CalendarParts';
import { DesktopProviders } from './DesktopProviders';
import { FeedBox } from './FeedBox';
import { QuickAdd } from './QuickAdd';
import { useShortcut } from './shortcuts';
import styles from './Calendar.module.css';

const EMPTY: TaskView[] = [];

function weekTitle(days: ISODate[]): string {
  const first = days[0]!;
  const last = days[6]!;
  const y = parseISODate(last).y;
  return `${monthDay(first)} – ${monthDay(last)}, ${y}`;
}

function CalendarInner() {
  const today = useToday();
  const url = useUrlFilter();
  const { filter } = url;
  const tags = useTags();
  const [params, setParams] = useSearchParams();
  const { guard } = useTaskActions();

  const weekParam = parseWeekParam(params.get('week'));
  const isWeek = weekParam !== null;
  const todayParts = parseISODate(today);
  const parsedMonth = parseMonthParam(params.get('month'));
  const monthY = parsedMonth?.y ?? todayParts.y;
  const monthM = parsedMonth?.m ?? todayParts.m;
  const month: MonthKey = { y: monthY, m: monthM };

  // The calendar honours the tag filter and search, and shows completed tasks struck through.
  const { tagIds, mode, search } = filter;
  const calFilter = useMemo<TaskFilter>(
    () => ({ ...DEFAULT_FILTER, tagIds, mode, search, showDone: true }),
    [tagIds, mode, search],
  );
  const dated = useTaskViews(calFilter, today);
  const unschedFilter = useMemo<TaskFilter>(
    () => ({ ...calFilter, showDone: false, due: 'none' }),
    [calFilter],
  );
  const unscheduled = useTaskViews(unschedFilter, today).filter((v) => !v.task.done);
  const byDate = useMemo(() => groupByDate(dated), [dated]);

  const [over, setOver] = useState<ISODate | null>(null);
  const [moving, setMoving] = useState<TaskView | null>(null);
  const [dayOpen, setDayOpen] = useState<ISODate | null>(null);
  const [adding, setAdding] = useState(false);
  useShortcut('new', () => setAdding(true));

  const reschedule = useCallback(
    (id: ID, date: ISODate | null) => {
      void guard(
        updateTask(id, date === null ? { dueDate: null, dueTime: null } : { dueDate: date }),
      );
    },
    [guard],
  );
  const drops = useMemo<DropHandlers>(
    () => ({ setOver, drop: (date, id) => reschedule(id, date) }),
    [reschedule],
  );
  const gridRef = useRef<HTMLDivElement>(null);

  /**
   * After a Move from the dialog: focus the moved task where it now is. If its day is not on screen,
   * the next unscheduled card; failing that, the grid.
   */
  const focusMoved = (id: ID, date: ISODate | null, fallbackCard: ID | null) => {
    let tries = 0;
    const tick = () => {
      // On its new day (the old pill is still there until the store has caught up).
      const sel =
        date === null ? `[data-card="${id}"]` : `[data-date="${date}"] [data-pill="${id}"]`;
      const el = document.querySelector<HTMLElement>(sel);
      if (el) return el.focus();
      if (++tries < 15) return void requestAnimationFrame(tick);
      const card = fallbackCard
        ? document.querySelector<HTMLElement>(`[data-card="${fallbackCard}"]`)
        : null;
      (card ?? gridRef.current)?.focus();
    };
    requestAnimationFrame(tick);
  };
  const onMove = useCallback((v: TaskView) => setMoving(v), [setMoving]);
  const onMore = useCallback((d: ISODate) => setDayOpen(d), [setDayOpen]);

  // ---- navigation (the URL keeps month / week; the tag filter rides along) ----
  const go = (next: { month?: MonthKey; week?: ISODate }) => {
    const p = new URLSearchParams(params);
    p.delete('month');
    p.delete('week');
    if (next.week) p.set('week', next.week);
    else if (next.month) p.set('month', monthParam(next.month));
    setParams(p);
  };
  const days = weekParam ? weekDays(weekParam) : [];
  const step = (delta: 1 | -1) => {
    if (weekParam) go({ week: addDays(weekParam, delta * 7) });
    else go({ month: addMonthKey(month.y, month.m, delta) });
  };
  const goToday = () => {
    if (isWeek) go({ week: today });
    else go({ month: { y: todayParts.y, m: todayParts.m } });
  };
  const showMonth = () => {
    if (weekParam) {
      const p = parseISODate(weekParam);
      go({ month: { y: p.y, m: p.m } });
    }
  };
  const showWeek = () => {
    if (isWeek) return;
    const inThisMonth = month.y === todayParts.y && month.m === todayParts.m;
    go({ week: inThisMonth ? today : `${monthParam(month)}-01` });
  };

  const title = isWeek ? weekTitle(days) : monthTitle(month.y, month.m);
  const cells = isWeek ? [] : monthGrid(monthY, monthM);
  const tagNames = filter.tagIds
    .map((id) => tags.find((t) => t.id === id)?.name)
    .filter((n): n is string => !!n);
  const layout = isWeek ? 'week' : 'month';
  const listParams = url.paramsFor({ view: 'all' });

  const aside = (
    <>
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>Unscheduled</h2>
        <p className={styles.panelNote}>Drag a task onto a day to give it a due date.</p>
      </div>
      <div className={styles.cards}>
        {unscheduled.length === 0 && <p className={styles.emptyNote}>Nothing unscheduled.</p>}
        {unscheduled.map((v) => (
          <UnscheduledCard key={v.task.id} view={v} onMove={onMove} />
        ))}
      </div>
      <FeedBox tagNames={tagNames} mode={filter.mode} />
    </>
  );

  return (
    <DesktopShell
      sidebar={<Sidebar />}
      aside={aside}
      asideLabel="Unscheduled tasks"
      variant="calendar"
    >
      <div className={styles.top}>
        <div className={styles.titleRow}>
          <h1 className={styles.h1} aria-live="polite">
            {title}
          </h1>
          <div className={styles.navBtns}>
            <IconButton
              bordered
              size={36}
              tone="ink"
              aria-label={isWeek ? 'Previous week' : 'Previous month'}
              onClick={() => step(-1)}
            >
              <Icon name="chevron-left" size={18} />
            </IconButton>
            <IconButton
              bordered
              size={36}
              tone="ink"
              aria-label={isWeek ? 'Next week' : 'Next month'}
              onClick={() => step(1)}
            >
              <Icon name="chevron-right" size={18} />
            </IconButton>
          </div>
          <button type="button" className={styles.todayBtn} onClick={goToday}>
            Today
          </button>
        </div>
        <div className={styles.tools}>
          <Segmented
            aria-label="Layout"
            value={layout}
            onChange={(v) => (v === 'month' ? showMonth() : showWeek())}
            items={[
              { value: 'list', label: 'List', href: `/tasks?${listParams.toString()}` },
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
            ]}
          />
          <Button variant="primary" size="md" plus onClick={() => setAdding(true)}>
            New task
          </Button>
        </div>
      </div>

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
        {filter.tagIds.length > 0 && (
          <button type="button" className={styles.clear} onClick={url.clearTags}>
            Clear
          </button>
        )}
      </div>

      <div className={styles.scroll}>
        <div className={styles.gridBox}>
          {isWeek ? (
            <div ref={gridRef} tabIndex={-1} className={styles.week} aria-label={title}>
              {days.map((d, i) => (
                <WeekColumn
                  key={d}
                  date={d}
                  isToday={d === today}
                  last={i === 6}
                  items={byDate.get(d) ?? EMPTY}
                  over={over === d}
                  drops={drops}
                  onMove={onMove}
                />
              ))}
            </div>
          ) : (
            <>
              <div aria-hidden="true" className={styles.dows}>
                {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div ref={gridRef} tabIndex={-1} className={styles.grid} aria-label={title}>
                {cells.map((c, i) => (
                  <DayCell
                    key={c.date}
                    date={c.date}
                    inMonth={c.inMonth}
                    col={i % 7}
                    lastRow={i >= cells.length - 7}
                    isToday={c.date === today}
                    items={byDate.get(c.date) ?? EMPTY}
                    over={over === c.date}
                    drops={drops}
                    onMore={onMore}
                    onMove={onMove}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {dayOpen && (
        <DayDialog
          date={dayOpen}
          items={byDate.get(dayOpen) ?? EMPTY}
          onClose={() => setDayOpen(null)}
          onMove={(v) => {
            setDayOpen(null);
            setMoving(v);
          }}
        />
      )}
      {moving && (
        <MoveDialog
          view={moving}
          onClose={() => setMoving(null)}
          onMove={(date) => {
            const i = unscheduled.findIndex((u) => u.task.id === moving.task.id);
            const next = unscheduled[i + 1] ?? unscheduled[i - 1];
            const nextId = next && next.task.id !== moving.task.id ? next.task.id : null;
            reschedule(moving.task.id, date);
            setMoving(null);
            focusMoved(moving.task.id, date, nextId);
          }}
        />
      )}
      {adding && (
        <Modal title="New task" onClose={() => setAdding(false)}>
          <QuickAdd
            today={today}
            onAdded={() => {
              setAdding(false);
              showToast({ message: 'Task added' });
            }}
          />
        </Modal>
      )}
    </DesktopShell>
  );
}

export function CalendarPage() {
  return (
    <DesktopProviders>
      <CalendarInner />
    </DesktopProviders>
  );
}
