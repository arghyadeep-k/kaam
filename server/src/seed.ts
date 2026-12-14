import {
  addDays,
  createClock,
  diffDays,
  INBOX_LIST_ID,
  localInstant,
  taskTagId,
  todayISO,
  ulid,
  type AnyOp,
  type ISODate,
  type RepeatRule,
} from '@kaam/shared';
import { createOp, SEED_DEVICE, type Store } from './store';

/** The design's "today" is Dec 14 (2026); every day below is an offset from it. */
const DESIGN_TODAY = '2026-12-14';
const DESIGN_YEAR = 2026;

const LISTS = ['Inbox', 'Personal', 'Work', 'Homelab', 'Groceries'];

const TAGS: Record<string, string> = {
  work: '#2F4FD8',
  home: '#C2410C',
  homelab: '#0F766E',
  errands: '#7C3AED',
  urgent: '#B91C1C',
  bills: '#A16207',
};

interface SeedTask {
  n: number;
  title: string;
  list: string;
  tags: string[];
  /** Day of December in the design; null means no date. */
  day: number | null;
  time?: string;
  repeat?: RepeatRule;
  reminder?: string;
  notes?: string;
  subtasks?: [string, boolean][];
  /** "Mon D" the design says the task was created on. */
  created?: string;
  done?: boolean;
}

const TASKS: SeedTask[] = [
  { n: 16, title: 'Renew domain names', list: 'Homelab', tags: ['homelab'], day: 3, done: true },
  { n: 17, title: 'Quarterly access review', list: 'Work', tags: ['work'], day: 8, done: true },
  {
    n: 18,
    title: 'Return library books',
    list: 'Personal',
    tags: ['errands'],
    day: 10,
    done: true,
  },
  {
    n: 1,
    title: 'Renew TLS certs on the reverse proxy',
    list: 'Homelab',
    tags: ['homelab', 'urgent'],
    day: 14,
    time: '09:00',
    repeat: { kind: 'days', every: 60 },
    reminder: 'T08:45',
    notes:
      'Current certs expire Dec 18. Use the DNS challenge; the HTTP one fails behind the tunnel.',
    subtasks: [
      ['Back up the current certs', true],
      ['Run renewal with the DNS challenge', false],
      ['Reload the proxy and check expiry', false],
    ],
    created: 'Dec 9',
  },
  {
    n: 2,
    title: 'Pay electric bill',
    list: 'Personal',
    tags: ['home', 'bills'],
    day: 14,
    repeat: { kind: 'monthlyOn', day: 14 },
    created: 'Nov 14',
  },
  {
    n: 3,
    title: 'Review incident postmortem draft',
    list: 'Work',
    tags: ['work', 'urgent'],
    day: 14,
    time: '14:30',
    created: 'Dec 11',
    done: true,
  },
  {
    n: 4,
    title: 'Reply to landlord about lease renewal',
    list: 'Inbox',
    tags: ['home'],
    day: 14,
    created: 'Dec 13',
  },
  {
    n: 5,
    title: 'Pick up dry cleaning',
    list: 'Personal',
    tags: ['errands'],
    day: 15,
    created: 'Dec 12',
  },
  {
    n: 6,
    title: 'Oat milk, coffee beans, eggs',
    list: 'Groceries',
    tags: ['errands'],
    day: 15,
    created: 'Dec 13',
  },
  {
    n: 7,
    title: 'Draft Q1 on-call rotation',
    list: 'Work',
    tags: ['work'],
    day: 16,
    time: '11:00',
    created: 'Dec 10',
  },
  {
    n: 8,
    title: 'Rotate offsite backup drive',
    list: 'Homelab',
    tags: ['homelab'],
    day: 17,
    repeat: { kind: 'weeks', every: 2 },
    created: 'Nov 5',
  },
  {
    n: 9,
    title: 'Replace furnace filter',
    list: 'Personal',
    tags: ['home'],
    day: 19,
    repeat: { kind: 'months', every: 3 },
    created: 'Sep 19',
  },
  {
    n: 10,
    title: 'Patch the hypervisor host',
    list: 'Homelab',
    tags: ['homelab'],
    day: 20,
    created: 'Dec 8',
  },
  {
    n: 11,
    title: 'Wrap holiday gifts',
    list: 'Personal',
    tags: ['home'],
    day: 23,
    created: 'Dec 1',
  },
  {
    n: 12,
    title: 'Book car service',
    list: 'Personal',
    tags: ['errands'],
    day: 28,
    created: 'Dec 6',
  },
  {
    n: 13,
    title: 'Pay internet bill',
    list: 'Personal',
    tags: ['bills'],
    day: 31,
    repeat: { kind: 'monthlyOn', day: 31 },
    created: 'Oct 31',
  },
  {
    n: 14,
    title: 'Sort garage shelves',
    list: 'Personal',
    tags: ['home'],
    day: null,
    created: 'Nov 22',
  },
  {
    n: 15,
    title: 'Try a new DNS blocklist',
    list: 'Homelab',
    tags: ['homelab'],
    day: null,
    created: 'Dec 2',
  },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local-time noon (or 09:00) of a date as an ISO instant. */
function instant(date: ISODate, hour = 9): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return localInstant(new Date(y, m - 1, d, hour, 0, 0));
}

/** Create the design's sample lists, tags and tasks. Goes through applyOps, so it syncs normally. */
export function seed(store: Store): void {
  const now = store.now();
  const today = todayISO(now);
  const off = (d: number) => addDays(today, d - 14);
  const createdOffset = (s: string): number => {
    const [mon, day] = s.split(' ') as [string, string];
    const iso = `${DESIGN_YEAR}-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
    return diffDays(iso, DESIGN_TODAY);
  };

  const clock = createClock(SEED_DEVICE, { wallNow: () => now.getTime() });
  clock.receive(store.clock.now());

  const listIds = new Map<string, string>();
  const tagIds = new Map<string, string>();
  const ops: AnyOp[] = [];

  LISTS.forEach((name, sort) => {
    const id = name === 'Inbox' ? INBOX_LIST_ID : ulid();
    listIds.set(name, id);
    ops.push(createOp(clock, 'list', id, { name, sort, createdAt: localInstant(now) }));
  });
  // Object order is the design's tag order (work, home, homelab, errands, urgent, bills).
  Object.entries(TAGS).forEach(([name, color], sort) => {
    const id = ulid();
    tagIds.set(name, id);
    ops.push(createOp(clock, 'tag', id, { name, color, sort }));
  });

  for (const t of TASKS) {
    const id = ulid();
    const due = t.day === null ? null : off(t.day);
    const createdDate = t.created
      ? addDays(today, createdOffset(t.created))
      : addDays(due ?? today, -7);
    ops.push(
      createOp(clock, 'task', id, {
        title: t.title,
        listId: listIds.get(t.list) as string,
        dueDate: due,
        dueTime: t.time ?? null,
        repeat: t.repeat ?? null,
        reminder: t.reminder ? `${today}${t.reminder}` : null,
        notes: t.notes ?? '',
        done: t.done ?? false,
        doneAt: t.done ? (t.n === 3 ? localInstant(now) : instant(due as ISODate, 12)) : null,
        createdAt: instant(createdDate),
      }),
    );
    for (const tag of t.tags) {
      const tagId = tagIds.get(tag) as string;
      ops.push(createOp(clock, 'taskTag', taskTagId(id, tagId), { taskId: id, tagId }));
    }
    (t.subtasks ?? []).forEach(([title, done], sort) => {
      ops.push(createOp(clock, 'subtask', ulid(), { taskId: id, title, done, sort }));
    });
  }

  const res = store.applyOps(ops, { internal: true });
  if (res.rejected.length) {
    throw new Error(`seed rejected: ${res.rejected[0]?.reason}`);
  }
}

export function seedIfEmpty(store: Store): boolean {
  if (!store.isEmpty()) return false;
  seed(store);
  return true;
}
