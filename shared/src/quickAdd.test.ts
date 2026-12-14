import { describe, expect, it } from 'vitest';
import { parseQuickAdd, type QuickAddResult } from './quickAdd';

const TODAY = '2026-12-14'; // Monday
const NOW = '08:00';
const run = (s: string) => parseQuickAdd(s, TODAY, NOW);

describe('parseQuickAdd: the design placeholder', () => {
  it('Call plumber fri 9am #home ^Personal', () => {
    const r = run('Call plumber fri 9am #home ^Personal');
    expect(r).toMatchObject({
      title: 'Call plumber',
      dueDate: '2026-12-18',
      dueTime: '09:00',
      tagNames: ['home'],
      listName: 'Personal',
      repeat: null,
    });
    expect(r.tokens.map((t) => [t.kind, t.text])).toEqual([
      ['date', 'fri'],
      ['time', '9am'],
      ['tag', '#home'],
      ['list', '^Personal'],
    ]);
    for (const t of r.tokens) {
      expect('Call plumber fri 9am #home ^Personal'.slice(t.start, t.end)).toBe(t.text);
    }
  });
});

type Case = [string, Partial<QuickAddResult>];
const table: Case[] = [
  // dates
  ['Buy milk today', { title: 'Buy milk', dueDate: '2026-12-14' }],
  ['Buy milk tod', { title: 'Buy milk tod', dueDate: null }],
  ['Buy milk TMRW', { title: 'Buy milk', dueDate: '2026-12-15' }],
  ['Buy milk tomorrow', { title: 'Buy milk', dueDate: '2026-12-15' }],
  ['Buy milk tmr', { title: 'Buy milk', dueDate: '2026-12-15' }],
  ['Buy milk tom', { title: 'Buy milk tom', dueDate: null }],
  ['Call Tom', { title: 'Call Tom', dueDate: null }],
  ['Call Tom fri', { title: 'Call Tom', dueDate: '2026-12-18' }],
  [
    'Pick up sun cream #errands',
    { title: 'Pick up sun cream', dueDate: null, tagNames: ['errands'] },
  ],
  ['Pick up sun cream sun', { title: 'Pick up sun cream', dueDate: '2026-12-20' }],
  ['Sun tue', { title: 'Sun', dueDate: '2026-12-15' }],
  ['Wed lunch with Sam', { title: 'Wed lunch with Sam', dueDate: null }],
  [
    'Sat nav broken sat 9am #car',
    { title: 'Sat nav broken', dueDate: '2026-12-19', dueTime: '09:00' },
  ],
  ['Party on sat dress up', { title: 'Party dress up', dueDate: '2026-12-19' }],
  ['Party on sat', { title: 'Party', dueDate: '2026-12-19' }],
  ['Pay rent by fri please', { title: 'Pay rent please', dueDate: '2026-12-18' }],
  ['Report due wed', { title: 'Report', dueDate: '2026-12-16' }],
  ['Sun cream may need topping up', { title: 'Sun cream may need topping up', dueDate: null }],
  ['Party may 5', { title: 'Party', dueDate: '2027-05-05' }],
  ['Walk in mar', { title: 'Walk in mar', dueDate: null }],
  ['Run jun 3 #fit', { title: 'Run', dueDate: '2027-06-03', tagNames: ['fit'] }],
  ['Standup monday', { title: 'Standup', dueDate: '2026-12-14' }],
  ['Standup tue', { title: 'Standup', dueDate: '2026-12-15' }],
  ['Standup WEDNESDAY', { title: 'Standup', dueDate: '2026-12-16' }],
  ['Standup sun', { title: 'Standup', dueDate: '2026-12-20' }],
  ['Standup next monday', { title: 'Standup', dueDate: '2026-12-21' }],
  ['Standup next fri', { title: 'Standup', dueDate: '2026-12-25' }],
  ['Pay in 3 days', { title: 'Pay', dueDate: '2026-12-17' }],
  ['Pay in 1 day', { title: 'Pay', dueDate: '2026-12-15' }],
  ['Pay in 2 weeks', { title: 'Pay', dueDate: '2026-12-28' }],
  ['Gifts dec 20', { title: 'Gifts', dueDate: '2026-12-20' }],
  ['Gifts December 25', { title: 'Gifts', dueDate: '2026-12-25' }],
  ['Gifts 20 dec', { title: 'Gifts', dueDate: '2026-12-20' }],
  ['Gifts 3rd jan', { title: 'Gifts', dueDate: '2027-01-03' }],
  ['Gifts dec 1st', { title: 'Gifts', dueDate: '2027-12-01' }], // already past: next year
  ['Gifts dec 14', { title: 'Gifts', dueDate: '2026-12-14' }], // today is not past
  ['Gifts 12/20', { title: 'Gifts', dueDate: '2026-12-20' }],
  ['Gifts 3/5', { title: 'Gifts', dueDate: '2027-03-05' }],
  ['Gifts 2026-12-20', { title: 'Gifts', dueDate: '2026-12-20' }],
  ['Gifts 2030-01-31', { title: 'Gifts', dueDate: '2030-01-31' }],
  ['Leap feb 29', { title: 'Leap feb 29', dueDate: null }], // 2027 not a leap year
  ['Bad 2026-02-30', { title: 'Bad 2026-02-30', dueDate: null }],
  ['Bad 13/40', { title: 'Bad 13/40', dueDate: null }],
  ['Meeting fri, 9am.', { title: 'Meeting', dueDate: '2026-12-18', dueTime: '09:00' }],
  // times
  ['Call 9am', { title: 'Call', dueTime: '09:00', dueDate: '2026-12-14' }],
  ['Call 9 am', { title: 'Call', dueTime: '09:00' }],
  ['Call 9:30pm', { title: 'Call', dueTime: '21:30' }],
  ['Call 12am', { title: 'Call', dueTime: '00:00' }],
  ['Call 12pm', { title: 'Call', dueTime: '12:00' }],
  ['Call 14:00', { title: 'Call', dueTime: '14:00' }],
  ['Call at 9am', { title: 'Call', dueTime: '09:00' }],
  ['Call at noon', { title: 'Call', dueTime: '12:00' }],
  ['Call midnight', { title: 'Call', dueTime: '00:00', dueDate: '2026-12-15' }],
  ['Call at 7:15 PM tomorrow', { title: 'Call', dueTime: '19:15', dueDate: '2026-12-15' }],
  ['Call 7am', { title: 'Call', dueTime: '07:00', dueDate: '2026-12-15' }], // already past today
  ['Call 13pm', { title: 'Call 13pm', dueTime: null }],
  ['Call 25:00', { title: 'Call 25:00', dueTime: null }],
  ['Call 0am', { title: 'Call 0am', dueTime: null }],
  // tags & lists
  ['x #Home #home #Work', { title: 'x', tagNames: ['home', 'work'] }],
  ['x #a_b-c1', { title: 'x', tagNames: ['a_b-c1'] }],
  ['x #', { title: 'x #', tagNames: [] }],
  ['x #-bad', { title: 'x #-bad', tagNames: [] }],
  ['x #' + 'a'.repeat(41), { title: 'x #' + 'a'.repeat(41), tagNames: [] }],
  ['x #' + 'a'.repeat(40), { title: 'x', tagNames: ['a'.repeat(40)] }],
  ['x #home,', { title: 'x', tagNames: ['home'] }],
  ['x ^Work', { title: 'x', listName: 'Work' }],
  ['x ^Work ^Personal', { title: 'x', listName: 'Personal' }],
  ['x ^"Side Projects"', { title: 'x', listName: 'Side Projects' }],
  ['x ^"Side Projects" ^Work', { title: 'x', listName: 'Work' }],
  ['x ^Work ^"Side Projects"', { title: 'x', listName: 'Side Projects' }],
  ['x ^', { title: 'x ^', listName: null }],
  // repeats
  ['Water plants daily', { title: 'Water plants', repeat: { kind: 'days', every: 1 } }],
  ['Water plants weekly', { title: 'Water plants', repeat: { kind: 'weeks', every: 1 } }],
  ['Water plants monthly', { title: 'Water plants', repeat: { kind: 'months', every: 1 } }],
  ['Water every day', { title: 'Water', repeat: { kind: 'days', every: 1 } }],
  ['Water every week', { title: 'Water', repeat: { kind: 'weeks', every: 1 } }],
  ['Water every month', { title: 'Water', repeat: { kind: 'months', every: 1 } }],
  ['Water every 2 days', { title: 'Water', repeat: { kind: 'days', every: 2 } }],
  ['Water every 3 weeks', { title: 'Water', repeat: { kind: 'weeks', every: 3 } }],
  ['Water every 6 months', { title: 'Water', repeat: { kind: 'months', every: 6 } }],
  ['Rent every month on the 14th', { title: 'Rent', repeat: { kind: 'monthlyOn', day: 14 } }],
  ['Rent every month on 1st', { title: 'Rent', repeat: { kind: 'monthlyOn', day: 1 } }],
  [
    'Rent every month on the 40th',
    { title: 'Rent on the 40th', repeat: { kind: 'months', every: 1 } },
  ],
  ['Water every', { title: 'Water every', repeat: null }],
  ['Water every 0 days', { title: 'Water every 0 days', repeat: null }],
  ['Water every blue moon', { title: 'Water every blue moon', repeat: null }],
  [
    'Rent monthly fri 9am #bills',
    {
      title: 'Rent',
      repeat: { kind: 'months', every: 1 },
      dueDate: '2026-12-18',
      dueTime: '09:00',
      tagNames: ['bills'],
    },
  ],
  // tricky: whole words only
  ["Read monday's report", { title: "Read monday's report", dueDate: null }],
  ['Todayish plan', { title: 'Todayish plan', dueDate: null }],
  ['Pick up tomorrowland tickets', { title: 'Pick up tomorrowland tickets', dueDate: null }],
  ['Fix the 1999 bug', { title: 'Fix the 1999 bug', dueDate: null, dueTime: null }],
  ['Year 1999', { title: 'Year 1999', dueTime: null }],
  ['Mail bob#1@example.com', { title: 'Mail bob#1@example.com', tagNames: [] }],
  ['Email me@x.com about#it', { title: 'Email me@x.com about#it', tagNames: [] }],
  ['See page#3', { title: 'See page#3', tagNames: [] }],
  ['Hash # alone', { title: 'Hash # alone', tagNames: [] }],
  ['Weekday words satisfy sunny', { title: 'Weekday words satisfy sunny', dueDate: null }],
  ['Spend 5 am I late', { title: 'Spend I late', dueTime: '05:00' }],
  ['Tonight stuff', { title: 'Tonight stuff', dueDate: null }],
  ['Meet at the park', { title: 'Meet at the park', dueTime: null }],
  ['Meet at', { title: 'Meet at', dueTime: null }],
  ['Meet in the park', { title: 'Meet in the park', dueDate: null }],
  ['Meet in 5 minutes', { title: 'Meet in 5 minutes', dueDate: null }],
  ['Meet next week', { title: 'Meet next week', dueDate: null }],
  ['Second date: fri sat', { title: 'Second date: fri', dueDate: '2026-12-19' }],
  // whitespace & emptiness
  ['  lots   of   space  tomorrow  ', { title: 'lots of space', dueDate: '2026-12-15' }],
  ['tab\tseparated\tfri', { title: 'tab separated', dueDate: '2026-12-18' }],
  ['fri 9am #home', { title: '', dueDate: '2026-12-18', dueTime: '09:00', tagNames: ['home'] }],
  [
    '',
    {
      title: '',
      dueDate: null,
      dueTime: null,
      tagNames: [],
      listName: null,
      repeat: null,
      tokens: [],
    },
  ],
  ['    ', { title: '', tokens: [] }],
  ['Ünïcode títle ^Café', { title: 'Ünïcode títle', listName: 'Café' }],
  ['Emoji 🎉 party tmr', { title: 'Emoji 🎉 party', dueDate: '2026-12-15' }],
];

describe('parseQuickAdd: table', () => {
  it('has at least 40 cases', () => {
    expect(table.length).toBeGreaterThanOrEqual(40);
  });
  it.each(table)('%j', (input, expected) => {
    expect(run(input)).toMatchObject(expected);
  });
});

describe('parseQuickAdd: details', () => {
  it('a time without a date picks today if still ahead, else tomorrow', () => {
    expect(parseQuickAdd('x 9am', TODAY, '08:59').dueDate).toBe('2026-12-14');
    expect(parseQuickAdd('x 9am', TODAY, '09:00').dueDate).toBe('2026-12-15');
    expect(parseQuickAdd('x 9am', TODAY, '23:00').dueDate).toBe('2026-12-15');
    expect(parseQuickAdd('x 9am fri', TODAY, '23:00').dueDate).toBe('2026-12-18');
  });

  it('defaults `now` to the clock without throwing', () => {
    const r = parseQuickAdd('x 9am', TODAY);
    expect(['2026-12-14', '2026-12-15']).toContain(r.dueDate);
  });

  it('"at" is consumed with the time and part of its token', () => {
    const input = 'Call at 9am sharp';
    const r = run(input);
    expect(r.title).toBe('Call sharp');
    expect(r.tokens).toHaveLength(1);
    expect(input.slice(r.tokens[0]!.start, r.tokens[0]!.end)).toBe('at 9am');
  });

  it('multi-word tokens span their words', () => {
    const input = 'Pay rent next friday every month on the 14th ^"Home Stuff"';
    const r = run(input);
    expect(r.tokens.map((t) => [t.kind, t.text])).toEqual([
      ['date', 'next friday'],
      ['repeat', 'every month on the 14th'],
      ['list', '^"Home Stuff"'],
    ]);
    expect(r.title).toBe('Pay rent');
    for (const t of r.tokens) expect(input.slice(t.start, t.end)).toBe(t.text);
  });

  it('weekday roll: next occurrence, today means today, "next" skips this week', () => {
    // Today is Monday; from a Friday, "mon" is the following Monday and "next mon" a week later.
    expect(parseQuickAdd('x mon', '2026-12-18', NOW).dueDate).toBe('2026-12-21');
    expect(parseQuickAdd('x next mon', '2026-12-18', NOW).dueDate).toBe('2026-12-21');
    expect(parseQuickAdd('x next sun', '2026-12-18', NOW).dueDate).toBe('2026-12-27');
    expect(parseQuickAdd('x fri', '2026-12-18', NOW).dueDate).toBe('2026-12-18');
  });

  it('month/day rolls into the next year across the boundary', () => {
    expect(parseQuickAdd('x dec 20', '2026-12-31', NOW).dueDate).toBe('2027-12-20');
    expect(parseQuickAdd('x jan 2', '2026-12-31', NOW).dueDate).toBe('2027-01-02');
    expect(parseQuickAdd('x feb 29', '2027-12-31', NOW).dueDate).toBe('2028-02-29');
  });

  it('never throws on hostile input', () => {
    const nasty = [
      '^"',
      '^""',
      '^"unterminated',
      '#'.repeat(500),
      'in 99999999999999999999 days',
      'every 99999 days',
      '\u0000\u0001 fri',
      'a'.repeat(10000),
      '12/',
      '/12',
      '2026-13-45',
      'next',
      'in',
      'every month on the',
      'dec',
      '20',
    ];
    for (const s of nasty) expect(() => run(s)).not.toThrow();
    expect(run('^"').title).toBe('^"');
  });
});
