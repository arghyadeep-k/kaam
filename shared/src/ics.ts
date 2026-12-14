import { parseHLC } from './hlc';
import { addDays } from './isoDate';
import type { HHMM, HLC, ID, ISODate } from './types';

/** A task flattened for the calendar feed (names instead of ids). */
export interface IcsTask {
  id: ID;
  title: string;
  dueDate: ISODate | null;
  dueTime: HHMM | null;
  done: boolean;
  doneAt: string | null;
  notes: string;
  listName: string;
  tagNames: string[];
  updatedAt: HLC;
  createdAt: string;
}

const CRLF = '\r\n';
const DAY_MS = 86_400_000;
/** Completed tasks stay in the feed for this long after `doneAt`. */
const DONE_RETENTION_MS = 30 * DAY_MS;
/** SEQUENCE counts seconds from this instant (2020-01-01T00:00:00Z). */
const SEQUENCE_EPOCH_MS = Date.UTC(2020, 0, 1);
const MAX_INT32 = 2_147_483_647;

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and newlines. */
export function escapeText(s: string): string {
  return (
    s
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n')
      // Strip C0 control characters (keeping \t and the \n escaped above) and DEL.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
  );
}

/** UTF-8 byte length (no TextEncoder: this package targets plain ES, without DOM or Node typings). */
function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

/**
 * Fold a content line so no physical line exceeds 75 octets (UTF-8 bytes, excluding CRLF).
 * Continuation lines start with one space, which counts toward their 75. Splits only on code
 * point boundaries so multibyte characters (CJK, emoji) are never cut.
 */
export function foldLine(line: string): string {
  if (utf8Length(line) <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = utf8Length(ch);
    if (curBytes + n > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
      limit = 74;
    }
    cur += ch;
    curBytes += n;
  }
  if (cur) out.push(cur);
  return out.join(CRLF + ' ');
}

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

function utcStamp(d: Date): string {
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function compactDate(d: ISODate): string {
  return d.replace(/-/g, '');
}

/**
 * Monotonic 32-bit SEQUENCE from an HLC: whole seconds since 2020-01-01 UTC of its wall-clock
 * part, clamped to [0, 2^31-1] (good until 2088). Later edits never get a smaller value, so
 * calendar clients pick up changes. Two edits within the same second share a value.
 */
export function icsSequence(updatedAt: HLC): number {
  let ms = 0;
  try {
    ms = parseHLC(updatedAt).ms;
  } catch {
    return 0;
  }
  return Math.min(MAX_INT32, Math.max(0, Math.floor((ms - SEQUENCE_EPOCH_MS) / 1000)));
}

function eventLines(t: IcsTask, now: Date, durationMin: number): string[] | null {
  if (!t.dueDate) return null;
  if (t.done && t.doneAt) {
    const doneMs = Date.parse(t.doneAt);
    if (Number.isFinite(doneMs) && doneMs < now.getTime() - DONE_RETENTION_MS) return null;
  }
  const lines: string[] = ['BEGIN:VEVENT', `UID:${t.id}@kaam`, `DTSTAMP:${utcStamp(now)}`];
  if (t.dueTime && /^\d{2}:\d{2}$/.test(t.dueTime)) {
    const [h, m] = t.dueTime.split(':').map(Number) as [number, number];
    const total = h * 60 + m + durationMin;
    const endDate = addDays(t.dueDate, Math.floor(total / 1440));
    const rem = total % 1440;
    lines.push(
      `DTSTART:${compactDate(t.dueDate)}T${pad(h)}${pad(m)}00`,
      `DTEND:${compactDate(endDate)}T${pad(Math.floor(rem / 60))}${pad(rem % 60)}00`,
    );
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDate(t.dueDate)}`,
      `DTEND;VALUE=DATE:${compactDate(addDays(t.dueDate, 1))}`,
    );
  }
  lines.push(`SUMMARY:${escapeText((t.done ? '✓ ' : '') + t.title)}`);
  const desc = [t.notes, t.listName ? `List: ${t.listName}` : ''].filter(Boolean).join('\n\n');
  if (desc) lines.push(`DESCRIPTION:${escapeText(desc)}`);
  if (t.tagNames.length) lines.push(`CATEGORIES:${t.tagNames.map(escapeText).join(',')}`);
  lines.push('STATUS:CONFIRMED', `SEQUENCE:${icsSequence(t.updatedAt)}`, 'END:VEVENT');
  return lines;
}

/** Build an RFC 5545 calendar (CRLF line endings, folded at 75 octets) with one VEVENT per dated task. */
export function buildICS(
  tasks: IcsTask[],
  opts: { calName?: string; now: Date; durationMin?: number },
): string {
  const duration = opts.durationMin ?? 30;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Kaam//Tasks//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.calName ?? 'Kaam')}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M',
  ];
  for (const t of tasks) {
    const ev = eventLines(t, opts.now, duration);
    if (ev) lines.push(...ev);
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}
