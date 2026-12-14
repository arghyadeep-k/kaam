import { describe, expect, it } from 'vitest';
import {
  addMonthKey,
  createdLabel,
  dayCountLabel,
  dueLabel,
  dueLong,
  formatTime,
  headerDate,
  monthGrid,
  monthTitle,
  phoneDayTitle,
  phoneMeta,
  reminderLabel,
  shortDate,
} from './dates';

const T = '2026-12-14';

describe('dates', () => {
  it('formatTime', () => {
    expect(formatTime('09:00')).toBe('9:00 AM');
    expect(formatTime('14:30')).toBe('2:30 PM');
    expect(formatTime('00:05')).toBe('12:05 AM');
    expect(formatTime('12:00')).toBe('12:00 PM');
    expect(formatTime('23:59')).toBe('11:59 PM');
  });

  it('shortDate adds the year only when it differs', () => {
    expect(shortDate('2026-12-16', T)).toBe('Wed, Dec 16');
    expect(shortDate('2027-01-02', T)).toBe('Sat, Jan 2, 2027');
    expect(shortDate('2025-12-31', T)).toBe('Wed, Dec 31, 2025');
  });

  it('dueLabel', () => {
    expect(dueLabel(null, null, T)).toBe('No date');
    expect(dueLabel(T, '09:00', T)).toBe('9:00 AM');
    expect(dueLabel(T, null, T)).toBe('Today');
    expect(dueLabel('2026-12-15', '09:00', T)).toBe('Tomorrow');
    expect(dueLabel('2026-12-16', null, T)).toBe('Wed, Dec 16');
    expect(dueLabel('2026-12-31', null, T)).toBe('Thu, Dec 31');
  });

  it('dueLong', () => {
    expect(dueLong('2026-12-14', '09:00', T)).toBe('Mon, Dec 14 at 9:00 AM');
    expect(dueLong('2026-12-14', null, T)).toBe('Mon, Dec 14');
    expect(dueLong(null, null, T)).toBe('No date');
  });

  it('phoneMeta', () => {
    expect(phoneMeta('Homelab', T, '09:00', T)).toBe('Homelab · 9:00 AM');
    expect(phoneMeta('Work', '2026-12-16', null, T)).toBe('Work · Wed');
    expect(phoneMeta('Work', '2026-12-20', null, T)).toBe('Work · Sun');
    expect(phoneMeta('Personal', '2026-12-23', null, T)).toBe('Personal · Dec 23');
    expect(phoneMeta('Personal', '2026-12-15', null, T)).toBe('Personal');
    expect(phoneMeta('Inbox', T, null, T)).toBe('Inbox');
    expect(phoneMeta('Inbox', null, null, T)).toBe('Inbox');
    expect(phoneMeta('Inbox', '2026-12-01', null, T)).toBe('Inbox');
  });

  it('headerDate, monthTitle', () => {
    expect(headerDate(T)).toBe('Monday, December 14');
    expect(monthTitle(2026, 12)).toBe('December 2026');
    expect(monthTitle(2027, 1)).toBe('January 2027');
  });

  it('createdLabel uses the local date of the instant', () => {
    expect(createdLabel(new Date(2026, 11, 9, 23, 30).toISOString(), T)).toBe('Created Dec 9');
    expect(createdLabel(new Date(2026, 11, 9, 0, 5).toISOString(), T)).toBe('Created Dec 9');
    expect(createdLabel(new Date(2025, 10, 3, 12).toISOString(), T)).toBe('Created Nov 3, 2025');
    expect(createdLabel('garbage', T)).toBe('');
  });

  it('reminderLabel', () => {
    expect(reminderLabel(null, T)).toBe('None');
    expect(reminderLabel('2026-12-14T08:45', T)).toBe('Today, 8:45 AM');
    expect(reminderLabel('2026-12-15T09:00', T)).toBe('Tomorrow, 9:00 AM');
    expect(reminderLabel('2026-12-16T09:00', T)).toBe('Wed, Dec 16, 9:00 AM');
    expect(reminderLabel('nope', T)).toBe('None');
  });

  it('phoneDayTitle and dayCountLabel', () => {
    expect(phoneDayTitle('2026-12-14', T)).toBe('Today · Mon, Dec 14');
    expect(phoneDayTitle('2026-12-15', T)).toBe('Tue, Dec 15');
    expect(dayCountLabel(3, 4)).toBe('3 open of 4');
    expect(dayCountLabel(0, 0)).toBe('');
  });

  it('monthGrid: Dec 2026 is 35 cells starting Nov 30, as in the design', () => {
    const g = monthGrid(2026, 12);
    expect(g).toHaveLength(35);
    expect(g[0]).toEqual({ date: '2026-11-30', inMonth: false });
    expect(g[1]).toEqual({ date: '2026-12-01', inMonth: true });
    expect(g[31]).toEqual({ date: '2026-12-31', inMonth: true });
    expect(g[32]).toEqual({ date: '2027-01-01', inMonth: false });
    expect(g.filter((c) => c.inMonth)).toHaveLength(31);
  });

  it('monthGrid: 42 cells when the month spills into a sixth week', () => {
    // Aug 2026 starts on Saturday: 5 + 31 = 36 > 35.
    const g = monthGrid(2026, 8);
    expect(g).toHaveLength(42);
    expect(g[0]?.date).toBe('2026-07-27');
    // Feb 2027 starts Monday and has 28 days.
    expect(monthGrid(2027, 2)).toHaveLength(35);
  });

  it('addMonthKey', () => {
    expect(addMonthKey(2026, 12, 1)).toEqual({ y: 2027, m: 1 });
    expect(addMonthKey(2026, 1, -1)).toEqual({ y: 2025, m: 12 });
    expect(addMonthKey(2026, 3, 0)).toEqual({ y: 2026, m: 3 });
    expect(addMonthKey(2026, 12, 14)).toEqual({ y: 2028, m: 2 });
  });
});
