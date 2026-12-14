import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER, todayISO } from '@kaam/shared';
import { createList, createTag, createTask, setDone, updateTask } from './actions';
import { DataProvider } from './DataProvider';
import { useLists, useNavCounts, useSyncStatus, useTags, useTask, useTaskViews } from './hooks';
import { describeStatus } from './statusLabel';
import { testStore } from './testkit';
import type { ChannelLike } from './store';
import { DataStore } from './store';

const renders: Record<string, number> = {};
const bump = (name: string) => {
  renders[name] = (renders[name] ?? 0) + 1;
};
function Counter({ name, children }: { name: string; children?: string }) {
  bump(name);
  return <span data-testid={name}>{children}</span>;
}

describe('hooks', () => {
  it('re-render only when the data they read changes', async () => {
    const store = await testStore();
    const a = await createTask({ title: 'A' });
    const b = await createTask({ title: 'B' });
    for (const k of Object.keys(renders)) delete renders[k];
    const counts = renders;
    const today = todayISO();

    function TaskA() {
      const t = useTask(a);
      return <Counter name="taskA">{t?.title}</Counter>;
    }
    function Lists() {
      const lists = useLists();
      return <Counter name="lists">{lists.map((l) => l.name).join(',')}</Counter>;
    }
    function Tags() {
      useTags();
      return <Counter name="tags" />;
    }
    function Views() {
      const v = useTaskViews(DEFAULT_FILTER, today);
      return <Counter name="views">{v.map((x) => x.task.title).join(',')}</Counter>;
    }
    function Nav() {
      const n = useNavCounts(today);
      return <Counter name="nav">{String(n.all)}</Counter>;
    }
    render(
      <DataProvider store={store}>
        <TaskA />
        <Lists />
        <Tags />
        <Views />
        <Nav />
      </DataProvider>,
    );
    expect(screen.getByTestId('taskA')).toHaveTextContent('A');
    expect(screen.getByTestId('lists')).toHaveTextContent('Inbox');
    const base = { ...counts };

    // Editing task B does not re-render the component that reads task A, the lists or the tags.
    await act(async () => {
      await updateTask(b, { title: 'B2' });
    });
    expect(screen.getByTestId('views')).toHaveTextContent('A,B2');
    expect(counts.taskA).toBe(base.taskA);
    expect(counts.lists).toBe(base.lists);
    expect(counts.tags).toBe(base.tags);
    expect(counts.views).toBeGreaterThan(base.views as number);

    // A new list re-renders the lists, not the task or the tags.
    await act(async () => {
      await createList('Work');
    });
    expect(screen.getByTestId('lists')).toHaveTextContent('Inbox,Work');
    expect(counts.taskA).toBe(base.taskA);
    expect(counts.tags).toBe(base.tags);

    // A new tag re-renders only tag readers (and nothing task-shaped changes).
    const viewsBefore = counts.views;
    const navBefore = counts.nav;
    await act(async () => {
      await createTag('home');
    });
    expect(counts.tags).toBeGreaterThan(base.tags as number);
    expect(counts.taskA).toBe(base.taskA);
    // an unused tag changes no task view, so the task list and the counts do not re-render
    expect(counts.views).toBe(viewsBefore);
    expect(counts.nav).toBe(navBefore);

    // Completing A updates its reader and the nav count.
    await act(async () => {
      await setDone(a, true);
    });
    await waitFor(() => expect(screen.getByTestId('nav')).toHaveTextContent('1'));
  });

  it('useSyncStatus reports pending changes and state', async () => {
    const store = await testStore();
    function S() {
      const s = useSyncStatus();
      return <output>{`${s.state}/${s.pending}`}</output>;
    }
    render(
      <DataProvider store={store}>
        <S />
      </DataProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('synced/0');
    await act(async () => {
      await createTask({ title: 'x' });
      store.setSyncState('offline');
    });
    expect(screen.getByRole('status')).toHaveTextContent('offline/1');
  });
});

describe('status text', () => {
  const s = (state: Parameters<typeof describeStatus>[0]['state'], pending = 0, issues = 0) =>
    describeStatus({
      state,
      pending,
      issues: Array.from({ length: issues }, (_, i) => ({
        opId: String(i),
        entity: 'task' as const,
        id: 'x',
        reason: 'r',
        at: '',
      })),
    });
  it('matches the plan', () => {
    expect(s('synced')).toEqual({ label: 'Synced · offline ready', dot: 'synced', issues: 0 });
    expect(s('syncing').label).toBe('Syncing…');
    expect(s('offline', 3).label).toBe('Offline · 3 changes saved locally');
    expect(s('offline', 1).label).toBe('Offline · 1 change saved locally');
    expect(s('error')).toEqual({ label: 'Sync issue', dot: 'error', issues: 0 });
    // issues never mask the real state
    expect(s('synced', 0, 1)).toEqual({
      label: 'Synced · offline ready',
      dot: 'synced',
      issues: 1,
    });
    expect(s('offline', 2, 3)).toMatchObject({
      label: 'Offline · 2 changes saved locally',
      issues: 3,
    });
    expect(s('signedOut', 2).label).toBe('Signed out · changes kept locally');
  });
});

/** Two channels that deliver to each other, like BroadcastChannel in two tabs. */
function channelPair(): [ChannelLike, ChannelLike] {
  const mk = (): ChannelLike & { peer?: ChannelLike } => ({
    onmessage: null,
    close() {},
    postMessage(m) {
      const peer = (this as { peer?: ChannelLike }).peer;
      queueMicrotask(() => peer?.onmessage?.({ data: m }));
    },
  });
  const a = mk();
  const b = mk();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

describe('cross-tab', () => {
  it('a change in one tab shows up in the other', async () => {
    const [ca, cb] = channelPair();
    const name = `kaam-xtab-${Math.random()}`;
    const a = await DataStore.open({ dbName: name, channel: ca, strictValidation: true });
    const b = await DataStore.open({ dbName: name, channel: cb, strictValidation: true });
    expect(a.deviceId).not.toBe(b.deviceId);
    const { setStore } = await import('./instance');
    setStore(a);
    const id = await createTask({ title: 'shared' });
    await waitFor(() => expect(b.getDataset().tasks.map((t) => t.id)).toEqual([id]));
    expect(b.pendingCount).toBe(1);
    // tab B edits the same row; A sees it
    setStore(b);
    await updateTask(id, { title: 'edited in B' });
    await waitFor(() => expect(a.getDataset().tasks[0]?.title).toBe('edited in B'));
    a.close();
    b.close();
  });
});

describe('useTags order', () => {
  it('lists tags by sort, then name, with unsorted legacy tags last', async () => {
    const store = await testStore();
    function Names() {
      return (
        <output data-testid="names">
          {useTags()
            .map((t) => t.name)
            .join(',')}
        </output>
      );
    }
    render(
      <DataProvider store={store}>
        <Names />
      </DataProvider>,
    );
    // Created in this order, so they get sort 0, 1, 2 whatever their names are.
    await act(async () => {
      await createTag('zulu');
      await createTag('alpha');
      await createTag('mike');
    });
    expect(screen.getByTestId('names')).toHaveTextContent('zulu,alpha,mike');
    expect(
      store
        .getDataset()
        .tags.map((t) => t.sort)
        .sort(),
    ).toEqual([0, 1, 2]);
  });
});
