import { describe, expect, it } from 'vitest';
import {
  groupByDate,
  monthKey,
  monthParam,
  parseMonthParam,
  parseWeekParam,
  weekDays,
} from './calendar';
import type { Task } from './types';
import type { TaskView } from './filter';

const view = (id: string, dueDate: string | null): TaskView => ({
  task: { id, title: id, dueDate, dueTime: null } as Task,
  list: undefined as never,
  liveListIds: new Set(),
  tags: [],
  tagIds: [],
  subtasks: [],
});

describe('groupByDate', () => {
  it('groups by due date, keeps input order and skips undated tasks', () => {
    const m = groupByDate([
      view('a', '2026-12-14'),
      view('b', null),
      view('c', '2026-12-15'),
      view('d', '2026-12-14'),
    ]);
    expect([...m.keys()]).toEqual(['2026-12-14', '2026-12-15']);
    expect(m.get('2026-12-14')?.map((v) => v.task.id)).toEqual(['a', 'd']);
    expect(m.has('null')).toBe(false);
  });
});

describe('month and week params', () => {
  it('parses and formats month=YYYY-MM', () => {
    expect(parseMonthParam('2026-12')).toEqual({ y: 2026, m: 12 });
    expect(parseMonthParam('2026-13')).toBeNull();
    expect(parseMonthParam('2026-00')).toBeNull();
    expect(parseMonthParam('2026-1')).toBeNull();
    expect(parseMonthParam(null)).toBeNull();
    expect(monthParam({ y: 2026, m: 3 })).toBe('2026-03');
    expect(monthParam({ y: 99, m: 3 })).toBe('0099-03');
    expect(monthKey('2026-12-14')).toBe('2026-12');
  });

  it('parses week=YYYY-MM-DD and rejects impossible dates', () => {
    expect(parseWeekParam('2026-12-14')).toBe('2026-12-14');
    expect(parseWeekParam('2026-02-31')).toBeNull();
    expect(parseWeekParam('nope')).toBeNull();
    expect(parseWeekParam(null)).toBeNull();
  });

  it('lists the Monday-first week', () => {
    const d = weekDays('2026-12-16');
    expect(d[0]).toBe('2026-12-14');
    expect(d[6]).toBe('2026-12-20');
    expect(d).toHaveLength(7);
    expect(weekDays('2026-12-20')[0]).toBe('2026-12-14');
    expect(weekDays('2026-12-21')[0]).toBe('2026-12-21');
  });
});
