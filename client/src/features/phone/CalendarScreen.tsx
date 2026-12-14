import { memo, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  addDays,
  addMonthKey,
  dayCountLabel,
  isValidISODate,
  monthTitle,
  parseISODate,
  phoneDayTitle,
  type ISODate,
} from '@kaam/shared';
import { Icon, IconButton, Segmented, cx } from '../../components';
import { useTaskViews, useToday } from '../../data';
import {
  agendaDays,
  groupByDate,
  monthCells,
  monthKey,
  weekCells,
  type CalendarRange,
  type DayCell,
} from './calendarModel';
import { PhoneFrame } from './PhoneFrame';
import { TaskRow } from './TaskRow';
import { monthSwipe } from './swipe';
import { useUrlFilter } from './useUrlFilter';
import phone from './phone.module.css';
import styles from './CalendarScreen.module.css';

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const RANGES = [
  { value: 'month', label: 'Month' },
  { value: 'week', label: 'Week' },
  { value: 'agenda', label: 'Agenda' },
] as const;

const Cell = memo(function Cell({ c, onPick }: { c: DayCell; onPick: (d: ISODate) => void }) {
  return (
    <button
      type="button"
      className={cx(
        styles.cell,
        !c.inMonth && styles.out,
        c.isToday && styles.today,
        c.isSelected && styles.selected,
      )}
      aria-label={c.aria}
      aria-pressed={c.isSelected}
      aria-current={c.isToday ? 'date' : undefined}
      onClick={() => onPick(c.date)}
    >
      <span>{c.n}</span>
      <span aria-hidden="true" className={styles.dots}>
        {c.dots.map((color, i) => (
          <span key={i} className={styles.dot} style={{ background: color }} />
        ))}
      </span>
    </button>
  );
});

export function CalendarScreen() {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const { filter } = useUrlFilter();

  const dayParam = params.get('day');
  const monthParam = params.get('month');
  const rangeParam = params.get('range');
  const range: CalendarRange =
    rangeParam === 'week' || rangeParam === 'agenda' ? rangeParam : 'month';
  const monthMatch = monthParam ? MONTH_RE.exec(monthParam) : null;
  const selected: ISODate =
    dayParam && isValidISODate(dayParam)
      ? dayParam
      : monthMatch && monthKey(today) !== monthParam
        ? `${monthParam}-01`
        : today;
  const month = monthMatch
    ? { y: Number(monthMatch[1]), m: Number(monthMatch[2]) }
    : parseISODate(selected);

  const go = (next: { day?: ISODate; month?: string; range?: CalendarRange }) => {
    const p = new URLSearchParams(params);
    if (next.day) p.set('day', next.day);
    if (next.month) p.set('month', next.month);
    if (next.range) {
      if (next.range === 'month') p.delete('range');
      else p.set('range', next.range);
    }
    setParams(p, { replace: true });
  };
  const pick = (d: ISODate) => go({ day: d, month: monthKey(d) });
  const goMonth = (delta: number) => {
    const t = addMonthKey(month.y, month.m, delta);
    const key = `${t.y}-${String(t.m).padStart(2, '0')}`;
    go({ month: key, day: monthKey(today) === key ? today : `${key}-01` });
  };
  const goWeek = (delta: number) => pick(addDays(selected, delta * 7));
  const step = (delta: number) => (range === 'week' ? goWeek(delta) : goMonth(delta));

  const views = useTaskViews({ ...filter, view: 'all', search: '', showDone: true }, today);
  const byDate = useMemo(() => groupByDate(views), [views]);
  const cells = useMemo(
    () =>
      range === 'week'
        ? weekCells(byDate, today, selected)
        : monthCells(month.y, month.m, byDate, today, selected),
    [range, byDate, today, selected, month.y, month.m],
  );
  const dayViews = byDate.get(selected) ?? [];
  const open = dayViews.filter((v) => !v.task.done).length;
  const agenda = useMemo(
    () => (range === 'agenda' ? agendaDays(views, today) : []),
    [range, views, today],
  );

  const title =
    range === 'month'
      ? monthTitle(month.y, month.m)
      : range === 'week'
        ? monthTitle(parseISODate(selected).y, parseISODate(selected).m)
        : monthTitle(parseISODate(today).y, parseISODate(today).m);

  const swipe = useRef<{ x: number; y: number } | null>(null);

  return (
    <PhoneFrame
      fab={
        range === 'agenda'
          ? { label: 'Add task' }
          : { label: 'Add task on selected day', date: selected }
      }
    >
      <header className={cx(phone.header, phone.headerCentered)}>
        <h1 className={cx(phone.h1, phone.h1Sm)}>{title}</h1>
        {range !== 'agenda' && (
          <div className={styles.nav}>
            <IconButton
              size={44}
              bordered
              tone="ink"
              aria-label={range === 'week' ? 'Previous week' : 'Previous month'}
              onClick={() => step(-1)}
            >
              <Icon name="chevron-left" size={20} />
            </IconButton>
            <IconButton
              size={44}
              bordered
              tone="ink"
              aria-label={range === 'week' ? 'Next week' : 'Next month'}
              onClick={() => step(1)}
            >
              <Icon name="chevron-right" size={20} />
            </IconButton>
          </div>
        )}
      </header>

      <div className={styles.segWrap}>
        <Segmented
          aria-label="Calendar range"
          size="phone"
          className={styles.seg}
          items={[...RANGES]}
          value={range}
          onChange={(r) => go({ range: r })}
        />
      </div>

      {range !== 'agenda' && (
        <div className={styles.gridWrap}>
          <div aria-hidden="true" className={styles.weekdays}>
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div
            className={styles.grid}
            data-testid="calendar-grid"
            onPointerDown={(e) => {
              swipe.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={(e) => {
              const s = swipe.current;
              swipe.current = null;
              if (!s) return;
              const dir = monthSwipe(e.clientX - s.x, e.clientY - s.y);
              if (dir !== 0) step(dir);
            }}
            onPointerCancel={() => (swipe.current = null)}
          >
            {cells.map((c) => (
              <Cell key={c.date} c={c} onPick={pick} />
            ))}
          </div>
        </div>
      )}

      <section
        className={styles.sheet}
        aria-label={range === 'agenda' ? 'Agenda' : `Tasks on ${selected}`}
      >
        {range === 'agenda' ? (
          <>
            <div className={styles.sheetHead}>
              <h2 className={styles.sheetTitle}>Next 30 days</h2>
            </div>
            <div className={styles.list}>
              {agenda.map((d) => (
                <div key={d.date} className={styles.agendaDay}>
                  <h3 className={styles.dayHeading}>{d.title}</h3>
                  {d.views.map((v, i) => (
                    <TaskRow
                      key={v.task.id}
                      view={v}
                      today={today}
                      variant="agenda"
                      divider={i > 0}
                    />
                  ))}
                </div>
              ))}
              {agenda.length === 0 && (
                <div className={styles.empty}>Nothing scheduled in the next 30 days.</div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className={styles.sheetHead}>
              <h2 className={styles.sheetTitle}>{phoneDayTitle(selected, today)}</h2>
              <span className={styles.count}>{dayCountLabel(open, dayViews.length)}</span>
            </div>
            <div className={styles.list}>
              {dayViews.map((v, i) => (
                <TaskRow key={v.task.id} view={v} today={today} variant="agenda" divider={i > 0} />
              ))}
              {dayViews.length === 0 && (
                <div className={styles.empty}>No tasks on this day. Tap + to add one.</div>
              )}
            </div>
          </>
        )}
      </section>
    </PhoneFrame>
  );
}
