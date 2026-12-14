import { describe, expect, it } from 'vitest';
import type { Task, TaskView } from '@kaam/shared';
import {
  buildFeedUrl,
  groupByDate,
  monthParam,
  parseMonthParam,
  parseWeekParam,
  pillTitle,
  shortTime,
  splitDay,
  weekDays,
} from './calendarModel';

const view = (id: string, dueDate: string | null, dueTime: string | null = null): TaskView => ({
  task: { id, title: `T${id}`, dueDate, dueTime } as Task,
  list: undefined,
  tags: [],
  tagIds: [],
  subtasks: [],
});

describe('feed URL', () => {
  const s = { feedPath: '/feeds/tasks.ics', feedToken: 'tok123' };
  it('is origin + path + token', () => {
    expect(buildFeedUrl('https://kaam.lan', s, [], 'any')).toEqual({
      url: 'https://kaam.lan/feeds/tasks.ics?token=tok123',
      ready: true,
    });
  });
  it('adds the active tag filter', () => {
    expect(buildFeedUrl('https://kaam.lan', s, ['home', 'work'], 'all').url).toBe(
      'https://kaam.lan/feeds/tasks.ics?token=tok123&tags=home,work&mode=all',
    );
  });
  it('is not ready without a token or settings', () => {
    expect(
      buildFeedUrl('http://x', { feedPath: '/feeds/tasks.ics', feedToken: '' }, [], 'any'),
    ).toEqual({
      url: 'http://x/feeds/tasks.ics',
      ready: false,
    });
    expect(buildFeedUrl('http://x', null, ['a'], 'any').ready).toBe(false);
  });
});

describe('calendar model', () => {
  it('formats the pill time like the design', () => {
    expect(shortTime('09:00')).toBe('9:00');
    expect(shortTime('14:30')).toBe('2:30');
    expect(shortTime('11:00')).toBe('11:00');
    expect(pillTitle(view('1', '2026-12-14', '09:00'))).toBe('9:00 T1');
    expect(pillTitle(view('2', '2026-12-14'))).toBe('T2');
  });
  it('groups by date and skips unscheduled tasks', () => {
    const m = groupByDate([view('1', '2026-12-14'), view('2', '2026-12-14'), view('3', null)]);
    expect([...m.keys()]).toEqual(['2026-12-14']);
    expect(m.get('2026-12-14')).toHaveLength(2);
  });
  it('gives the Monday-first week', () => {
    const d = weekDays('2026-12-16');
    expect(d[0]).toBe('2026-12-14');
    expect(d[6]).toBe('2026-12-20');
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
  it('parses month and week params', () => {
    expect(parseMonthParam('2026-12')).toEqual({ y: 2026, m: 12 });
    expect(parseMonthParam('2026-13')).toBeNull();
    expect(parseMonthParam(null)).toBeNull();
    expect(monthParam({ y: 2026, m: 3 })).toBe('2026-03');
    expect(parseWeekParam('2026-12-14')).toBe('2026-12-14');
    expect(parseWeekParam('nope')).toBeNull();
  });
});
