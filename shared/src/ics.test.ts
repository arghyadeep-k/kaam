import ICAL from 'ical.js';
import { describe, expect, it } from 'vitest';
import { encodeHLC } from './hlc';
import { buildICS, escapeText, foldLine, icsSequence, type IcsTask } from './ics';

const NOW = new Date('2026-12-14T08:30:15Z');
const UPD = encodeHLC(Date.UTC(2026, 11, 1), 0, 'dev');
const SEQ = Math.floor((Date.UTC(2026, 11, 1) - Date.UTC(2020, 0, 1)) / 1000);

function task(over: Partial<IcsTask> = {}): IcsTask {
  return {
    id: 'T1',
    title: 'Renew TLS certs',
    dueDate: '2026-12-14',
    dueTime: '09:00',
    done: false,
    doneAt: null,
    notes: '',
    listName: 'Homelab',
    tagNames: ['homelab', 'urgent'],
    updatedAt: UPD,
    createdAt: '2026-12-09T10:00:00.000Z',
    ...over,
  };
}

// Independent of the implementation: percent-encoding emits one %XX per UTF-8 byte.
const bytes = (s: string) => encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, 'x').length;

describe('buildICS golden', () => {
  it('matches the full fixture', () => {
    const out = buildICS(
      [
        task({ notes: 'Use DNS challenge; HTTP fails, behind tunnel.\nSecond line' }),
        task({ id: 'T2', title: 'Pay bill', dueTime: null, dueDate: '2026-12-31', tagNames: [] }),
        task({
          id: 'T3',
          title: 'Review',
          done: true,
          doneAt: '2026-12-14T10:00:00.000Z',
          dueTime: '23:45',
        }),
      ],
      { now: NOW },
    );
    expect(icsSequence(UPD)).toBe(SEQ);
    const expected = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Kaam//Tasks//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Kaam',
      'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
      'X-PUBLISHED-TTL:PT15M',
      'BEGIN:VEVENT',
      'UID:T1@kaam',
      'DTSTAMP:20261214T083015Z',
      'DTSTART:20261214T090000',
      'DTEND:20261214T093000',
      'SUMMARY:Renew TLS certs',
      'DESCRIPTION:Use DNS challenge\\; HTTP fails\\, behind tunnel.\\nSecond line\\n\\',
      ' nList: Homelab',
      'CATEGORIES:homelab,urgent',
      'STATUS:CONFIRMED',
      `SEQUENCE:${SEQ}`,
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:T2@kaam',
      'DTSTAMP:20261214T083015Z',
      'DTSTART;VALUE=DATE:20261231',
      'DTEND;VALUE=DATE:20270101',
      'SUMMARY:Pay bill',
      'DESCRIPTION:List: Homelab',
      'STATUS:CONFIRMED',
      `SEQUENCE:${SEQ}`,
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:T3@kaam',
      'DTSTAMP:20261214T083015Z',
      'DTSTART:20261214T234500',
      'DTEND:20261215T001500',
      'SUMMARY:✓ Review',
      'DESCRIPTION:List: Homelab',
      'CATEGORIES:homelab,urgent',
      'STATUS:CONFIRMED',
      `SEQUENCE:${SEQ}`,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ];
    expect(out).toBe(expected.join('\r\n'));
    expect(out).not.toMatch(/[^\r]\n/);
  });

  it('uses calName and custom duration', () => {
    const out = buildICS([task()], { now: NOW, calName: 'Mine; x', durationMin: 90 });
    expect(out).toContain('X-WR-CALNAME:Mine\\; x\r\n');
    expect(out).toContain('DTEND:20261214T103000\r\n');
  });
});

describe('folding', () => {
  it('leaves short lines alone', () => {
    expect(foldLine('A'.repeat(75))).toBe('A'.repeat(75));
  });
  it('folds ASCII at 75 then 74 plus the leading space', () => {
    const parts = foldLine('A'.repeat(200)).split('\r\n');
    expect(parts.map((p) => p.length)).toEqual([75, 75, 52]);
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
  });
  it.each([
    ['emoji', '😀'],
    ['CJK', '日'],
    ['2-byte', 'é'],
  ])('never splits a %s and respects 75 octets', (_n, ch) => {
    for (let pad = 0; pad < 5; pad++) {
      const line = 'X'.repeat(70 + pad) + ch.repeat(30);
      const folded = foldLine(line);
      for (const p of folded.split('\r\n')) expect(bytes(p)).toBeLessThanOrEqual(75);
      const unfolded = folded.replace(/\r\n /g, '');
      expect(unfolded).toBe(line);
      expect(unfolded).not.toContain('�');
    }
  });
  it('folds long summaries in the calendar', () => {
    const out = buildICS([task({ title: '日本語のタスク'.repeat(12) })], { now: NOW });
    for (const l of out.split('\r\n')) expect(bytes(l)).toBeLessThanOrEqual(75);
  });
});

describe('escaping', () => {
  it('escapes backslash, semicolon, comma, newline', () => {
    expect(escapeText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });
  it('escapes tag names but separates with a bare comma', () => {
    const out = buildICS([task({ tagNames: ['a,b', 'c'] })], { now: NOW });
    expect(out).toContain('CATEGORIES:a\\,b,c\r\n');
  });
});

describe('timed vs untimed and filtering', () => {
  it('untimed tasks are all-day', () => {
    const out = buildICS([task({ dueTime: null })], { now: NOW });
    expect(out).toContain('DTSTART;VALUE=DATE:20261214');
    expect(out).toContain('DTEND;VALUE=DATE:20261215');
  });
  it('skips tasks without a date', () => {
    const out = buildICS([task({ dueDate: null, dueTime: null })], { now: NOW });
    expect(out).not.toContain('BEGIN:VEVENT');
  });
  it('drops done tasks older than 30 days, keeps recent ones', () => {
    const old = task({ id: 'OLD', done: true, doneAt: '2026-11-10T00:00:00.000Z' });
    const recent = task({ id: 'NEW', done: true, doneAt: '2026-11-20T00:00:00.000Z' });
    const out = buildICS([old, recent], { now: NOW });
    expect(out).not.toContain('UID:OLD@kaam');
    expect(out).toContain('UID:NEW@kaam');
  });
  it('sequence is monotonic and fits int32', () => {
    const a = icsSequence(encodeHLC(Date.UTC(2026, 0, 1), 0, 'd'));
    const b = icsSequence(encodeHLC(Date.UTC(2026, 0, 2), 0, 'd'));
    expect(b).toBeGreaterThan(a);
    expect(icsSequence(encodeHLC(999999999999999, 0, 'd'))).toBe(2147483647);
    expect(icsSequence(encodeHLC(0, 0, ''))).toBe(0);
  });
});

describe('parses with ical.js', () => {
  it('round-trips events and fields', () => {
    const title = '日本語 😀 ' + 'x'.repeat(100);
    const out = buildICS(
      [
        task({ notes: 'Note; with, specials\nline2', title }),
        task({ id: 'T2', title: 'All day', dueTime: null, dueDate: '2026-12-31' }),
        task({ id: 'T3', title: 'Done', done: true, doneAt: '2026-12-13T00:00:00.000Z' }),
      ],
      { now: NOW },
    );
    const cal = new ICAL.Component(ICAL.parse(out));
    expect(cal.getFirstPropertyValue('version')).toBe('2.0');
    expect(cal.getFirstPropertyValue('prodid')).toBe('-//Kaam//Tasks//EN');
    expect(cal.getFirstPropertyValue('x-wr-calname')).toBe('Kaam');
    const events = cal.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c));
    expect(events).toHaveLength(3);
    const [e1, e2, e3] = events as [ICAL.Event, ICAL.Event, ICAL.Event];
    expect(e1.uid).toBe('T1@kaam');
    expect(e1.summary).toBe(title);
    expect(e1.description).toBe('Note; with, specials\nline2\n\nList: Homelab');
    expect(e1.startDate.isDate).toBe(false);
    expect(e1.startDate.toString()).toBe('2026-12-14T09:00:00');
    expect(e1.endDate.toString()).toBe('2026-12-14T09:30:00');
    expect(
      e1.component.getAllProperties('categories').flatMap((p) => p.getValues() as string[]),
    ).toEqual(['homelab', 'urgent']);
    expect(e1.component.getFirstPropertyValue('status')).toBe('CONFIRMED');
    expect(e2.startDate.isDate).toBe(true);
    expect(e2.startDate.toString()).toBe('2026-12-31');
    expect(e2.endDate.toString()).toBe('2027-01-01');
    expect(e3.summary).toBe('✓ Done');
    expect(String(e1.component.getFirstPropertyValue('dtstamp'))).toBe('2026-12-14T08:30:15Z');
  });
});

describe('escapeText control characters', () => {
  it('strips C0 controls (except newline) and DEL', () => {
    expect(escapeText('a\u0000b\u0007c\u001Bd\u007Fe')).toBe('abcde');
    expect(escapeText('x\ry\nz')).toBe('x\\ny\\nz');
    expect(escapeText('a\u000Bb\u000Cc')).toBe('abc');
  });
});
