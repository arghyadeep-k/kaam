import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { Bucket, ISODate, TaskView } from '@kaam/shared';
import { VirtualGroups, type RowInfo } from '../../components';
import { TaskRow } from './TaskRow';

const taskKey = (v: TaskView) => v.task.id;

/**
 * The bucketed groups of task cards shared by Today and the Lists tab. Only the rows near the
 * viewport are rendered; `scroller` is the element that scrolls them.
 */
export function TaskGroups({
  buckets,
  today,
  scroller,
  fades,
}: {
  buckets: Bucket[];
  today: ISODate;
  scroller: HTMLElement | null;
  /** Completed tasks are hidden here: a lingering one fades out. */
  fades: boolean;
}) {
  const renderItem = useCallback(
    (v: TaskView, info: RowInfo): ReactNode => (
      <TaskRow view={v} today={today} pos={info.pos} size={info.size} fades={fades} />
    ),
    [today, fades],
  );
  // A focused row that leaves (a completed task after its linger) hands focus to the next row's
  // checkbox, else the previous one, so keyboard and switch users do not land on <body>.
  const focused = useRef<string | null>(null);
  const prevIds = useRef<string[]>([]);
  useEffect(() => {
    const ids = buckets.flatMap((b) => b.items.map((v) => v.task.id));
    const prev = prevIds.current;
    prevIds.current = ids;
    const id = focused.current;
    if (!id || ids.includes(id) || !prev.includes(id)) return;
    focused.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const i = prev.indexOf(id);
    const next =
      prev.slice(i + 1).find((x) => ids.includes(x)) ??
      prev
        .slice(0, i)
        .reverse()
        .find((x) => ids.includes(x));
    if (!next) {
      // The last row left: the Add button, else the screen heading.
      const fallback =
        document.querySelector<HTMLElement>('button[aria-label^="Add"]') ??
        document.querySelector<HTMLElement>('h1');
      if (fallback && !fallback.matches('button')) fallback.tabIndex = -1;
      fallback?.focus();
      return;
    }
    let tries = 0;
    const tick = () => {
      const el = document.querySelector<HTMLElement>(`[data-task-id="${next}"] [role="checkbox"]`);
      if (el) el.focus();
      else if (++tries < 30) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [buckets]);
  if (buckets.length === 0) return null;
  return (
    // display: contents keeps the wrapper out of the layout; it only watches which row has focus.
    <div
      style={{ display: 'contents' }}
      onBlurCapture={(e) => {
        const to = e.relatedTarget as HTMLElement | null;
        if ((e.target as HTMLElement).isConnected && !to?.closest?.('[data-task-id]'))
          focused.current = null;
      }}
      onFocusCapture={(e) => {
        focused.current =
          (e.target as HTMLElement).closest<HTMLElement>('[data-task-id]')?.dataset.taskId ?? null;
      }}
    >
      <VirtualGroups
        groups={buckets}
        itemKey={taskKey}
        renderItem={renderItem}
        scroller={scroller}
        headerVariant="phone"
        radius={14}
        groupGap={20}
        estimateRow={66}
        estimateHeader={36}
      />
    </div>
  );
}
