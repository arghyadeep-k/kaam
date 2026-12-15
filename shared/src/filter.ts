import { effectiveListId, INBOX_LIST_ID, INBOX_NAME, virtualInbox } from './builtins';
import { addDays, compareISODate, parseISODate } from './isoDate';
import { monthDay, shortDate } from './dates';
import type {
  DueFilter,
  ID,
  ISODate,
  List,
  SmartList,
  Subtask,
  Tag,
  Task,
  TaskFilter,
  TaskTag,
  ViewKey,
} from './types';

export interface Dataset {
  tasks: Task[];
  taskTags: TaskTag[];
  lists: List[];
  tags: Tag[];
  subtasks: Subtask[];
  smartLists: SmartList[];
}

export interface TaskView {
  task: Task;
  /** The task's effective list: its own when live, else the Inbox (a virtual one if it has no row). */
  list: List | undefined;
  /** Ids of every live list plus the Inbox; lets views resolve dead list references. */
  liveListIds?: ReadonlySet<ID>;
  /** Sorted by tag name. */
  tags: Tag[];
  tagIds: ID[];
  /** Sorted by sort. */
  subtasks: Subtask[];
}

export type SmartLookup = (id: ID) => TaskFilter | undefined;

export const DEFAULT_FILTER: TaskFilter = {
  view: 'all',
  tagIds: [],
  mode: 'any',
  listIds: [],
  due: 'any',
  showDone: false,
  search: '',
};

/**
 * Tags in display order: by `sort`, then name, then id. Tags without a usable `sort` (rows written
 * before tags had an order) come after the others, by name. Returns a new array.
 */
export function sortTags<T extends Pick<Tag, 'id' | 'name'> & { sort?: number }>(tags: T[]): T[] {
  const key = (t: T) => (typeof t.sort === 'number' && Number.isFinite(t.sort) ? t.sort : Infinity);
  return [...tags].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * The sort value for a new tag: after every sorted tag, and after the tags that have no sort yet
 * (they occupy the positions following the sorted ones), so a new tag never jumps above them.
 */
export function nextTagSort(tags: { sort?: number }[]): number {
  let max = -1;
  let unsorted = 0;
  for (const t of tags) {
    if (typeof t.sort === 'number' && Number.isFinite(t.sort)) max = Math.max(max, t.sort);
    else unsorted++;
  }
  return max + 1 + unsorted;
}

export function buildViews(ds: Dataset): TaskView[] {
  const lists = new Map<ID, List>();
  for (const l of ds.lists) if (!l.deleted) lists.set(l.id, l);
  const inbox = lists.get(INBOX_LIST_ID) ?? virtualInbox();
  const liveListIds = new Set<ID>([...lists.keys(), INBOX_LIST_ID]);
  const tags = new Map<ID, Tag>();
  for (const t of ds.tags) if (!t.deleted) tags.set(t.id, t);
  const tagsByTask = new Map<ID, Tag[]>();
  for (const tt of ds.taskTags) {
    if (tt.deleted) continue;
    const tag = tags.get(tt.tagId);
    if (!tag) continue;
    const arr = tagsByTask.get(tt.taskId) ?? [];
    arr.push(tag);
    tagsByTask.set(tt.taskId, arr);
  }
  const subsByTask = new Map<ID, Subtask[]>();
  for (const s of ds.subtasks) {
    if (s.deleted) continue;
    const arr = subsByTask.get(s.taskId) ?? [];
    arr.push(s);
    subsByTask.set(s.taskId, arr);
  }
  const out: TaskView[] = [];
  for (const task of ds.tasks) {
    if (task.deleted) continue;
    const tg = sortTags(tagsByTask.get(task.id) ?? []);
    const subs = [...(subsByTask.get(task.id) ?? [])].sort(
      (a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1),
    );
    out.push({
      task,
      list: lists.get(effectiveListId(task.listId, liveListIds)) ?? inbox,
      liveListIds,
      tags: tg,
      tagIds: tg.map((t) => t.id),
      subtasks: subs,
    });
  }
  return out;
}

/**
 * Whether a task passes the "Show completed" switch: open tasks always, completed ones only when the
 * switch is on or the id is in `keep` (a task that is lingering after being checked off, or the one
 * open in the details panel). No date rule: a completed task is hidden whenever the switch is off.
 */
export function isVisibleDone(t: Task, showDone: boolean, keep?: ReadonlySet<ID>): boolean {
  if (!t.done) return true;
  return showDone || !!keep?.has(t.id);
}

/** The id of the task's effective list. */
function viewListId(v: TaskView): ID {
  return v.list?.id ?? INBOX_LIST_ID;
}

function matchesBaseView(
  v: TaskView,
  view: ViewKey,
  today: ISODate,
  smart: SmartLookup | undefined,
  nested: boolean,
  keep?: ReadonlySet<ID>,
): boolean {
  if (view === 'all') return true;
  const due = v.task.dueDate;
  if (view === 'today') return due !== null && due <= today;
  if (view === 'upcoming') return due !== null && due > today;
  if ('list' in view) {
    const target = v.liveListIds ? effectiveListId(view.list, v.liveListIds) : view.list;
    return viewListId(v) === target;
  }
  // A saved filter's own view may not recurse into another saved filter.
  if (nested) return false;
  const f = smart?.(view.smart);
  if (!f) return false;
  return matchesCriteria(v, f, today, smart, true, keep);
}

export function matchesView(
  v: TaskView,
  view: ViewKey,
  today: ISODate,
  smart?: SmartLookup,
): boolean {
  return matchesBaseView(v, view, today, smart, false);
}

function matchesDue(due: DueFilter, d: ISODate | null, today: ISODate): boolean {
  switch (due) {
    case 'any':
      return true;
    case 'today':
      return d === today;
    case 'week':
      return d !== null && d >= today && d <= addDays(today, 6);
    case 'none':
      return d === null;
  }
}

function matchesSearch(v: TaskView, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  if (v.task.title.toLowerCase().includes(q)) return true;
  if (v.task.notes.toLowerCase().includes(q)) return true;
  if (v.tags.some((t) => t.name.toLowerCase().includes(q))) return true;
  return !!v.list && v.list.name.toLowerCase().includes(q);
}

function matchesCriteria(
  v: TaskView,
  f: TaskFilter,
  today: ISODate,
  smart: SmartLookup | undefined,
  nested: boolean,
  keep?: ReadonlySet<ID>,
): boolean {
  if (!matchesBaseView(v, f.view, today, smart, nested, keep)) return false;
  if (f.tagIds.length > 0) {
    const has = (id: ID) => v.tagIds.includes(id);
    if (!(f.mode === 'all' ? f.tagIds.every(has) : f.tagIds.some(has))) return false;
  }
  if (f.listIds.length > 0 && !f.listIds.includes(viewListId(v))) return false;
  if (!matchesDue(f.due, v.task.dueDate, today)) return false;
  if (!matchesSearch(v, f.search)) return false;
  return isVisibleDone(v.task, f.showDone, keep);
}

export function matchesFilter(
  v: TaskView,
  f: TaskFilter,
  today: ISODate,
  smart?: SmartLookup,
  /** Completed tasks to show even when "Show completed" is off (see isVisibleDone). */
  keep?: ReadonlySet<ID>,
): boolean {
  return matchesCriteria(v, f, today, smart, false, keep);
}

/**
 * Date, then time (untimed after timed), then creation order. Inside a group the rows are therefore
 * ordered by time of day. The design's static lists show hand-picked orders; sorting by time is
 * kept on purpose: it is the one rule that stays predictable once tasks sync from other devices.
 */
export function sortViews(vs: TaskView[]): TaskView[] {
  return [...vs].sort((a, b) => {
    const x = a.task;
    const y = b.task;
    if (x.dueDate !== y.dueDate) {
      if (x.dueDate === null) return 1;
      if (y.dueDate === null) return -1;
      return compareISODate(x.dueDate, y.dueDate);
    }
    if (x.dueTime !== y.dueTime) {
      if (x.dueTime === null) return 1;
      if (y.dueTime === null) return -1;
      return x.dueTime < y.dueTime ? -1 : 1;
    }
    if (x.createdAt !== y.createdAt) return x.createdAt < y.createdAt ? -1 : 1;
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });
}

export type BucketKey = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'noDate';
export interface Bucket {
  key: BucketKey;
  label: string;
  sub: string;
  items: TaskView[];
}

function bucketOf(due: ISODate | null, today: ISODate): BucketKey {
  if (due === null) return 'noDate';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  if (due === addDays(today, 1)) return 'tomorrow';
  if (due <= addDays(today, 6)) return 'thisWeek';
  return 'later';
}

const BUCKET_ORDER: BucketKey[] = ['overdue', 'today', 'tomorrow', 'thisWeek', 'later', 'noDate'];

export function bucketize(vs: TaskView[], today: ISODate): Bucket[] {
  const weekStart = addDays(today, 2);
  const weekEnd = addDays(today, 6);
  const sameMonth = parseISODate(weekStart).m === parseISODate(weekEnd).m;
  const noYear = (d: ISODate) => shortDate(d, d);
  const meta: Record<BucketKey, { label: string; sub: string }> = {
    overdue: { label: 'Overdue', sub: `Before ${monthDay(today)}` },
    today: { label: 'Today', sub: noYear(today) },
    tomorrow: { label: 'Tomorrow', sub: noYear(addDays(today, 1)) },
    thisWeek: {
      label: 'This week',
      sub: `${monthDay(weekStart)} to ${sameMonth ? parseISODate(weekEnd).d : monthDay(weekEnd)}`,
    },
    later: { label: 'Later', sub: `After ${monthDay(weekEnd)}` },
    noDate: { label: 'No date', sub: 'Someday' },
  };
  const groups = new Map<BucketKey, TaskView[]>();
  for (const v of vs) {
    const k = bucketOf(v.task.dueDate, today);
    const arr = groups.get(k) ?? [];
    arr.push(v);
    groups.set(k, arr);
  }
  return BUCKET_ORDER.filter((k) => groups.has(k)).map((k) => ({
    key: k,
    label: meta[k].label,
    sub: meta[k].sub,
    items: groups.get(k) as TaskView[],
  }));
}

export interface NavCounts {
  all: number;
  today: number;
  upcoming: number;
  lists: Record<ID, number>;
  tags: Record<ID, number>;
  smart: Record<ID, number>;
}

/**
 * Counts OPEN (not done) tasks only. `smartLists` enumerates the saved filters to count;
 * `smart` defaults to a lookup over them.
 */
export function navCounts(
  vs: TaskView[],
  today: ISODate,
  smart?: SmartLookup,
  smartLists: SmartList[] = [],
): NavCounts {
  const out: NavCounts = {
    all: 0,
    today: 0,
    upcoming: 0,
    lists: { [INBOX_LIST_ID]: 0 },
    tags: {},
    smart: {},
  };
  const live = smartLists.filter((s) => !s.deleted);
  for (const sl of live) out.smart[sl.id] = 0;
  const lookup: SmartLookup = smart ?? ((id) => live.find((s) => s.id === id)?.filter);
  for (const v of vs) {
    if (v.task.done) continue;
    out.all++;
    if (matchesView(v, 'today', today)) out.today++;
    if (matchesView(v, 'upcoming', today)) out.upcoming++;
    const lid = viewListId(v);
    out.lists[lid] = (out.lists[lid] ?? 0) + 1;
    for (const id of v.tagIds) out.tags[id] = (out.tags[id] ?? 0) + 1;
    for (const sl of live) {
      if (matchesView(v, { smart: sl.id }, today, lookup))
        out.smart[sl.id] = (out.smart[sl.id] ?? 0) + 1;
    }
  }
  return out;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function summaryText(
  shown: number,
  base: number,
  open: number,
  tagNames: string[],
  mode: 'any' | 'all',
): string {
  if (tagNames.length > 0) {
    const joined = tagNames.map((n) => `#${n}`).join(mode === 'all' ? ' and ' : ' or ');
    return `Showing ${shown} of ${plural(base, 'task')} tagged ${joined}`;
  }
  return `${plural(base, 'task')} · ${open} open`;
}

export function viewTitle(view: ViewKey, lists: List[], smartLists: SmartList[]): string {
  if (view === 'all') return 'All tasks';
  if (view === 'today') return 'Today';
  if (view === 'upcoming') return 'Upcoming';
  if ('list' in view) {
    const live = lists.filter((l) => !l.deleted);
    const found = live.find((l) => l.id === view.list);
    if (found) return found.name;
    return live.find((l) => l.id === INBOX_LIST_ID)?.name ?? INBOX_NAME;
  }
  return smartLists.find((s) => s.id === view.smart)?.name ?? 'Saved filter';
}

function viewToParam(v: ViewKey): string {
  if (typeof v === 'string') return v;
  return 'list' in v ? `list:${v.list}` : `smart:${v.smart}`;
}

function viewFromParam(s: string | null): ViewKey {
  if (s === 'all' || s === 'today' || s === 'upcoming') return s;
  if (s?.startsWith('list:') && s.length > 5) return { list: s.slice(5) };
  if (s?.startsWith('smart:') && s.length > 6) return { smart: s.slice(6) };
  return 'all';
}

/** Minimal structural URLSearchParams, so consumers need no DOM lib. */
export interface ParamsLike {
  get(k: string): string | null;
  set(k: string, v: string): void;
  toString(): string;
}

/** Builds a URLSearchParams (global in Node, browsers and workers). */
export function createParams(init?: string): ParamsLike {
  const Ctor = (globalThis as unknown as { URLSearchParams: new (init?: string) => ParamsLike })
    .URLSearchParams;
  return new Ctor(init);
}

export function filterToSearchParams(
  f: TaskFilter,
  tagNameById: (id: ID) => string | undefined,
): ParamsLike {
  const p = createParams();
  p.set('view', viewToParam(f.view));
  const names = f.tagIds.map(tagNameById).filter((n): n is string => !!n);
  if (names.length) p.set('tags', names.join(','));
  if (f.mode === 'all') p.set('mode', 'all');
  if (f.listIds.length) p.set('lists', f.listIds.join(','));
  if (f.due !== 'any') p.set('due', f.due);
  if (f.showDone) p.set('done', '1');
  if (f.search.trim()) p.set('q', f.search);
  return p;
}

export function filterFromSearchParams(
  p: ParamsLike,
  tagIdByName: (n: string) => ID | undefined,
): TaskFilter {
  const tagIds: ID[] = [];
  for (const raw of (p.get('tags') ?? '').split(',')) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    const id = tagIdByName(name);
    if (id && !tagIds.includes(id)) tagIds.push(id);
  }
  const dueRaw = p.get('due');
  const due: DueFilter =
    dueRaw === 'today' || dueRaw === 'week' || dueRaw === 'none' ? dueRaw : 'any';
  const listIds = [
    ...new Set(
      (p.get('lists') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  return {
    view: viewFromParam(p.get('view')),
    tagIds,
    mode: p.get('mode') === 'all' ? 'all' : 'any',
    listIds,
    due,
    showDone: p.get('done') === '1',
    search: p.get('q') ?? '',
  };
}
