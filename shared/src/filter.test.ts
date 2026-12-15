import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER,
  bucketize,
  buildViews,
  createParams,
  type ParamsLike,
  filterFromSearchParams,
  filterToSearchParams,
  isVisibleDone,
  matchesFilter,
  matchesView,
  navCounts,
  nextTagSort,
  sortTags,
  sortViews,
  summaryText,
  viewTitle,
  type Dataset,
} from './filter';
import { effectiveListId, INBOX_LIST_ID, INBOX_NAME, virtualInbox } from './builtins';
import { ZERO_HLC } from './hlc';
import type { List, SmartList, Task, TaskFilter } from './types';
import {
  DESIGN_TASKS,
  LIST_NAMES,
  TAG_COLORS,
  TODAY,
  designDataset,
  listId,
  tagId,
  taskId,
} from './test/fixtures';

const ds = designDataset();
const views = buildViews(ds);
const byTitle = (title: string) => views.find((v) => v.task.title === title);
const f = (over: Partial<TaskFilter>): TaskFilter => ({ ...DEFAULT_FILTER, ...over });
const tagNames = Object.keys(TAG_COLORS) as (keyof typeof TAG_COLORS)[];

describe('fixtures', () => {
  it('has 18 tasks, 5 lists, 6 tags', () => {
    expect(ds.tasks).toHaveLength(18);
    expect(ds.lists).toHaveLength(5);
    expect(ds.tags).toHaveLength(6);
  });
});

describe('sortTags', () => {
  const t = (id: string, name: string, sort?: number) => ({
    id,
    name,
    ...(sort === undefined ? {} : { sort }),
  });
  it('orders by sort, then name, then id', () => {
    const out = sortTags([t('1', 'b', 2), t('2', 'a', 2), t('3', 'z', 0), t('4', 'a', 2)]);
    expect(out.map((x) => x.id)).toEqual(['3', '2', '4', '1']);
  });
  it('puts tags without a sort after the others, by name', () => {
    const out = sortTags([t('1', 'zeta'), t('2', 'alpha'), t('3', 'mid', 5), t('4', 'low', 0)]);
    expect(out.map((x) => x.name)).toEqual(['low', 'mid', 'alpha', 'zeta']);
  });
  it('does not mutate its input', () => {
    const input = [t('1', 'b', 1), t('2', 'a', 0)];
    sortTags(input);
    expect(input.map((x) => x.id)).toEqual(['1', '2']);
  });
  it('nextTagSort is one past the largest', () => {
    expect(nextTagSort([])).toBe(0);
    expect(nextTagSort([t('1', 'a', 0), t('2', 'b', 4)])).toBe(5);
    // a tag without a sort occupies the place after the sorted ones
    expect(nextTagSort([t('1', 'a')])).toBe(1);
    expect(nextTagSort([t('1', 'a', 2), t('2', 'b'), t('3', 'c')])).toBe(5);
  });
  it("buildViews returns each task's tags in that order, whatever their names", () => {
    const d: Dataset = JSON.parse(JSON.stringify(ds)) as Dataset;
    // Reverse the design order: urgent now comes before homelab.
    for (const g of d.tags) g.sort = 10 - g.sort;
    const v = buildViews(d).find((x) => x.task.id === taskId(1));
    expect(v?.tags.map((x) => x.name)).toEqual(['urgent', 'homelab']);
  });
});

describe('buildViews', () => {
  it('sorts tags by their order and subtasks by sort', () => {
    const v = views.find((x) => x.task.id === taskId(1));
    // design order: work, home, homelab, errands, urgent, bills
    expect(v?.tags.map((t) => t.name)).toEqual(['homelab', 'urgent']);

    expect(v?.subtasks.map((s) => s.sort)).toEqual([0, 1, 2]);
    expect(v?.list?.name).toBe('Homelab');
  });

  it('excludes deleted tasks, tags, links and subtasks', () => {
    const d: Dataset = JSON.parse(JSON.stringify(ds)) as Dataset;
    (d.tasks[0] as { deleted: boolean }).deleted = true;
    const urgent = d.tags.find((t) => t.name === 'urgent');
    if (urgent) urgent.deleted = true;
    const link = d.taskTags.find((t) => t.id === `${taskId(2)}:${tagId('bills')}`);
    if (link) link.deleted = true;
    (d.subtasks[0] as { deleted: boolean }).deleted = true;
    const vs = buildViews(d);
    expect(vs).toHaveLength(17);
    expect(vs.find((v) => v.task.id === taskId(3))?.tags.map((t) => t.name)).toEqual(['work']);
    expect(vs.find((v) => v.task.id === taskId(2))?.tags.map((t) => t.name)).toEqual(['home']);
    expect(vs.find((v) => v.task.id === taskId(1))).toBeUndefined();
  });

  it('resolves a task in a deleted list to the virtual Inbox', () => {
    const d: Dataset = JSON.parse(JSON.stringify(ds)) as Dataset;
    const inbox = d.lists.find((l) => l.name === 'Inbox');
    if (inbox) inbox.deleted = true;
    // fixture tasks use 'list-inbox', which is now dead: they belong to the built-in Inbox
    const v = buildViews(d).find((x) => x.task.id === taskId(4));
    expect(v?.list).toEqual(virtualInbox());
  });
});

describe('virtual Inbox', () => {
  const mkList = (id: string, name: string, deleted = false): List => ({
    id,
    name,
    sort: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: ZERO_HLC,
    deleted,
  });
  const mkTask = (id: string, listId: string): Task => ({
    id,
    title: id,
    listId,
    dueDate: null,
    dueTime: null,
    repeat: null,
    reminder: null,
    notes: '',
    done: false,
    doneAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    repeatOf: null,
    updatedAt: ZERO_HLC,
    deleted: false,
  });
  const dataset = (lists: List[], tasks: Task[], smartLists: SmartList[] = []): Dataset => ({
    tasks,
    taskTags: [],
    lists,
    tags: [],
    subtasks: [],
    smartLists,
  });
  const smart = (id: string, filter: TaskFilter): SmartList => ({
    id,
    name: 'S',
    filter,
    sort: 0,
    updatedAt: ZERO_HLC,
    deleted: false,
  });

  it('effectiveListId and virtualInbox', () => {
    expect(effectiveListId('a', new Set(['a']))).toBe('a');
    expect(effectiveListId('b', new Set(['a']))).toBe(INBOX_LIST_ID);
    expect(virtualInbox()).toMatchObject({
      id: INBOX_LIST_ID,
      name: INBOX_NAME,
      sort: -1,
      updatedAt: ZERO_HLC,
      deleted: false,
    });
  });

  it('counts orphaned and never-seen-list tasks under the Inbox, never a dead id', () => {
    const d = dataset(
      [mkList('w', 'Work'), mkList('gone', 'Gone', true)],
      [
        mkTask('t1', 'w'),
        mkTask('t2', 'gone'),
        mkTask('t3', 'never-seen'),
        mkTask('t4', INBOX_LIST_ID),
      ],
    );
    const vs = buildViews(d);
    expect(vs.map((v) => v.list?.id)).toEqual(['w', INBOX_LIST_ID, INBOX_LIST_ID, INBOX_LIST_ID]);
    const c = navCounts(vs, TODAY);
    expect(c.lists).toEqual({ w: 1, [INBOX_LIST_ID]: 3 });
    expect(navCounts([], TODAY).lists).toEqual({ [INBOX_LIST_ID]: 0 });
    const inboxView = { list: INBOX_LIST_ID };
    expect(vs.filter((v) => matchesView(v, inboxView, TODAY)).map((v) => v.task.id)).toEqual([
      't2',
      't3',
      't4',
    ]);
    expect(vs.filter((v) => matchesView(v, { list: 'gone' }, TODAY)).map((v) => v.task.id)).toEqual(
      ['t2', 't3', 't4'],
    );
    expect(vs.filter((v) => matchesFilter(v, f({ listIds: [INBOX_LIST_ID] }), TODAY)).length).toBe(
      3,
    );
    expect(vs.filter((v) => matchesFilter(v, f({ search: 'inbox' }), TODAY)).length).toBe(3);
  });

  it('a smart list on a missing or deleted list behaves as the Inbox', () => {
    const sl = [smart('s', f({ view: { list: 'gone' } })), smart('s2', f({ view: { list: 'w' } }))];
    const d = dataset(
      [mkList('w', 'Work'), mkList('gone', 'Gone', true)],
      [mkTask('t1', 'w'), mkTask('t2', 'gone')],
      sl,
    );
    const c = navCounts(buildViews(d), TODAY, undefined, sl);
    expect(c.smart).toEqual({ s: 1, s2: 1 });
    expect(viewTitle({ list: 'gone' }, d.lists, sl)).toBe('Inbox');
    expect(viewTitle({ list: 'never' }, [], sl)).toBe('Inbox');
    expect(viewTitle({ list: 'w' }, d.lists, sl)).toBe('Work');
  });
});

describe('isVisibleDone', () => {
  const done = ds.tasks.find((t) => t.id === taskId(3));
  const old = ds.tasks.find((t) => t.id === taskId(16));
  const open = ds.tasks.find((t) => t.id === taskId(1));
  it('open tasks always; done only when showDone (or kept), whatever the completion date', () => {
    expect(isVisibleDone(open!, false)).toBe(true);
    expect(done!.done).toBe(true);
    expect(done!.doneAt).not.toBeNull(); // completed today: no longer special
    expect(isVisibleDone(done!, false)).toBe(false);
    expect(isVisibleDone(old!, false)).toBe(false);
    expect(isVisibleDone({ ...old!, doneAt: null }, false)).toBe(false);
    expect(isVisibleDone(done!, true)).toBe(true);
    expect(isVisibleDone(old!, true)).toBe(true);
  });
  it('keep ids keep a done task visible with the switch off, and only those', () => {
    const keep = new Set([done!.id]);
    expect(isVisibleDone(done!, false, keep)).toBe(true);
    expect(isVisibleDone(old!, false, keep)).toBe(false);
    expect(isVisibleDone(open!, false, keep)).toBe(true);
  });
  it('matchesFilter: done hidden with the switch off, shown with it on, kept by keep ids', () => {
    const v = views.find((x) => x.task.id === taskId(3))!;
    expect(matchesFilter(v, f({ showDone: false }), TODAY)).toBe(false);
    expect(matchesFilter(v, f({ showDone: true }), TODAY)).toBe(true);
    expect(matchesFilter(v, f({ showDone: false }), TODAY, undefined, new Set([v.task.id]))).toBe(
      true,
    );
    // Keeping a task never bypasses the other criteria.
    expect(
      matchesFilter(v, f({ search: 'zzz-nothing' }), TODAY, undefined, new Set([v.task.id])),
    ).toBe(false);
  });
});

describe('design numbers: desktop nav counts', () => {
  // Recompute with the artboard's own formulas (Desktop.dc.html), on its 15 tasks.
  const art = DESIGN_TASKS.filter((t) => t.id <= 15);
  const open = (t: { done?: boolean }) => !t.done;
  const artView = (t: (typeof art)[number], v: string) =>
    v === 'all' ? true : v === 'today' ? t.day === 14 : t.day !== null && t.day > 14;

  it('All 14, Today 3, Upcoming 9', () => {
    const c = navCounts(views, TODAY);
    expect(c.all).toBe(14);
    expect(c.today).toBe(3);
    expect(c.upcoming).toBe(9);
    for (const v of ['all', 'today', 'upcoming'] as const) {
      expect(c[v]).toBe(art.filter((t) => artView(t, v) && open(t)).length);
    }
  });

  it('list and tag counts match the artboard', () => {
    const c = navCounts(views, TODAY);
    expect(Object.fromEntries(LIST_NAMES.map((l) => [l, c.lists[listId(l)] ?? 0]))).toEqual({
      Inbox: 1,
      Personal: 7,
      Work: 1,
      Homelab: 4,
      Groceries: 1,
    });
    expect(Object.fromEntries(tagNames.map((t) => [t, c.tags[tagId(t)] ?? 0]))).toEqual({
      work: 1,
      home: 5,
      homelab: 4,
      errands: 3,
      urgent: 1,
      bills: 2,
    });
    for (const l of LIST_NAMES) {
      expect(c.lists[listId(l)] ?? 0).toBe(art.filter((t) => t.list === l && open(t)).length);
    }
    for (const k of tagNames) {
      expect(c.tags[tagId(k)] ?? 0).toBe(art.filter((t) => t.tags.includes(k) && open(t)).length);
    }
  });

  it('desktop summary text', () => {
    const base = views.filter((v) => matchesFilter(v, DEFAULT_FILTER, TODAY));
    expect(base).toHaveLength(14); // 14 open tasks; every done task (3, 16-18) is hidden
    const openN = base.filter((v) => !v.task.done).length;
    expect(summaryText(base.length, base.length, openN, [], 'any')).toBe('14 tasks · 14 open');
    // Design: tag filter homelab + urgent, "any": shown = tasks having either.
    const sel = ['homelab', 'urgent'];
    const f2 = f({ tagIds: sel.map(tagId) });
    const shown = base.filter((v) => matchesFilter(v, f2, TODAY));
    const artShown = art.filter(open).filter((t) => sel.some((k) => t.tags.includes(k as never)));
    expect(shown).toHaveLength(artShown.length);
    expect(summaryText(shown.length, base.length, openN, sel, 'any')).toBe(
      `Showing ${artShown.length} of 14 tasks tagged #homelab or #urgent`,
    );
    const f3 = f({ tagIds: sel.map(tagId), mode: 'all' });
    expect(base.filter((v) => matchesFilter(v, f3, TODAY))).toHaveLength(1);
    expect(summaryText(1, 14, 14, sel, 'all')).toBe(
      'Showing 1 of 14 tasks tagged #homelab and #urgent',
    );
  });

  it('summary singular and plain', () => {
    expect(summaryText(1, 1, 1, [], 'any')).toBe('1 task · 1 open');
    expect(summaryText(0, 1, 0, ['a'], 'any')).toBe('Showing 0 of 1 task tagged #a');
    expect(summaryText(2, 5, 4, ['a'], 'all')).toBe('Showing 2 of 5 tasks tagged #a');
  });

  it('desktop buckets and sub-labels', () => {
    const base = sortViews(views.filter((v) => matchesFilter(v, DEFAULT_FILTER, TODAY)));
    const b = bucketize(base, TODAY);
    expect(b.map((x) => [x.key, x.label, x.sub, x.items.length])).toEqual([
      ['today', 'Today', 'Mon, Dec 14', 3],
      ['tomorrow', 'Tomorrow', 'Tue, Dec 15', 2],
      ['thisWeek', 'This week', 'Dec 16 to 20', 4],
      ['later', 'Later', 'After Dec 20', 3],
      ['noDate', 'No date', 'Someday', 2],
    ]);
    // Same grouping as the artboard's day predicates.
    const art = DESIGN_TASKS.filter((t) => t.id <= 15 && !t.done);
    expect(b[0]?.items.length).toBe(art.filter((t) => t.day === 14).length);
    expect(b[2]?.items.length).toBe(
      art.filter((t) => t.day !== null && t.day >= 16 && t.day <= 20).length,
    );
    expect(b[3]?.items.length).toBe(art.filter((t) => t.day !== null && t.day > 20).length);
  });

  it('overdue bucket and cross-month sub-label', () => {
    const all = sortViews(buildViews(ds));
    const b = bucketize(all, TODAY);
    expect(b[0]).toMatchObject({ key: 'overdue', label: 'Overdue', sub: 'Before Dec 14' });
    expect(b[0]?.items).toHaveLength(3);
    const cross = bucketize(all, '2026-12-28');
    expect(cross.find((x) => x.key === 'thisWeek')?.sub).toBe('Dec 30 to Jan 3');
  });
});

describe('design numbers: phone filter "Show N tasks"', () => {
  // Artboard formulas (Phone-Filter.dc.html) applied to a task table.
  interface State {
    tags: string[];
    mode: 'any' | 'all';
    lists: string[];
    due: 'any' | 'today' | 'week' | 'none';
    showDone: boolean;
  }
  const artCount = (
    s: State,
    rows: typeof DESIGN_TASKS,
    hideDone: (t: (typeof rows)[number]) => boolean,
  ) =>
    rows.filter((t) => {
      if (!s.showDone && hideDone(t)) return false;
      if (s.tags.length) {
        const ok =
          s.mode === 'all'
            ? s.tags.every((k) => t.tags.includes(k as never))
            : s.tags.some((k) => t.tags.includes(k as never));
        if (!ok) return false;
      }
      if (s.lists.length && !s.lists.includes(t.list)) return false;
      if (s.due === 'today' && t.day !== 14) return false;
      if (s.due === 'week' && !(t.day && t.day >= 14 && t.day <= 20)) return false;
      if (s.due === 'none' && t.day !== null) return false;
      return true;
    }).length;
  const mine = (s: State) =>
    views.filter((v) =>
      matchesFilter(
        v,
        f({
          tagIds: s.tags.map(tagId),
          mode: s.mode,
          listIds: s.lists.map(listId),
          due: s.due,
          showDone: s.showDone,
        }),
        TODAY,
      ),
    ).length;
  const base: State = { tags: [], mode: 'any', lists: [], due: 'any', showDone: false };
  const rows15 = DESIGN_TASKS.filter((t) => t.id <= 15);

  it('default sheet state (tags=[homelab]) shows 4', () => {
    const s = { ...base, tags: ['homelab'] };
    expect(artCount(s, rows15, (t) => !!t.done)).toBe(4);
    expect(mine(s)).toBe(4);
  });

  // With the switch off both hide every done task, so the counts match the artboard exactly.
  const exact: [string, State, number][] = [
    ['no filters', base, 14],
    ['homelab+errands any', { ...base, tags: ['homelab', 'errands'] }, 7],
    ['home+bills all', { ...base, tags: ['home', 'bills'], mode: 'all' }, 1],
    ['homelab + list Homelab', { ...base, tags: ['homelab'], lists: ['Homelab'] }, 4],
    ['list Personal', { ...base, lists: ['Personal'] }, 7],
    ['lists Inbox+Groceries', { ...base, lists: ['Inbox', 'Groceries'] }, 2],
    ['homelab due week', { ...base, tags: ['homelab'], due: 'week' }, 3],
    ['errands due today', { ...base, tags: ['errands'], due: 'today' }, 0],
    ['home due none', { ...base, tags: ['home'], due: 'none' }, 1],
    ['due none', { ...base, due: 'none' }, 2],
    ['due week, Personal', { ...base, lists: ['Personal'], due: 'week' }, 3],
  ];
  it.each(exact)('%s', (_n, s, expectedMine) => {
    expect(mine(s)).toBe(expectedMine);
    expect(mine(s)).toBe(artCount(s, rows15, (t) => !!t.done));
  });

  it('showDone=true matches the artboard formulas over all 18 tasks', () => {
    const combos: State[] = [
      { ...base, showDone: true },
      { ...base, showDone: true, tags: ['work'] },
      { ...base, showDone: true, tags: ['homelab'] },
      { ...base, showDone: true, tags: ['work', 'urgent'], mode: 'all' },
      { ...base, showDone: true, due: 'week' },
      { ...base, showDone: true, due: 'today', lists: ['Work'] },
    ];
    for (const s of combos) expect(mine(s)).toBe(artCount(s, DESIGN_TASKS, () => false));
    expect(mine({ ...base, showDone: true })).toBe(18);
    expect(mine({ ...base, showDone: true, tags: ['work'] })).toBe(3);
  });

  it('a task completed today (task 3) is hidden from the count like any other done task', () => {
    const s = { ...base, tags: ['work'] };
    expect(artCount(s, rows15, (t) => !!t.done)).toBe(1); // artboard "Show 1 task"
    expect(mine(s)).toBe(1);
  });
});

describe('matchesView / matchesFilter', () => {
  it('views', () => {
    const tls = byTitle('Renew TLS certs on the reverse proxy')!;
    const landlord = byTitle('Pick up dry cleaning')!;
    const sort = byTitle('Sort garage shelves')!;
    const overdue = byTitle('Renew domain names')!;
    expect(matchesView(tls, 'all', TODAY)).toBe(true);
    expect(matchesView(tls, 'today', TODAY)).toBe(true);
    expect(matchesView(overdue, 'today', TODAY)).toBe(true); // overdue counts as today
    expect(matchesView(landlord, 'today', TODAY)).toBe(false);
    expect(matchesView(landlord, 'upcoming', TODAY)).toBe(true);
    expect(matchesView(tls, 'upcoming', TODAY)).toBe(false);
    expect(matchesView(sort, 'today', TODAY)).toBe(false);
    expect(matchesView(sort, 'upcoming', TODAY)).toBe(false);
    expect(matchesView(tls, { list: listId('Homelab') }, TODAY)).toBe(true);
    expect(matchesView(tls, { list: listId('Work') }, TODAY)).toBe(false);
  });

  it('smart view uses the saved filter and does not recurse', () => {
    const saved: Record<string, TaskFilter> = {
      a: f({ tagIds: [tagId('homelab')], due: 'week' }),
      loop: f({ view: { smart: 'loop' } }),
    };
    const lookup = (id: string) => saved[id];
    const hits = views.filter((v) => matchesView(v, { smart: 'a' }, TODAY, lookup));
    expect(hits.map((v) => v.task.id)).toEqual([taskId(1), taskId(8), taskId(10)]);
    expect(views.some((v) => matchesView(v, { smart: 'loop' }, TODAY, lookup))).toBe(false);
    expect(views.some((v) => matchesView(v, { smart: 'missing' }, TODAY, lookup))).toBe(false);
    expect(views.some((v) => matchesView(v, { smart: 'a' }, TODAY))).toBe(false);
  });

  it('search is case-insensitive over title, notes, tag names and list name; trimmed', () => {
    const run = (q: string) =>
      views.filter((v) => matchesFilter(v, f({ search: q }), TODAY)).length;
    expect(run('')).toBe(14);
    expect(run('   ')).toBe(14);
    expect(run('  TLS ')).toBe(1);
    expect(run('dns')).toBe(2); // task 1 notes ("DNS challenge") + task 15 title
    expect(run('urgent')).toBe(1); // tag name (task 3 is done, so hidden)
    expect(run('groceries')).toBe(1); // list name
    expect(run('zzz')).toBe(0);
  });

  it('due filter', () => {
    const run = (due: TaskFilter['due']) =>
      views.filter((v) => matchesFilter(v, f({ due }), TODAY)).length;
    expect(run('any')).toBe(14);
    expect(run('today')).toBe(3);
    expect(run('week')).toBe(3 + 2 + 4);
    expect(run('none')).toBe(2);
  });

  it('smart-list nav counts', () => {
    const sl: SmartList = {
      id: 'sl1',
      updatedAt: '0',
      deleted: false,
      name: 'Homelab soon',
      sort: 0,
      filter: f({ tagIds: [tagId('homelab')], due: 'week' }),
    };
    expect(navCounts(views, TODAY, undefined, [sl]).smart).toEqual({ sl1: 3 });
  });
});

describe('sortViews', () => {
  it('orders by date, timed before untimed, createdAt, id; nulls last; does not mutate', () => {
    const input = views.filter((v) => v.task.dueDate === TODAY || v.task.dueDate === null);
    const copy = [...input];
    const sorted = sortViews(input);
    expect(input).toEqual(copy);
    expect(sorted.map((v) => v.task.id)).toEqual([
      taskId(1), // 09:00
      taskId(3), // 14:30
      taskId(2), // untimed, created Nov 14
      taskId(4), // untimed, created Dec 13
      taskId(14), // no date, created Nov 22
      taskId(15),
    ]);
  });
});

describe('viewTitle', () => {
  const sl = [
    { id: 's', name: 'Saved', filter: DEFAULT_FILTER, sort: 0, updatedAt: '0', deleted: false },
  ];
  it('titles', () => {
    expect(viewTitle('all', ds.lists, sl)).toBe('All tasks');
    expect(viewTitle('today', ds.lists, sl)).toBe('Today');
    expect(viewTitle('upcoming', ds.lists, sl)).toBe('Upcoming');
    expect(viewTitle({ list: listId('Work') }, ds.lists, sl)).toBe('Work');
    expect(viewTitle({ smart: 's' }, ds.lists, sl)).toBe('Saved');
  });
});

describe('search params', () => {
  const names: Record<string, string> = {
    [tagId('homelab')]: 'homelab',
    [tagId('urgent')]: 'urgent',
  };
  const ids: Record<string, string> = { homelab: tagId('homelab'), urgent: tagId('urgent') };
  const toP = (x: TaskFilter) => filterToSearchParams(x, (id) => names[id]);
  const fromP = (p: ParamsLike) => filterFromSearchParams(p, (n) => ids[n]);

  it('default filter', () => {
    expect(toP(DEFAULT_FILTER).toString()).toBe('view=all');
    expect(fromP(createParams(''))).toEqual(DEFAULT_FILTER);
  });

  it('round-trips', () => {
    const cases: TaskFilter[] = [
      f({ tagIds: [tagId('homelab'), tagId('urgent')], mode: 'all' }),
      f({ view: 'today', due: 'week', showDone: true, search: 'tls cert' }),
      f({ view: { list: 'L1' }, listIds: ['a', 'b'] }),
      f({ view: { smart: 'S1' }, due: 'none' }),
      f({ view: 'upcoming', search: 'a&b=c,d' }),
    ];
    for (const c of cases) expect(fromP(toP(c))).toEqual(c);
    expect(toP(cases[0]!).toString()).toBe('view=all&tags=homelab%2Curgent&mode=all');
  });

  it('is robust to junk', () => {
    const p = createParams(
      'view=bogus&tags=nope,,HOMELAB,homelab&mode=x&due=never&done=yes&lists=,,',
    );
    expect(fromP(p)).toEqual({ ...DEFAULT_FILTER, tagIds: [tagId('homelab')] });
    expect(fromP(createParams('view=list:')).view).toBe('all');
    expect(fromP(createParams('view=smart:')).view).toBe('all');
  });
});
