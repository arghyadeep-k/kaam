import { Link, useLocation, useNavigate } from 'react-router';
import {
  addDays,
  type DueFilter,
  type ISODate,
  type TaskFilter,
  type TaskView,
} from '@kaam/shared';
import {
  Button,
  CheckboxMark,
  Icon,
  Segmented,
  Switch,
  TagChip,
  cx,
  prompt,
  showToast,
} from '../../components';
import { useUrlFilter } from '../../app/useUrlFilter';
import { saveSmartList, useLists, useNavCounts, useTags, useTaskViews, useToday } from '../../data';
import { PhoneFrame } from './PhoneFrame';
import styles from './FilterScreen.module.css';

const DUE: { value: DueFilter; label: string }[] = [
  { value: 'any', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Next 7 days' },
  { value: 'none', label: 'No date' },
];

/**
 * Where "Show N tasks" goes. Today only lists overdue tasks and the next 7 days, so it is used when
 * every matching task fits there and the filter has no list or due-range part. Anything else (lists,
 * "Next 7 days"/"No date", tasks due later or undated) opens the Lists tab's "Filtered tasks" results,
 * which shows all N.
 */
export function resultsTarget(
  views: TaskView[],
  filter: Pick<TaskFilter, 'listIds' | 'due'>,
  today: ISODate,
): '/today' | '/lists' {
  if (filter.listIds.length > 0 || (filter.due !== 'any' && filter.due !== 'today'))
    return '/lists';
  const end = addDays(today, 6);
  return views.every((v) => v.task.dueDate !== null && v.task.dueDate <= end) ? '/today' : '/lists';
}

export function showLabel(n: number): string {
  return n === 1 ? 'Show 1 task' : `Show ${n} tasks`;
}

export function FilterScreen() {
  const today = useToday();
  const navigate = useNavigate();
  const location = useLocation();
  const { filter, filterSearch, update: setFilter, reset } = useUrlFilter();
  const tags = useTags();
  const lists = useLists();
  const counts = useNavCounts(today);

  // The count is the number of rows "Show N tasks" will list. That includes tasks completed today,
  // which stay visible until tomorrow unless "Show completed" widens it, the same rule as Today and
  // Lists. This intentionally differs from the artboard's script, which counts open tasks only.
  const base = { ...filter, view: 'all' as const, search: '' };
  const views = useTaskViews(base, today);
  const n = views.length;

  const from = (location.state as { from?: string } | null)?.from;
  const back = from === '/calendar' || from === '/lists' ? from : '/today';
  const save = () =>
    prompt({
      title: 'Save as list',
      label: 'Name',
      placeholder: 'e.g. Homelab this week',
      confirmLabel: 'Save',
      submit: async (name) => {
        await saveSmartList(name, base);
        showToast({
          message: `Saved “${name}” to Lists`,
          action: { label: 'View', onClick: () => void navigate('/lists') },
        });
      },
    });
  const flip = (arr: string[], id: string) =>
    arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];

  return (
    <PhoneFrame tabBar={false}>
      <header className={styles.header}>
        <Link
          to={{ pathname: back, search: filterSearch }}
          className={styles.close}
          aria-label="Close filter"
        >
          <Icon name="x" size={22} />
        </Link>
        <h1 className={styles.h1}>Filter</h1>
        <button type="button" className={styles.reset} onClick={reset}>
          Reset
        </button>
      </header>

      <div className={styles.body}>
        <section className={styles.section}>
          <h2 className={styles.h2}>Tags</h2>
          <Segmented
            aria-label="Match tags"
            size="phoneLg"
            items={[
              { value: 'any', label: 'Match any tag' },
              { value: 'all', label: 'Match all tags' },
            ]}
            value={filter.mode}
            onChange={(mode) => setFilter({ mode })}
          />
          <div className={styles.checklist}>
            {tags.map((t, i) => {
              const on = filter.tagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  className={cx(styles.tagRow, i > 0 && styles.rowBorder)}
                  onClick={() => setFilter({ tagIds: flip(filter.tagIds, t.id) })}
                >
                  <CheckboxMark checked={on} size="md" />
                  <span aria-hidden="true" className={styles.dot} style={{ background: t.color }} />
                  <span className={styles.tagName}>#{t.name}</span>{' '}
                  <span className={styles.count}>{counts.tags[t.id] ?? 0}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Lists</h2>
          <div className={styles.chips}>
            {lists.map((l) => (
              <TagChip
                key={l.id}
                size="lg"
                pressed={filter.listIds.includes(l.id)}
                onClick={() => setFilter({ listIds: flip(filter.listIds, l.id) })}
              >
                {l.name}
              </TagChip>
            ))}
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Due</h2>
          <div className={styles.chips}>
            {DUE.map((d) => (
              <TagChip
                key={d.value}
                size="lg"
                pressed={filter.due === d.value}
                onClick={() => setFilter({ due: d.value })}
              >
                {d.label}
              </TagChip>
            ))}
          </div>
        </section>

        <section className={styles.switchCard}>
          <label className={styles.switchRow} htmlFor="show-done">
            <span>Show completed tasks</span>
            <Switch
              id="show-done"
              checked={filter.showDone}
              onCheckedChange={(showDone) => setFilter({ showDone })}
            />
          </label>
        </section>

        <p className={styles.help}>
          Save this combination as a smart list to pin it in the sidebar on desktop and the Lists
          tab here.
        </p>
      </div>

      <div className={styles.bar}>
        <Button variant="outline" size="xl" onClick={() => void save()}>
          Save as list
        </Button>
        <Button
          variant="primary"
          size="xl"
          className={styles.show}
          onClick={() =>
            void navigate({
              pathname: resultsTarget(views, filter, today),
              search: filterSearch,
            })
          }
        >
          {showLabel(n)}
        </Button>
      </div>
    </PhoneFrame>
  );
}
