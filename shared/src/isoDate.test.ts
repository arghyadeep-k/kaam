import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  compareISODate,
  daysInMonth,
  diffDays,
  isValidISODate,
  parseISODate,
  startOfWeekMon,
  toISODate,
  todayISO,
  weekdayMon0,
} from './isoDate';

describe('validity and parsing', () => {
  it('validates', () => {
    for (const ok of ['2024-02-29', '2000-02-29', '2026-12-31', '0001-01-01'])
      expect(isValidISODate(ok)).toBe(true);
    for (const bad of [
      '2023-02-29',
      '1900-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-04-31',
      '2026-1-1',
      '',
      'x',
      '2026-01-01T00:00',
    ])
      expect(isValidISODate(bad)).toBe(false);
  });
  it('parses and throws', () => {
    expect(parseISODate('2026-07-04')).toEqual({ y: 2026, m: 7, d: 4 });
    expect(() => parseISODate('2026-02-30')).toThrow();
  });
  it('daysInMonth', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe('addDays', () => {
  it.each([
    ['2026-01-31', 1, '2026-02-01'],
    ['2024-02-28', 1, '2024-02-29'],
    ['2024-02-29', 1, '2024-03-01'],
    ['2023-02-28', 1, '2023-03-01'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2026-03-08', 1, '2026-03-09'],
    ['2026-11-01', 1, '2026-11-02'],
    ['2026-01-01', 365, '2027-01-01'],
    ['2026-05-05', 0, '2026-05-05'],
    ['0099-12-31', 1, '0100-01-01'],
  ])('%s + %i = %s', (s, n, e) => expect(addDays(s, n as number)).toBe(e));
});

describe('addMonths', () => {
  it.each([
    ['2026-01-31', 1, undefined, '2026-02-28'],
    ['2024-01-31', 1, undefined, '2024-02-29'],
    ['2026-12-15', 1, undefined, '2027-01-15'],
    ['2026-01-15', -1, undefined, '2025-12-15'],
    ['2026-01-15', -13, undefined, '2024-12-15'],
    ['2026-01-15', 12, undefined, '2027-01-15'],
    ['2026-01-10', 1, 31, '2026-02-28'],
    ['2026-02-10', 1, 31, '2026-03-31'],
    ['2026-05-31', 1, undefined, '2026-06-30'],
    ['2026-05-31', 0, 15, '2026-05-15'],
  ])('%s +%i (clamp %s) = %s', (s, n, c, e) =>
    expect(addMonths(s, n as number, c as number | undefined)).toBe(e),
  );
});

describe('diff and weekday', () => {
  it('diffDays', () => {
    expect(diffDays('2026-03-01', '2026-02-01')).toBe(28);
    expect(diffDays('2024-03-01', '2024-02-01')).toBe(29);
    expect(diffDays('2026-01-01', '2026-01-02')).toBe(-1);
    expect(diffDays('2027-01-01', '2026-01-01')).toBe(365);
  });
  it('weekdayMon0', () => {
    expect(weekdayMon0('2026-12-14')).toBe(0); // Monday
    expect(weekdayMon0('2026-12-20')).toBe(6); // Sunday
    expect(weekdayMon0('1970-01-01')).toBe(3); // Thursday
    expect(weekdayMon0('1969-12-31')).toBe(2);
    expect(weekdayMon0('2024-02-29')).toBe(3);
  });
  it('startOfWeekMon', () => {
    expect(startOfWeekMon('2026-12-14')).toBe('2026-12-14');
    expect(startOfWeekMon('2026-12-20')).toBe('2026-12-14');
    expect(startOfWeekMon('2027-01-01')).toBe('2026-12-28');
  });
  it('compare', () => {
    expect(compareISODate('2026-01-01', '2026-01-02')).toBe(-1);
    expect(compareISODate('2026-01-02', '2026-01-02')).toBe(0);
    expect(compareISODate('2027-01-01', '2026-12-31')).toBe(1);
  });
});

// Run under several TZs via `npm run test:tz` (TZ is read at process start; see package.json).
describe('toISODate uses local parts', () => {
  it('matches local calendar fields regardless of TZ', () => {
    const d = new Date(2026, 2, 8, 23, 30); // local 23:30, around US DST start
    expect(toISODate(d)).toBe('2026-03-08');
    expect(toISODate(new Date(2026, 10, 1, 0, 5))).toBe('2026-11-01');
    expect(toISODate(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
    expect(todayISO(new Date(2024, 1, 29, 12))).toBe('2024-02-29');
  });
  it('addDays across DST changes is unaffected by TZ', () => {
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addDays('2026-10-31', 2)).toBe('2026-11-02');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(diffDays('2026-11-02', '2026-10-31')).toBe(2);
  });
});
