import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  buildViews,
  matchesFilter,
  navCounts,
  sortTags,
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
import { useLingerIds } from './linger';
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
const sortedTags = memoByArray((tags: Tag[]): Tag[] => sortTags(tags));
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

const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
const sameSet = (a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined): boolean =>
  a === b || (!!a && !!b && a.size === b.size && [...a].every((x) => b.has(x)));

/** buildViews makes a fresh virtual Inbox each time, so compare lists by what they show. */
const sameList = (a: List | undefined, b: List | undefined): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.id === b.id &&
    a.name === b.name &&
    a.sort === b.sort &&
    a.updatedAt === b.updatedAt);

let viewsCache: { ds: Dataset; views: TaskView[]; byId: Map<ID, TaskView> } | null = null;
/**
 * buildViews, recomputed only when one of the arrays it reads has changed. A task's view object is
 * reused when nothing it shows changed (task, list, tags, subtasks), and the whole array is reused
 * when no view changed, so an edit to an unrelated tag or list re-renders no list or count.
 */
export function allViews(ds: Dataset): TaskView[] {
  const c = viewsCache?.ds;
  if (
    viewsCache &&
    c &&
    c.tasks === ds.tasks &&
    c.taskTags === ds.taskTags &&
    c.lists === ds.lists &&
    c.tags === ds.tags &&
    c.subtasks === ds.subtasks
  ) {
    return viewsCache.views;
  }
  const prev = viewsCache;
  const built = buildViews(ds);
  let reused = 0;
  const views = built.map((v) => {
    const p = prev?.byId.get(v.task.id);
    if (
      p &&
      p.task === v.task &&
      sameList(p.list, v.list) &&
      sameItems(p.tags, v.tags) &&
      sameItems(p.subtasks, v.subtasks) &&
      sameSet(p.liveListIds, v.liveListIds)
    ) {
      reused++;
      return p;
    }
    return v;
  });
  const unchanged =
    prev &&
    reused === views.length &&
    views.length === prev.views.length &&
    sameItems(views, prev.views);
  const result = unchanged ? prev.views : views;
  viewsCache = { ds, views: result, byId: new Map(result.map((v) => [v.task.id, v])) };
  return result;
}

/**
 * Tasks matching `filter` for `today`, sorted by due date/time. Stable while nothing relevant changes.
 * With "Show completed" off, completed tasks still listed are the ones lingering after a local
 * check-off (see linger.ts) and `keepId`, the task open in the details panel.
 */
export function useTaskViews(filter: TaskFilter, today: ISODate, keepId?: ID | null): TaskView[] {
  const lingering = useLingerIds();
  const keep = useMemo<ReadonlySet<ID> | undefined>(() => {
    if (!keepId) return lingering.size > 0 ? lingering : undefined;
    return lingering.has(keepId) ? lingering : new Set([...lingering, keepId]);
  }, [lingering, keepId]);
  const key = JSON.stringify(filter) + '|' + today + '|' + (keep ? [...keep].sort().join(',') : '');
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
    const out = sortViews(views.filter((v) => matchesFilter(v, filter, today, lookup, keep)));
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

/** Tab-level problems: the database was upgraded elsewhere, or the last local write failed. */
export function useStoreNotices(): { fatal: 'versionchange' | null; saveError: string | null } {
  const fatal = useStoreSelector((s) => s.getFatal());
  const saveError = useStoreSelector((s) => s.getSaveError());
  return { fatal, saveError };
}
