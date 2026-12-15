import { memo, useRef, useState } from 'react';
import { formatTime, phoneMeta, type ISODate, type TaskView } from '@kaam/shared';
import { Checkbox, TagPill, cx, useLeaveAnimation } from '../../components';
import { useTaskActions } from '../../app/useTaskActions';
import { useLingerPhase } from '../../data';
import { usePhoneActions } from './PhoneFrame';
import { REVEAL_WIDTH, classifyMove, rowOffset, rowSwipeOutcome } from './swipe';
import styles from './TaskRow.module.css';

export interface TaskRowProps {
  view: TaskView;
  today: ISODate;
  /** card: the Today/Lists groups. agenda: the Calendar day sheet (list and time only, no date). */
  variant?: 'card' | 'agenda';
  /** Draws the divider above the row. */
  divider?: boolean;
  /** Position and count within a list, which makes the row a list item. */
  pos?: number;
  size?: number;
  /** The list hides completed tasks, so a lingering one plays the leaving animation. */
  fades?: boolean;
}

export function rowMeta(view: TaskView, today: ISODate, variant: 'card' | 'agenda'): string {
  const list = view.list?.name ?? 'Inbox';
  if (variant === 'agenda')
    return view.task.dueTime ? `${list} · ${formatTime(view.task.dueTime)}` : list;
  return phoneMeta(list, view.task.dueDate, view.task.dueTime, today);
}

export const TaskRow = memo(function TaskRow({
  view,
  today,
  variant = 'card',
  divider,
  pos,
  size,
  fades,
}: TaskRowProps) {
  const { task } = view;
  const actions = useTaskActions();
  const phase = useLingerPhase(task.id);
  const leaving = !!fades && phase === 'leaving';
  const rowRef = useRef<HTMLDivElement>(null);
  useLeaveAnimation(rowRef, leaving);
  const { openTask } = usePhoneActions();
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    axis: 'none' | 'horizontal' | 'vertical';
  } | null>(null);
  const swallowClick = useRef(false);

  const offset = dragging ? rowOffset(dx, revealed) : revealed ? -REVEAL_WIDTH : 0;

  const finish = (commit: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    setDragging(false);
    if (g.axis !== 'horizontal') return;
    swallowClick.current = true;
    setTimeout(() => (swallowClick.current = false), 0);
    if (!commit) return;
    switch (rowSwipeOutcome(dx, revealed)) {
      case 'reveal-delete':
        setRevealed(true);
        break;
      case 'close':
        setRevealed(false);
        break;
      case 'toggle-done':
        actions.toggleWithUndo(task.id, !task.done);
        break;
    }
    setDx(0);
  };

  return (
    <div
      ref={rowRef}
      data-task-id={task.id}
      className={cx(
        styles.row,
        styles[variant],
        divider && styles.divider,
        leaving && styles.leaving,
      )}
      data-testid="task-row"
      {...(pos !== undefined && size !== undefined
        ? { role: 'listitem', 'aria-posinset': pos, 'aria-setsize': size }
        : {})}
    >
      {offset < 0 && (
        <div className={styles.actionDelete}>
          <button
            type="button"
            className={styles.deleteBtn}
            tabIndex={revealed ? 0 : -1}
            aria-label={`Delete task: ${task.title}`}
            onClick={() => void actions.removeNow(task.id)}
          >
            Delete
          </button>
        </div>
      )}
      {offset > 0 && (
        <div className={styles.actionDone} aria-hidden="true">
          {task.done ? 'Not done' : 'Done'}
        </div>
      )}
      <div
        className={cx(styles.fg, dragging && styles.dragging)}
        style={{ transform: offset ? `translateX(${offset}px)` : undefined }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: 'none' };
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.id !== e.pointerId) return;
          const mx = e.clientX - g.x;
          const my = e.clientY - g.y;
          if (g.axis === 'none') {
            g.axis = classifyMove(mx, my);
            if (g.axis === 'horizontal') {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setDragging(true);
            }
          }
          if (g.axis === 'horizontal') setDx(mx);
        }}
        onPointerUp={() => finish(true)}
        onPointerCancel={() => finish(false)}
      >
        <Checkbox
          size="lg"
          className={styles.check}
          checked={task.done}
          aria-label={task.done ? `Mark not done: ${task.title}` : `Mark done: ${task.title}`}
          onCheckedChange={(v) => actions.toggle(task.id, v)}
        />
        <button
          type="button"
          className={styles.body}
          onClick={() => {
            if (swallowClick.current) return;
            if (revealed) setRevealed(false);
            else openTask(task.id);
          }}
        >
          <span className={cx(styles.title, task.done && styles.done)}>{task.title}</span>
          <span className={styles.meta}>
            <span>{rowMeta(view, today, variant)}</span>
            {view.tags.map((t) => (
              <TagPill key={t.id} color={t.color}>
                {t.name}
              </TagPill>
            ))}
          </span>
        </button>
      </div>
    </div>
  );
});
