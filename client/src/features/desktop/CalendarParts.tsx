import { memo, useState, type DragEvent } from 'react';
import { Link } from 'react-router';
import {
  parseISODate,
  shortDate,
  weekdayShort,
  type ID,
  type ISODate,
  type TaskView,
} from '@kaam/shared';
import { Button, Icon, Modal, TagPill, VisuallyHidden, cx } from '../../components';
import { MAX_MONTH_PILLS, pillTitle, splitDay } from './calendarModel';
import styles from './Calendar.module.css';

export const DRAG_TYPE = 'application/x-kaam-task';

export function taskHref(v: TaskView): string {
  return `/tasks?sel=${encodeURIComponent(v.task.id)}${v.task.done ? '&done=1' : ''}`;
}

export function startDrag(e: DragEvent, v: TaskView) {
  e.dataTransfer.setData(DRAG_TYPE, v.task.id);
  e.dataTransfer.setData('text/plain', v.task.title);
  e.dataTransfer.effectAllowed = 'move';
}

export function isTaskDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);
}

export interface DropHandlers {
  setOver: (d: ISODate | null) => void;
  drop: (date: ISODate, id: ID) => void;
}

/** Props that make an element a drop target for a day. */
export function dropProps(date: ISODate, h: DropHandlers) {
  return {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!isTaskDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      h.setOver(date);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) h.setOver(null);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      h.setOver(null);
      if (!id) return;
      e.preventDefault();
      h.drop(date, id);
    },
  };
}

export const pillColor = (v: TaskView): string =>
  v.task.done ? 'var(--done-dot)' : (v.tags[0]?.color ?? 'var(--check)');

interface PillProps {
  view: TaskView;
  onMove: (v: TaskView) => void;
}

/** One task on a day: dot, title and a (hover/focus) "Move to…" button for keyboard rescheduling. */
export const CalPill = memo(function CalPill({ view, onMove }: PillProps) {
  const title = pillTitle(view);
  return (
    <div className={styles.pillWrap}>
      <Link
        to={taskHref(view)}
        title={title}
        data-pill={view.task.id}
        draggable
        onDragStart={(e) => startDrag(e, view)}
        className={cx(styles.pill, view.task.done && styles.pillDone)}
      >
        <span
          aria-hidden="true"
          className={styles.pillDot}
          style={{ background: pillColor(view) }}
        />
        <span className={styles.pillText}>{title}</span>
        {view.task.done && <VisuallyHidden>, done</VisuallyHidden>}
      </Link>
      <button
        type="button"
        className={styles.moveBtn}
        aria-label={`Move to… ${view.task.title}`}
        onClick={() => onMove(view)}
      >
        <Icon name="calendar" size={12} strokeWidth={2} />
      </button>
    </div>
  );
});

interface CellProps {
  date: ISODate;
  inMonth: boolean;
  col: number;
  lastRow: boolean;
  isToday: boolean;
  items: TaskView[];
  over: boolean;
  drops: DropHandlers;
  onMore: (date: ISODate) => void;
  onMove: (v: TaskView) => void;
}

export const DayCell = memo(function DayCell({
  date,
  inMonth,
  col,
  lastRow,
  isToday,
  items,
  over,
  drops,
  onMore,
  onMove,
}: CellProps) {
  const shown = items.slice(0, MAX_MONTH_PILLS);
  const more = items.length - shown.length;
  const dayNo = parseISODate(date).d;
  return (
    <div
      role="group"
      aria-label={shortDate(date, date)}
      data-date={date}
      className={cx(
        styles.cell,
        col < 6 && styles.cellRight,
        !lastRow && styles.cellBottom,
        !inMonth ? styles.cellOut : col >= 5 ? styles.cellWeekend : styles.cellIn,
        isToday && styles.cellToday,
        over && styles.dropOver,
      )}
      {...dropProps(date, drops)}
    >
      <div className={styles.numRow}>
        <span
          className={cx(styles.num, !inMonth && styles.numOut, isToday && styles.numToday)}
          aria-current={isToday ? 'date' : undefined}
        >
          {dayNo}
        </span>
      </div>
      {shown.map((v) => (
        <CalPill key={v.task.id} view={v} onMove={onMove} />
      ))}
      {more > 0 && (
        <button type="button" className={styles.more} onClick={() => onMore(date)}>
          +{more} more
        </button>
      )}
    </div>
  );
});

interface WeekColProps {
  date: ISODate;
  isToday: boolean;
  last: boolean;
  items: TaskView[];
  over: boolean;
  drops: DropHandlers;
  onMove: (v: TaskView) => void;
}

/** One day of the week view: every task, "All day" first, then timed tasks by time. */
export const WeekColumn = memo(function WeekColumn({
  date,
  isToday,
  last,
  items,
  over,
  drops,
  onMove,
}: WeekColProps) {
  const { allDay, timed } = splitDay(items);
  return (
    <div
      role="group"
      aria-label={shortDate(date, date)}
      data-date={date}
      className={cx(
        styles.weekCol,
        !last && styles.cellRight,
        isToday && styles.cellToday,
        over && styles.dropOver,
      )}
      {...dropProps(date, drops)}
    >
      <div className={styles.weekHead}>
        <span className={styles.weekDow}>{weekdayShort(date).toUpperCase()}</span>
        <span className={cx(styles.num, isToday && styles.numToday)}>{parseISODate(date).d}</span>
      </div>
      <div className={styles.weekBody}>
        {allDay.length > 0 && (
          <>
            <div className={styles.weekLabel}>All day</div>
            {allDay.map((v) => (
              <CalPill key={v.task.id} view={v} onMove={onMove} />
            ))}
          </>
        )}
        {timed.length > 0 && (
          <>
            {allDay.length > 0 && <div className={styles.weekLabel}>Timed</div>}
            {timed.map((v) => (
              <CalPill key={v.task.id} view={v} onMove={onMove} />
            ))}
          </>
        )}
      </div>
    </div>
  );
});

/** Every task of a day, opened from "+N more". */
export function DayDialog({
  date,
  items,
  onClose,
  onMove,
}: {
  date: ISODate;
  items: TaskView[];
  onClose: () => void;
  onMove: (v: TaskView) => void;
}) {
  return (
    <Modal title={shortDate(date, date)} wide onClose={onClose}>
      <ul className={styles.dayList}>
        {items.map((v) => (
          <li key={v.task.id}>
            <CalPill view={v} onMove={onMove} />
          </li>
        ))}
      </ul>
      <div className={styles.dialogActions}>
        <Button variant="outlineSoft" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}

/** Keyboard route to rescheduling: pick a date, then Move. */
export function MoveDialog({
  view,
  onMove,
  onClose,
}: {
  view: TaskView;
  onMove: (date: ISODate | null) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState<string>(view.task.dueDate ?? '');
  return (
    <Modal title="Move to…" onClose={onClose}>
      <form
        className={styles.moveForm}
        onSubmit={(e) => {
          e.preventDefault();
          if (date) onMove(date);
        }}
      >
        <p className={styles.moveTitle}>{view.task.title}</p>
        <label className={styles.moveLabel}>
          Date
          <input
            type="date"
            className={styles.moveInput}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <div className={styles.dialogActions}>
          {view.task.dueDate && (
            <Button variant="ghost" size="sm" onClick={() => onMove(null)}>
              Remove date
            </Button>
          )}
          <Button variant="outlineSoft" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" type="submit" disabled={!date}>
            Move
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** The Unscheduled panel card: draggable, with its own Move button. */
export const UnscheduledCard = memo(function UnscheduledCard({
  view,
  onMove,
}: {
  view: TaskView;
  onMove: (v: TaskView) => void;
}) {
  return (
    <div className={styles.card} draggable onDragStart={(e) => startDrag(e, view)}>
      <div className={styles.cardTop}>
        <Icon name="grip" size={14} className={styles.grip} />
        <Link to={taskHref(view)} data-card={view.task.id} className={styles.cardTitle}>
          {view.task.title}
        </Link>
      </div>
      <div className={styles.cardMeta}>
        <span>{view.list?.name}</span>
        {view.tags.map((t) => (
          <TagPill key={t.id} color={t.color}>
            {t.name}
          </TagPill>
        ))}
        <button
          type="button"
          className={styles.cardMove}
          aria-label={`Move to… ${view.task.title}`}
          onClick={() => onMove(view)}
        >
          Move to…
        </button>
      </div>
    </div>
  );
});
