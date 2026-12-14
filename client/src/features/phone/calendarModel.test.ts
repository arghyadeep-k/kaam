import { describe, expect, it } from 'vitest';
import { groupByDate, type Tag, type Task, type TaskView } from '@kaam/shared';
import { DONE_DOT, NO_TAG_DOT, agendaDays, monthCells, weekCells } from './calendarModel';

let n = 0;
function view(dueDate: string | null, opts: { done?: boolean; tag?: string } = {}): TaskView {
  const id = `T${++n}`;
  const tags: Tag[] = opts.tag
    ? [
        {
          id: `tag-${opts.tag}`,
          name: opts.tag,
          color: opts.tag,
          sort: 0,
          updatedAt: '',
          deleted: false,
        },
      ]
    : [];
  const task = {
    id,
    title: id,
    dueDate,
    dueTime: null,
    done: opts.done ?? false,
  } as unknown as Task;
  return { task, list: undefined, tags, tagIds: tags.map((t) => t.id), subtasks: [] };
}

const TODAY = '2026-12-14';

describe('monthCells', () => {
  const views = [
    view('2026-12-14', { tag: '#aaa' }),
    view('2026-12-14', { tag: '#bbb', done: true }),
    view('2026-12-14'),
    view('2026-12-14', { tag: '#ddd' }),
    view('2026-12-03', { tag: '#eee', done: true }),
  ];
  const cells = monthCells(2026, 12, groupByDate(views), TODAY, '2026-12-14');

  it('is a Monday-first grid of 35 cells, dimming the neighbouring months', () => {
    expect(cells).toHaveLength(35);
    expect(cells[0]).toMatchObject({ date: '2026-11-30', n: 30, inMonth: false });
    expect(cells[1]).toMatchObject({ date: '2026-12-01', inMonth: true });
    expect(cells[34]).toMatchObject({ date: '2027-01-03', inMonth: false });
  });

  it('marks today and the selected day', () => {
    const c = cells.find((x) => x.date === TODAY);
    expect(c).toMatchObject({ isToday: true, isSelected: true });
    expect(cells.filter((x) => x.isSelected)).toHaveLength(1);
  });

  it('shows at most 3 dots: first tag colour, done grey, untagged grey-ish', () => {
    const c = cells.find((x) => x.date === TODAY);
    expect(c?.count).toBe(4);
    expect(c?.dots).toEqual(['#aaa', DONE_DOT, NO_TAG_DOT]);
  });

  it('labels cells like the design', () => {
    expect(cells.find((x) => x.date === TODAY)?.aria).toBe('December 14, 4 tasks');
    expect(cells.find((x) => x.date === '2026-12-03')?.aria).toBe('December 3, 1 task');
    expect(cells.find((x) => x.date === '2026-12-09')?.aria).toBe('December 9');
    expect(cells[0]?.aria).toBe('November 30');
    expect(cells[34]?.aria).toBe('January 3');
  });

  it('uses 42 cells when the month needs six weeks', () => {
    expect(monthCells(2026, 8, new Map(), TODAY, TODAY)).toHaveLength(42);
  });
});

describe('weekCells', () => {
  it('is the Monday-to-Sunday week of the selected day', () => {
    const cells = weekCells(groupByDate([view('2026-12-16')]), TODAY, '2026-12-17');
    expect(cells.map((c) => c.date)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(cells[3]?.isSelected).toBe(true);
    expect(cells[0]?.isToday).toBe(true);
    expect(cells[2]?.count).toBe(1);
  });
});

describe('agendaDays', () => {
  it('lists the next 30 days with tasks, skipping empty days and the past', () => {
    const views = [
      view('2026-12-10'),
      view('2026-12-14'),
      view('2026-12-14'),
      view('2026-12-20'),
      view('2027-01-12'),
      view('2027-01-13'),
      view(null),
    ];
    const days = agendaDays(views, TODAY);
    expect(days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-20', '2027-01-12']);
    expect(days[0]?.title).toBe('Today · Mon, Dec 14');
    expect(days[0]?.views).toHaveLength(2);
    expect(days[1]?.title).toBe('Sun, Dec 20');
  });
});
