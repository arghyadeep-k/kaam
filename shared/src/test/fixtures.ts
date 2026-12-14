import type { Dataset } from '../filter';
import type { ISODate, RepeatRule, Task } from '../types';

/** The design's "today": Monday, Dec 14 2026. */
export const TODAY: ISODate = '2026-12-14';

export const LIST_NAMES = ['Inbox', 'Personal', 'Work', 'Homelab', 'Groceries'] as const;
export const TAG_COLORS = {
  work: '#2F4FD8',
  home: '#C2410C',
  homelab: '#0F766E',
  errands: '#7C3AED',
  urgent: '#B91C1C',
  bills: '#A16207',
} as const;

export interface DesignTask {
  id: number;
  title: string;
  list: (typeof LIST_NAMES)[number];
  tags: (keyof typeof TAG_COLORS)[];
  /** Day of December 2026, or null for no date. */
  day: number | null;
  time?: string;
  repeat?: RepeatRule;
  done?: boolean;
  /** Month/day the design says it was created. */
  created: [number, number];
  /** Month/day it was completed (local), when done. */
  doneOn?: [number, number];
}

/** The 18 sample tasks from the artboards (ids 16..18 only appear in the calendar boards). */
export const DESIGN_TASKS: DesignTask[] = [
  {
    id: 1,
    title: 'Renew TLS certs on the reverse proxy',
    list: 'Homelab',
    tags: ['homelab', 'urgent'],
    day: 14,
    time: '09:00',
    repeat: { kind: 'days', every: 60 },
    created: [12, 9],
  },
  {
    id: 2,
    title: 'Pay electric bill',
    list: 'Personal',
    tags: ['home', 'bills'],
    day: 14,
    repeat: { kind: 'monthlyOn', day: 14 },
    created: [11, 14],
  },
  {
    id: 3,
    title: 'Review incident postmortem draft',
    list: 'Work',
    tags: ['work', 'urgent'],
    day: 14,
    time: '14:30',
    done: true,
    doneOn: [12, 14],
    created: [12, 11],
  },
  {
    id: 4,
    title: 'Reply to landlord about lease renewal',
    list: 'Inbox',
    tags: ['home'],
    day: 14,
    created: [12, 13],
  },
  {
    id: 5,
    title: 'Pick up dry cleaning',
    list: 'Personal',
    tags: ['errands'],
    day: 15,
    created: [12, 12],
  },
  {
    id: 6,
    title: 'Oat milk, coffee beans, eggs',
    list: 'Groceries',
    tags: ['errands'],
    day: 15,
    created: [12, 13],
  },
  {
    id: 7,
    title: 'Draft Q1 on-call rotation',
    list: 'Work',
    tags: ['work'],
    day: 16,
    time: '11:00',
    created: [12, 10],
  },
  {
    id: 8,
    title: 'Rotate offsite backup drive',
    list: 'Homelab',
    tags: ['homelab'],
    day: 17,
    repeat: { kind: 'weeks', every: 2 },
    created: [11, 5],
  },
  {
    id: 9,
    title: 'Replace furnace filter',
    list: 'Personal',
    tags: ['home'],
    day: 19,
    repeat: { kind: 'months', every: 3 },
    created: [9, 19],
  },
  {
    id: 10,
    title: 'Patch the hypervisor host',
    list: 'Homelab',
    tags: ['homelab'],
    day: 20,
    created: [12, 8],
  },
  {
    id: 11,
    title: 'Wrap holiday gifts',
    list: 'Personal',
    tags: ['home'],
    day: 23,
    created: [12, 1],
  },
  {
    id: 12,
    title: 'Book car service',
    list: 'Personal',
    tags: ['errands'],
    day: 28,
    created: [12, 6],
  },
  {
    id: 13,
    title: 'Pay internet bill',
    list: 'Personal',
    tags: ['bills'],
    day: 31,
    repeat: { kind: 'monthlyOn', day: 31 },
    created: [10, 31],
  },
  {
    id: 14,
    title: 'Sort garage shelves',
    list: 'Personal',
    tags: ['home'],
    day: null,
    created: [11, 22],
  },
  {
    id: 15,
    title: 'Try a new DNS blocklist',
    list: 'Homelab',
    tags: ['homelab'],
    day: null,
    created: [12, 2],
  },
  {
    id: 16,
    title: 'Renew domain names',
    list: 'Homelab',
    tags: ['homelab'],
    day: 3,
    done: true,
    doneOn: [12, 3],
    created: [11, 20],
  },
  {
    id: 17,
    title: 'Quarterly access review',
    list: 'Work',
    tags: ['work'],
    day: 8,
    done: true,
    doneOn: [12, 8],
    created: [11, 25],
  },
  {
    id: 18,
    title: 'Return library books',
    list: 'Personal',
    tags: ['errands'],
    day: 10,
    done: true,
    doneOn: [12, 10],
    created: [12, 1],
  },
];

const pad = (n: number) => String(n).padStart(2, '0');
export const taskId = (n: number) => `task-${pad(n)}`;
export const listId = (name: string) => `list-${name.toLowerCase()}`;
export const tagId = (name: string) => `tag-${name}`;
export const smartId = (n: number) => `smart-${pad(n)}`;

/** Local-time instant, so tests behave the same in every timezone. */
function localInstant(month: number, day: number, hour = 10): string {
  return new Date(2026, month - 1, day, hour, 0, 0).toISOString();
}

/** Builds the full design dataset. Every entity has `updatedAt` "0" and `deleted: false`. */
export function designDataset(): Dataset {
  const base = { updatedAt: '0', deleted: false };
  const lists = LIST_NAMES.map((name, i) => ({
    ...base,
    id: listId(name),
    name,
    sort: i,
    createdAt: localInstant(1, 1),
  }));
  const tags = (Object.keys(TAG_COLORS) as (keyof typeof TAG_COLORS)[]).map((name, i) => ({
    ...base,
    id: tagId(name),
    name,
    color: TAG_COLORS[name],
    sort: i,
  }));
  const tasks: Task[] = DESIGN_TASKS.map((t) => ({
    ...base,
    id: taskId(t.id),
    title: t.title,
    listId: listId(t.list),
    dueDate: t.day === null ? null : `2026-12-${pad(t.day)}`,
    dueTime: t.time ?? null,
    repeat: t.repeat ?? null,
    reminder: t.id === 1 ? '2026-12-14T08:45' : null,
    notes:
      t.id === 1
        ? 'Current certs expire Dec 18. Use the DNS challenge; the HTTP one fails behind the tunnel.'
        : '',
    done: !!t.done,
    doneAt: t.doneOn ? localInstant(t.doneOn[0], t.doneOn[1], 15) : null,
    createdAt: localInstant(t.created[0], t.created[1]),
    repeatOf: null,
  }));
  const taskTags = DESIGN_TASKS.flatMap((t) =>
    t.tags.map((name) => ({
      ...base,
      id: `${taskId(t.id)}:${tagId(name)}`,
      taskId: taskId(t.id),
      tagId: tagId(name),
    })),
  );
  const subtasks = [
    ['Back up the current certs', true],
    ['Run renewal with the DNS challenge', false],
    ['Reload the proxy and check expiry', false],
  ].map(([title, done], i) => ({
    ...base,
    id: `sub-${i + 1}`,
    taskId: taskId(1),
    title: title as string,
    done: done as boolean,
    sort: i,
  }));
  return { tasks, taskTags, lists, tags, subtasks, smartLists: [] };
}
