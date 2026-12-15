import { useCallback, type ReactNode } from 'react';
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
  if (buckets.length === 0) return null;
  return (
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
  );
}
