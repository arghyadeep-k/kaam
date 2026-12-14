import type { Bucket, ISODate } from '@kaam/shared';
import { Card, SectionHeader } from '../../components';
import { TaskRow } from './TaskRow';
import styles from './TaskGroups.module.css';

/** The bucketed groups of task cards shared by Today and the Lists tab. */
export function TaskGroups({ buckets, today }: { buckets: Bucket[]; today: ISODate }) {
  return (
    <>
      {buckets.map((b) => (
        <section key={b.key} className={styles.group} aria-label={b.label}>
          <SectionHeader variant="phone" title={b.label} sub={b.sub} />
          <Card variant="phone">
            {b.items.map((v, i) => (
              <TaskRow key={v.task.id} view={v} today={today} divider={i > 0} />
            ))}
          </Card>
        </section>
      ))}
    </>
  );
}
