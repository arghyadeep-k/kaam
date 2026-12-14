import { memo, type KeyboardEvent } from 'react';
import { dueLabel, type ID, type ISODate, type TaskView } from '@kaam/shared';
import { Checkbox, TagPill, cx } from '../../components';
import styles from './TaskRow.module.css';

/** Callbacks shared by every row. Keep this object stable so memoised rows do not re-render. */
export interface RowActions {
  select: (id: ID) => void;
  toggle: (id: ID, done: boolean) => void;
  /** Move the selection to the next (+1) or previous (-1) row. */
  move: (id: ID, delta: 1 | -1) => void;
  remove: (id: ID, title: string) => void;
  clear: () => void;
}

export interface TaskRowProps {
  view: TaskView;
  today: ISODate;
  selected: boolean;
  /** Briefly highlighted after quick-add. */
  flash: boolean;
  actions: RowActions;
}

/** Keyboard handling for one row; exported for tests. */
export function rowKeyDown(e: KeyboardEvent<HTMLElement>, view: TaskView, actions: RowActions) {
  const t = e.target as HTMLElement;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const { task } = view;
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      actions.move(task.id, 1);
      break;
    case 'ArrowUp':
      e.preventDefault();
      actions.move(task.id, -1);
      break;
    case ' ':
      // The title button would otherwise treat Space as a click and the checkbox as a double toggle.
      if (t.getAttribute('role') === 'checkbox') return;
      e.preventDefault();
      actions.select(task.id);
      actions.toggle(task.id, !task.done);
      break;
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      actions.remove(task.id, task.title);
      break;
    case 'Escape':
      actions.clear();
      break;
  }
}

function TaskRowImpl({ view, today, selected, flash, actions }: TaskRowProps) {
  const { task } = view;
  const isToday = task.dueDate === today && !task.done;
  return (
    // The row handles keys for the controls inside it; the controls themselves are real buttons.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="listitem"
      data-task-id={task.id}
      aria-current={selected ? 'true' : undefined}
      className={cx(styles.row, selected && styles.selected, flash && styles.flash)}
      onKeyDown={(e) => rowKeyDown(e, view, actions)}
    >
      <Checkbox
        checked={task.done}
        aria-label={`${task.done ? 'Mark not done' : 'Mark done'}: ${task.title}`}
        onCheckedChange={(v) => actions.toggle(task.id, v)}
      />
      <button
        type="button"
        id={`task-title-${task.id}`}
        className={cx(styles.title, task.done && styles.done)}
        onClick={() => actions.select(task.id)}
      >
        {task.title}
      </button>
      <span className={styles.tags}>
        {view.tags.map((t) => (
          <TagPill key={t.id} color={t.color}>
            {t.name}
          </TagPill>
        ))}
      </span>
      <span className={styles.list}>{view.list?.name}</span>
      <span className={cx(styles.due, isToday && styles.dueToday)}>
        {dueLabel(task.dueDate, task.dueTime, today)}
      </span>
    </div>
  );
}

export const TaskRow = memo(TaskRowImpl);
