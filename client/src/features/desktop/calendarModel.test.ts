import { describe, expect, it } from 'vitest';
import type { Task, TaskView } from '@kaam/shared';
import { pillTitle, shortTime, splitDay } from './calendarModel';

const view = (id: string, dueDate: string | null, dueTime: string | null = null): TaskView => ({
  task: { id, title: `T${id}`, dueDate, dueTime } as Task,
  list: undefined,
  tags: [],
  tagIds: [],
  subtasks: [],
});

describe('calendar model', () => {
  it('formats the pill time like the design', () => {
    expect(shortTime('09:00')).toBe('9:00');
    expect(shortTime('14:30')).toBe('2:30');
    expect(shortTime('11:00')).toBe('11:00');
    expect(pillTitle(view('1', '2026-12-14', '09:00'))).toBe('9:00 T1');
    expect(pillTitle(view('2', '2026-12-14'))).toBe('T2');
  });
  it('splits a day into all-day and timed, sorted by time', () => {
    const { allDay, timed } = splitDay([
      view('1', 'd', '14:30'),
      view('2', 'd'),
      view('3', 'd', '09:00'),
    ]);
    expect(allDay.map((v) => v.task.id)).toEqual(['2']);
    expect(timed.map((v) => v.task.id)).toEqual(['3', '1']);
  });
});
