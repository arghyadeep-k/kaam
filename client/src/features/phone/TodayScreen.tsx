import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { addDays, bucketize, headerDate } from '@kaam/shared';
import { SyncStatus } from '../../app/SyncStatus';
import { EmptyState, Icon, TagChip, cx } from '../../components';
import { useTags, useTaskViews, useToday } from '../../data';
import { useUrlFilter } from '../../app/useUrlFilter';
import { PhoneFrame } from './PhoneFrame';
import { TaskGroups } from './TaskGroups';
import styles from './phone.module.css';

/** Today: overdue plus the next 7 days (today, tomorrow, then "this week"), narrowed by the tag filter in the URL. */
export function TodayScreen() {
  const today = useToday();
  const { filter, active, filterSearch, update, toggleTag } = useUrlFilter();
  const tags = useTags();
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const { pathname } = useLocation();

  const views = useTaskViews({ ...filter, view: 'all', search: '' }, today);
  const buckets = useMemo(() => {
    const windowEnd = addDays(today, 6);
    return bucketize(
      views.filter((v) => v.task.dueDate !== null && v.task.dueDate <= windowEnd),
      today,
    );
  }, [views, today]);

  return (
    <PhoneFrame fab={{ label: 'Add task' }}>
      <div className={styles.syncLine}>
        <SyncStatus />
      </div>
      <header className={cx(styles.header, styles.headerTight)}>
        <div className={styles.headCol}>
          <div className={styles.kicker}>{headerDate(today)}</div>
          <h1 className={styles.h1}>Today</h1>
        </div>
        <Link
          to={{ pathname: '/filter', search: filterSearch }}
          state={{ from: pathname }}
          className={styles.squareLink}
          aria-label="Filter by tags and lists"
        >
          <Icon name="sliders" />
        </Link>
      </header>

      <div role="group" aria-label="Filter by tag" className={styles.chips}>
        <TagChip
          size="md"
          pressed={filter.tagIds.length === 0}
          onClick={() => update({ tagIds: [] })}
        >
          All
        </TagChip>
        {tags.map((t) => (
          <TagChip
            key={t.id}
            size="md"
            color={t.color}
            pressed={filter.tagIds.includes(t.id)}
            onClick={() => toggleTag(t.id)}
          >
            #{t.name}
          </TagChip>
        ))}
      </div>

      <div ref={setScroller} className={styles.main}>
        <TaskGroups buckets={buckets} today={today} scroller={scroller} fades={!filter.showDone} />
        {buckets.length === 0 &&
          (active ? (
            <EmptyState
              variant="plain"
              title="Nothing matches these tags"
              body="Try matching any tag instead of all, or clear the filter."
            />
          ) : (
            <EmptyState
              variant="plain"
              title="Nothing due this week"
              body="Enjoy the quiet, or tap + to add a task."
            />
          ))}
      </div>
    </PhoneFrame>
  );
}
