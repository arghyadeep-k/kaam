import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  buildViews,
  matchesFilter,
  navCounts,
  sortViews,
  todayISO,
  virtualInbox,
  INBOX_LIST_ID,
  type Dataset,
  type ID,
  type ISODate,
  type List,
  type NavCounts,
  type SmartList,
  type Tag,
  type Task,
  type TaskFilter,
  type TaskView,
} from '@kaam/shared';
import { useData } from './context';
import type { ServerSettings } from './db';
import type { DataStore, FullStatus } from './store';

function useStoreSelector<T>(select: (s: DataStore) => T): T {
  const { store } = useData();
  return useSyncExternalStore(
    store.subscribe,
    () => select(store),
    () => select(store),
  );
}

export function useDataset(): Dataset {
  return useStoreSelector((s) => s.getDataset());
}

/** One live task row; the object keeps its identity until that row itself changes. */
export function useTask(id: ID | null | undefined): Task | undefined {
  return useStoreSelector((s) => {
    if (!id) return undefined;
    const r = s.row<Task>('task', id);
    return r && !r.deleted && r.title !== '' ? r : undefined;
  });
}

// ---- derived collections, memoized by the identity of the arrays they come from ----

function memoByArray<A extends object, R>(fn: (a: A) => R): (a: A) => R {
  const cache = new WeakMap<A, R>();
  return (a) => {
    let r = cache.get(a);
    if (r === undefined) {
      r = fn(a);
      cache.set(a, r);
    }
    return r;
  };
}

const sortedLists = memoByArray((lists: List[]): List[] => {
  const inbox = lists.find((l) => l.id === INBOX_LIST_ID) ?? virtualInbox();
  const rest = lists
    .filter((l) => l.id !== INBOX_LIST_ID)
    .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));
  return [inbox, ...rest];
});
const sortedTags = memoByArray((tags: Tag[]): Tag[] =>
  [...tags].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1)),
);
const sortedSmart = memoByArray((s: SmartList[]): SmartList[] =>
  [...s].sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1)),
);

/** The Inbox (virtual until the server's row arrives) first, then live lists by sort. */
export function useLists(): List[] {
  return useStoreSelector((s) => sortedLists(s.getDataset().lists));
}
export function useTags(): Tag[] {
  return useStoreSelector((s) => sortedTags(s.getDataset().tags));
}
export function useSmartLists(): SmartList[] {
  return useStoreSelector((s) => sortedSmart(s.getDataset().smartLists));
}

let viewsCache: { ds: Dataset; views: TaskView[] } | null = null;
/** buildViews, recomputed only when one of the arrays it reads has changed. */
export function allViews(ds: Dataset): TaskView[] {
  const c = viewsCache?.ds;
  if (
    c &&
    c.tasks === ds.tasks &&
    c.taskTags === ds.taskTags &&
    c.lists === ds.lists &&
    c.tags === ds.tags &&
    c.subtasks === ds.subtasks
  ) {
    return (viewsCache as { views: TaskView[] }).views;
  }
  const views = buildViews(ds);
  viewsCache = { ds, views };
  return views;
}

/** Tasks matching `filter` for `today`, sorted by due date/time. Stable while nothing relevant changes. */
export function useTaskViews(filter: TaskFilter, today: ISODate): TaskView[] {
  const key = JSON.stringify(filter) + '|' + today;
  const memo = useRef<{
    views: TaskView[];
    smart: SmartList[];
    key: string;
    out: TaskView[];
  } | null>(null);
  return useStoreSelector((s) => {
    const ds = s.getDataset();
    const views = allViews(ds);
    const m = memo.current;
    if (m && m.views === views && m.key === key && m.smart === ds.smartLists) return m.out;
    const live = ds.smartLists;
    const lookup = (id: ID) => live.find((x) => x.id === id)?.filter;
    const out = sortViews(views.filter((v) => matchesFilter(v, filter, today, lookup)));
    // Keep the previous array when the visible rows are the same objects in the same order.
    const same = m && m.out.length === out.length && m.out.every((v, i) => v === out[i]);
    const result = same && m ? m.out : out;
    memo.current = { views, smart: ds.smartLists, key, out: result };
    return result;
  });
}

export function useNavCounts(today: ISODate): NavCounts {
  const memo = useRef<{
    views: TaskView[];
    smart: SmartList[];
    today: string;
    out: NavCounts;
  } | null>(null);
  return useStoreSelector((s) => {
    const ds = s.getDataset();
    const views = allViews(ds);
    const m = memo.current;
    if (m && m.views === views && m.smart === ds.smartLists && m.today === today) return m.out;
    const out = navCounts(views, today, undefined, ds.smartLists);
    memo.current = { views, smart: ds.smartLists, today, out };
    return out;
  });
}

export function useSyncStatus(): FullStatus {
  return useStoreSelector((s) => s.getStatus());
}

export function useSettings(): ServerSettings | null {
  return useStoreSelector((s) => s.getSettings());
}

/** Today's local date; ticks over at local midnight and re-checks when the tab becomes visible. */
export function useToday(): ISODate {
  const [today, setToday] = useState<ISODate>(() => todayISO());
  const refresh = useCallback(
    () =>
      setToday((t) => {
        const n = todayISO();
        return n === t ? t : n;
      }),
    [],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 500);
      timer = setTimeout(
        () => {
          refresh();
          arm();
        },
        Math.max(1000, next.getTime() - now.getTime()),
      );
    };
    arm();
    const onVis = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refresh]);
  return today;
}

/** Sync controls for the UI. */
export function useSyncActions() {
  const { store, engine } = useData();
  return {
    syncNow: () => engine?.syncNow() ?? Promise.resolve(),
    login: (password: string) => (engine ? engine.login(password) : Promise.resolve()),
    dismissIssue: (opId: string) => store.dismissIssue(opId),
    dismissAllIssues: () => store.dismissAllIssues(),
  };
}
