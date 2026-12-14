import { normalizeTagName } from './builtins';
import { addDays, daysInMonth, parseISODate, startOfWeekMon, weekdayMon0 } from './isoDate';
import type { HHMM, ISODate, RepeatRule } from './types';

export type QuickToken = {
  kind: 'date' | 'time' | 'tag' | 'list' | 'repeat';
  text: string;
  start: number;
  end: number;
};

export interface QuickAddResult {
  title: string;
  dueDate: ISODate | null;
  dueTime: HHMM | null;
  tagNames: string[];
  listName: string | null;
  repeat: RepeatRule | null;
  tokens: QuickToken[];
}

interface Word {
  start: number;
  /** End of the whole whitespace-delimited word, including trailing punctuation. */
  end: number;
  /** End of the word with trailing `,.;!?` stripped. */
  coreEnd: number;
  lower: string;
  core: string;
  used: boolean;
}

const WEEKDAYS = new Map<string, number>(
  Object.entries({
    mon: 0,
    monday: 0,
    tue: 1,
    tuesday: 1,
    wed: 2,
    wednesday: 2,
    thu: 3,
    thursday: 3,
    fri: 4,
    friday: 4,
    sat: 5,
    saturday: 5,
    sun: 6,
    sunday: 6,
  }),
);

const MONTHS = new Map<string, number>(
  Object.entries({
    jan: 1,
    january: 1,
    feb: 2,
    february: 2,
    mar: 3,
    march: 3,
    apr: 4,
    april: 4,
    may: 5,
    jun: 6,
    june: 6,
    jul: 7,
    july: 7,
    aug: 8,
    august: 8,
    sep: 9,
    sept: 9,
    september: 9,
    oct: 10,
    october: 10,
    nov: 11,
    november: 11,
    dec: 12,
    december: 12,
  }),
);

const TAG_RE = /^#([a-z][a-z0-9_-]{0,39})$/i;
const LIST_RE = /^\^([\p{L}\p{N}_-]+)$/u;
const QUOTED_LIST_RE = /(^|\s)(\^"([^"\n]+)")/g;
const ORDINAL_RE = /^(\d{1,2})(?:st|nd|rd|th)?$/;
const CLOCK_RE = /^(\d{1,2}):(\d{2})$/;
const AMPM_RE = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function iso(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

function tokenize(input: string): Word[] {
  const words: Word[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    const raw = m[0];
    const stripped = raw.replace(/[,.;!?]+$/, '');
    const core = stripped.length > 0 ? stripped : raw;
    words.push({
      start: m.index,
      end: m.index + raw.length,
      coreEnd: m.index + core.length,
      core,
      lower: core.toLowerCase(),
      used: false,
    });
  }
  return words;
}

/** Month/day in the next year if it has already passed. Null when the day doesn't exist. */
function monthDayDate(month: number, day: number, today: ISODate): ISODate | null {
  if (month < 1 || month > 12 || day < 1) return null;
  const { y } = parseISODate(today);
  for (const year of [y, y + 1]) {
    if (day > daysInMonth(year, month)) continue;
    const candidate = iso(year, month, day);
    if (candidate >= today) return candidate;
  }
  return null;
}

function parseTimeCore(words: Word[], i: number): { time: HHMM; count: number } | null {
  const w = words[i];
  if (!w || w.used) return null;
  if (w.lower === 'noon') return { time: '12:00', count: 1 };
  if (w.lower === 'midnight') return { time: '00:00', count: 1 };
  const ap = AMPM_RE.exec(w.lower);
  if (ap) return ampm(Number(ap[1]), ap[2] === undefined ? 0 : Number(ap[2]), ap[3] as string, 1);
  const clock = CLOCK_RE.exec(w.lower);
  const suffixWord = words[i + 1];
  if (
    clock &&
    suffixWord &&
    !suffixWord.used &&
    (suffixWord.lower === 'am' || suffixWord.lower === 'pm')
  ) {
    return ampm(Number(clock[1]), Number(clock[2]), suffixWord.lower, 2);
  }
  if (clock) {
    const h = Number(clock[1]);
    const min = Number(clock[2]);
    if (h <= 23 && min <= 59) return { time: `${pad2(h)}:${pad2(min)}`, count: 1 };
    return null;
  }
  const next = words[i + 1];
  if (
    /^\d{1,2}$/.test(w.lower) &&
    next &&
    !next.used &&
    (next.lower === 'am' || next.lower === 'pm')
  ) {
    return ampm(Number(w.lower), 0, next.lower, 2);
  }
  return null;
}

function ampm(
  h: number,
  min: number,
  suffix: string,
  count: number,
): { time: HHMM; count: number } | null {
  if (h < 1 || h > 12 || min > 59) return null;
  const h24 = (h % 12) + (suffix === 'pm' ? 12 : 0);
  return { time: `${pad2(h24)}:${pad2(min)}`, count };
}

/**
 * `noon`/`midnight` only count after `at`, or as the last meaningful token. `deep` is false while
 * checking "is the rest meta?", so that check never recurses into another bare noon check.
 */
function parseTime(words: Word[], i: number, deep = true): { time: HHMM; count: number } | null {
  const w = words[i];
  if (!w) return null;
  if (w.lower === 'at') {
    const first = words[i + 1];
    if (!first || first.used) return null;
    const inner = parseTimeCore(words, i + 1);
    if (inner) {
      // bare "at 5:30" (no am/pm) means evening for 1..7
      if (inner.count === 1 && CLOCK_RE.test(first.lower)) {
        const [h, m] = inner.time.split(':').map(Number) as [number, number];
        if (h >= 1 && h <= 7) return { time: `${pad2(h + 12)}:${pad2(m)}`, count: 2 };
      }
      return { time: inner.time, count: inner.count + 1 };
    }
    if (/^\d{1,2}$/.test(first.lower)) {
      const h = Number(first.lower);
      if (h >= 1 && h <= 23) return { time: `${pad2(h <= 7 ? h + 12 : h)}:00`, count: 2 };
    }
    return null;
  }
  if (w.lower === 'noon' || w.lower === 'midnight') {
    if (!deep || !restIsMeta(words, i + 1)) return null;
  }
  return parseTimeCore(words, i);
}

function parseDate(
  words: Word[],
  i: number,
  today: ISODate,
): { date: ISODate; count: number } | null {
  const w = words[i];
  if (!w) return null;
  const next = words[i + 1];
  const free = (x: Word | undefined): x is Word => !!x && !x.used;
  const lower = w.lower;

  if (lower === 'today') return { date: today, count: 1 };
  if (lower === 'tomorrow' || lower === 'tmr' || lower === 'tmrw') {
    return { date: addDays(today, 1), count: 1 };
  }

  const weekdayDate = (idx: number) => addDays(today, (idx - weekdayMon0(today) + 7) % 7);
  if ((lower === 'on' || lower === 'by' || lower === 'due') && free(next)) {
    const pwd = WEEKDAYS.get(next.lower);
    if (pwd !== undefined) return { date: weekdayDate(pwd), count: 2 };
    if (
      MONTHS.has(next.lower) ||
      (ORDINAL_RE.test(next.lower) && MONTHS.has(words[i + 2]?.lower ?? ''))
    ) {
      const inner = parseDate(words, i + 1, today);
      if (inner) return { date: inner.date, count: inner.count + 1 };
    }
  }
  const wd = WEEKDAYS.get(lower);
  // Weekday names collide with words ("sun cream", "Black Friday"): they only count as a
  // date when nothing but tags/list/time/repeat follows (or after on/by/due/next).
  if (wd !== undefined && restIsMeta(words, i + 1)) {
    return { date: addDays(today, (wd - weekdayMon0(today) + 7) % 7), count: 1 };
  }
  if (lower === 'next' && free(next)) {
    const nwd = WEEKDAYS.get(next.lower);
    if (nwd !== undefined) return { date: addDays(startOfWeekMon(today), 7 + nwd), count: 2 };
    return null;
  }

  if (lower === 'in' && free(next) && /^\d{1,3}$/.test(next.lower)) {
    const unit = words[i + 2];
    if (free(unit)) {
      const n = Number(next.lower);
      if (/^days?$/.test(unit.lower)) return { date: addDays(today, n), count: 3 };
      if (/^weeks?$/.test(unit.lower)) return { date: addDays(today, n * 7), count: 3 };
    }
    return null;
  }

  const month = MONTHS.get(lower);
  if (month !== undefined && free(next)) {
    const dm = ORDINAL_RE.exec(next.lower);
    if (dm) {
      const date = monthDayDate(month, Number(dm[1]), today);
      if (date) return { date, count: 2 };
    }
    return null;
  }
  const lead = ORDINAL_RE.exec(lower);
  if (lead && free(next) && MONTHS.get(next.lower) !== undefined) {
    const date = monthDayDate(MONTHS.get(next.lower) as number, Number(lead[1]), today);
    if (date) return { date, count: 2 };
    return null;
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(lower);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m))
      return { date: iso(y, m, d), count: 1 };
    return null;
  }
  const md = /^(\d{1,2})\/(\d{1,2})$/.exec(lower);
  if (md) {
    const date = monthDayDate(Number(md[1]), Number(md[2]), today);
    if (date) return { date, count: 1 };
  }
  return null;
}

/** True when every remaining unused word is a tag, list, time or repeat token. */
function restIsMeta(words: Word[], from: number): boolean {
  for (let j = from; j < words.length; j++) {
    const w = words[j] as Word;
    if (w.used) continue;
    if (TAG_RE.test(w.core) || LIST_RE.test(w.core)) continue;
    const t = parseTime(words, j, false);
    if (t) {
      j += t.count - 1;
      continue;
    }
    const r = parseRepeat(words, j);
    if (r) {
      j += r.count - 1;
      continue;
    }
    return false;
  }
  return true;
}

/** "on the 14th" / "on 14th" starting at words[j] (which must be `on`). Returns the day and the next word index. */
function parseOnDay(words: Word[], j: number): { day: number; next: number } | null {
  const on = words[j];
  if (!on || on.used || on.lower !== 'on') return null;
  let k = j + 1;
  const the = words[k];
  if (the && !the.used && the.lower === 'the') k++;
  const dayWord = words[k];
  const dm = dayWord && !dayWord.used ? /^(\d{1,2})(?:st|nd|rd|th)$/.exec(dayWord.lower) : null;
  if (!dm) return null;
  const day = Number(dm[1]);
  return day >= 1 && day <= 31 ? { day, next: k + 1 } : null;
}

function parseRepeat(
  words: Word[],
  i: number,
): { rule: RepeatRule; count: number; weekday?: number } | null {
  const w = words[i];
  if (!w) return null;
  if (w.lower === 'daily') return { rule: { kind: 'days', every: 1 }, count: 1 };
  if (w.lower === 'weekly') return { rule: { kind: 'weeks', every: 1 }, count: 1 };
  if (w.lower === 'monthly') {
    const od = parseOnDay(words, i + 1);
    if (od) return { rule: { kind: 'monthlyOn', day: od.day }, count: od.next - i };
    return { rule: { kind: 'months', every: 1 }, count: 1 };
  }
  if (w.lower !== 'every') return null;

  const a = words[i + 1];
  if (!a || a.used) return null;
  const wd = WEEKDAYS.get(a.lower);
  if (wd !== undefined) return { rule: { kind: 'weeks', every: 1 }, count: 2, weekday: wd };
  let every = 1;
  let unitWord = a;
  let count = 2;
  if (/^\d{1,3}$/.test(a.lower)) {
    every = Number(a.lower);
    const u = words[i + 2];
    if (!u || u.used || every < 1) return null;
    unitWord = u;
    count = 3;
  }
  const plural = every !== 1 || count === 3;
  const unit = unitWord.lower;
  const kind =
    unit === 'day' || (plural && unit === 'days')
      ? 'days'
      : unit === 'week' || (plural && unit === 'weeks')
        ? 'weeks'
        : unit === 'month' || (plural && unit === 'months')
          ? 'months'
          : null;
  if (!kind) return null;

  if (kind === 'months' && count === 2) {
    // "every month on the 14th"
    const od = parseOnDay(words, i + 2);
    if (od) return { rule: { kind: 'monthlyOn', day: od.day }, count: od.next - i };
  }
  return { rule: { kind, every }, count };
}

function nowHHMM(): HHMM {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Parses quick-add text. `now` (local "HH:MM") decides whether a time with no date means today
 * or tomorrow; it defaults to the current local time. Never throws.
 */
export function parseQuickAdd(input: string, today: ISODate, now?: HHMM): QuickAddResult {
  const empty: QuickAddResult = {
    title: '',
    dueDate: null,
    dueTime: null,
    tagNames: [],
    listName: null,
    repeat: null,
    tokens: [],
  };
  try {
    return parse(input, today, now);
  } catch {
    return { ...empty, title: typeof input === 'string' ? input.trim() : '' };
  }
}

function parse(input: string, today: ISODate, now: HHMM | undefined): QuickAddResult {
  const tokens: QuickToken[] = [];
  const words = tokenize(input);
  const tagNames: string[] = [];
  const listCands: { start: number; name: string }[] = [];
  let dueDate: ISODate | null = null;
  let dueTime: HHMM | null = null;
  let repeat: RepeatRule | null = null;
  let repeatWeekday: number | null = null;

  // Quoted multi-word lists first.
  QUOTED_LIST_RE.lastIndex = 0;
  let q: RegExpExecArray | null;
  while ((q = QUOTED_LIST_RE.exec(input))) {
    const start = q.index + (q[1] as string).length;
    const end = start + (q[2] as string).length;
    for (const w of words) if (w.start >= start && w.end <= end) w.used = true;
    tokens.push({ kind: 'list', text: input.slice(start, end), start, end });
    const name = (q[3] as string).trim();
    if (name) listCands.push({ start, name });
  }

  const take = (i: number, count: number, kind: QuickToken['kind']) => {
    const first = words[i] as Word;
    const last = words[i + count - 1] as Word;
    for (let k = i; k < i + count; k++) (words[k] as Word).used = true;
    tokens.push({
      kind,
      text: input.slice(first.start, last.coreEnd),
      start: first.start,
      end: last.coreEnd,
    });
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i] as Word;
    if (w.used) continue;

    const tag = TAG_RE.exec(w.core);
    if (tag) {
      const name = normalizeTagName(tag[1] as string);
      if (!tagNames.includes(name)) tagNames.push(name);
      take(i, 1, 'tag');
      continue;
    }
    const list = LIST_RE.exec(w.core);
    if (list) {
      listCands.push({ start: w.start, name: list[1] as string });
      take(i, 1, 'list');
      continue;
    }
    if (repeat === null) {
      const r = parseRepeat(words, i);
      if (r) {
        repeat = r.rule;
        repeatWeekday = r.weekday ?? null;
        take(i, r.count, 'repeat');
        i += r.count - 1;
        continue;
      }
    }
    if (dueDate === null) {
      const d = parseDate(words, i, today);
      if (d) {
        dueDate = d.date;
        take(i, d.count, 'date');
        i += d.count - 1;
        continue;
      }
    }
    if (dueTime === null) {
      const t = parseTime(words, i);
      if (t) {
        dueTime = t.time;
        take(i, t.count, 'time');
        i += t.count - 1;
        continue;
      }
    }
  }

  const listName =
    listCands.length > 0 ? listCands.reduce((a, b) => (b.start > a.start ? b : a)).name : null;

  // "every monday" with no explicit date: first such weekday on or after today.
  if (repeatWeekday !== null && dueDate === null) {
    let ahead = (repeatWeekday - weekdayMon0(today) + 7) % 7;
    // Today is that weekday but the time has already passed: start next week.
    if (ahead === 0 && dueTime !== null && dueTime <= (now ?? nowHHMM())) ahead = 7;
    dueDate = addDays(today, ahead);
  }
  if (dueTime !== null && dueDate === null) {
    dueDate = dueTime > (now ?? nowHHMM()) ? today : addDays(today, 1);
  }

  if (repeat && repeat.kind === 'months' && dueDate) {
    repeat = { ...repeat, anchorDay: parseISODate(dueDate).d };
  }

  const title = words
    .filter((w) => !w.used)
    .map((w) => input.slice(w.start, w.end))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  tokens.sort((a, b) => a.start - b.start);
  return { title, dueDate, dueTime, tagNames, listName, repeat, tokens };
}
