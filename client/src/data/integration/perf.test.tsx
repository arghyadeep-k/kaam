import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER,
  INBOX_LIST_ID,
  buildViews,
  entityDefaults,
  encodeHLC,
  matchesFilter,
  navCounts,
  sortViews,
  todayISO,
  type PullResponse,
} from '@kaam/shared';
import * as A from '../actions';
import { DataProvider } from '../DataProvider';
import { useNavCounts, useTask, useTaskViews } from '../hooks';
import { materialize } from '../materialize';
import { testStore } from '../testkit';

const ts = (i: number) => encodeHLC(1_765_000_000_000 + i, 0, 'seeddev0001');
function bigPull(): PullResponse {
  const tasks = [],
    taskTags = [],
    subtasks = [],
    tags = [],
    lists = [];
  for (let i = 0; i < 20; i++)
    tags.push({
      ...entityDefaults('tag', `tag${i}`),
      name: `t${i}`,
      color: '#000',
      updatedAt: ts(i),
    });
  for (let i = 0; i < 10; i++)
    lists.push({ ...entityDefaults('list', `list${i}`), name: `L${i}`, sort: i, updatedAt: ts(i) });
  for (let i = 0; i < 5000; i++) {
    const id = `task${String(i).padStart(5, '0')}`;
    tasks.push({
      ...entityDefaults('task', id),
      title: `Task ${i}`,
      listId: i % 3 ? `list${i % 10}` : INBOX_LIST_ID,
      dueDate: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
      createdAt: '2026-12-01T00:00:00.000+00:00',
      updatedAt: ts(i),
    });
    for (let k = 0; k < 3; k++)
      taskTags.push({
        ...entityDefaults('taskTag', `${id}-tt${k}`),
        taskId: id,
        tagId: `tag${(i + k) % 20}`,
        updatedAt: ts(i),
      });
    subtasks.push({
      ...entityDefaults('subtask', `${id}-s`),
      taskId: id,
      title: 's',
      sort: 1,
      updatedAt: ts(i),
    });
  }
  return {
    cursor: 99999,
    instanceId: 'perf',
    userId: 'u',
    changes: {
      task: tasks,
      taskTag: taskTags,
      list: lists,
      tag: tags,
      subtask: subtasks,
      smartList: [],
    } as never,
  };
}
const time = (fn: () => void, n = 5) => {
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    fn();
    xs.push(performance.now() - t);
  }
  xs.sort((a, b) => a - b);
  return xs[Math.floor(n / 2)]!.toFixed(2);
};
const atime = async (fn: () => Promise<unknown>, n = 5) => {
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await fn();
    xs.push(performance.now() - t);
  }
  xs.sort((a, b) => a - b);
  return xs[Math.floor(n / 2)]!.toFixed(2);
};

describe('perf', () => {
  it('5k tasks / 15k taskTags / 5k subtasks', async () => {
    const store = await testStore();
    const pull = bigPull();
    let t0 = performance.now();
    await store.applyPull(pull, false);
    const applyMs = (performance.now() - t0).toFixed(0);
    const base = [...(store as unknown as { baseRows: Map<string, never> }).baseRows.values()];
    const out: Record<string, string> = { applyPull_25k_rows_ms: applyMs };
    out.materialize_full_ms = time(() => materialize(base, []));
    const ds = store.getDataset();
    out.buildViews_ms = time(() => buildViews(ds));
    const views = buildViews(ds);
    const today = todayISO();
    out.filter_sort_all_ms = time(() =>
      sortViews(views.filter((v) => matchesFilter(v, DEFAULT_FILTER, today, () => undefined))),
    );
    out.navCounts_ms = time(() => navCounts(views, today, undefined, []));
    // store recompute of one key (private)
    const s = store as unknown as { recompute(k: string[]): void };
    out.recompute_one_key_ms = time(() => s.recompute(['task\u0000task00042']));
    // end to end mutation (fake-indexeddb tx included)
    let i = 0;
    out.updateTask_e2e_ms = await atime(() => A.updateTask('task00042', { title: `x${i++}` }));
    out.setDone_e2e_ms = await atime(() => A.setDone('task00043', i++ % 2 === 0));
    // reopen (loadAll)
    t0 = performance.now();
    await store.reloadFromDb([], true);
    out.loadAll_ms = (performance.now() - t0).toFixed(0);

    // React: one mutation with a mounted list + nav + 50 task rows
    const renders = { list: 0, nav: 0, row: 0 };
    function List() {
      const v = useTaskViews({ ...DEFAULT_FILTER, view: 'all' } as never, today);
      renders.list++;
      return <span>{v.length}</span>;
    }
    function Nav() {
      useNavCounts(today);
      renders.nav++;
      return null;
    }
    function Row({ id }: { id: string }) {
      useTask(id);
      renders.row++;
      return null;
    }
    const ids = Array.from({ length: 50 }, (_, k) => `task${String(k + 100).padStart(5, '0')}`);
    render(
      <DataProvider store={store}>
        <List />
        <Nav />
        {ids.map((id) => (
          <Row key={id} id={id} />
        ))}
      </DataProvider>,
    );
    Object.assign(renders, { list: 0, nav: 0, row: 0 });
    t0 = performance.now();
    await act(async () => {
      await A.updateTask('task00042', { notes: 'react' });
    });
    out.react_mutation_ms = (performance.now() - t0).toFixed(1);
    out.renders_after_unrelated_task_edit = JSON.stringify(renders);
    Object.assign(renders, { list: 0, nav: 0, row: 0 });
    await act(async () => {
      await A.createTag('brandnew');
    });
    out.renders_after_unused_tag_create = JSON.stringify(renders);
    console.log(JSON.stringify(out, null, 1));
    expect(true).toBe(true);
  }, 120_000);
});
