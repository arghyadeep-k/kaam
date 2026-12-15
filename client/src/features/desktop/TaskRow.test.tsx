import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Tag, Task, TaskView } from '@kaam/shared';
import { TaskRow, type RowActions } from './TaskRow';

const task = (over: Partial<Task> = {}): Task => ({
  id: 'T1',
  updatedAt: '',
  deleted: false,
  title: 'Pay electric bill',
  listId: 'L1',
  dueDate: '2026-12-14',
  dueTime: null,
  repeat: null,
  reminder: null,
  notes: '',
  done: false,
  doneAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  repeatOf: null,
  ...over,
});
const tag: Tag = {
  id: 'G1',
  updatedAt: '',
  deleted: false,
  name: 'home',
  color: '#C2410C',
  sort: 0,
};
const view = (t: Task): TaskView => ({
  task: t,
  list: { id: 'L1', updatedAt: '', deleted: false, name: 'Personal', sort: 1, createdAt: '' },
  tags: [tag],
  tagIds: [tag.id],
  subtasks: [],
});
const stop = { tabStop: true, pos: 1, size: 1 };
const actions = (): RowActions => ({
  select: vi.fn(),
  toggle: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
  activate: vi.fn(),
  jump: vi.fn(),
});

describe('TaskRow', () => {
  it('shows the row content and marks the selected row', () => {
    render(
      <TaskRow
        view={view(task())}
        today="2026-12-14"
        selected
        flash={false}
        {...stop}
        actions={actions()}
      />,
    );
    const row = screen.getByRole('listitem');
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Personal')).toBeInTheDocument();
    expect(screen.getByText('home')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'Mark done: Pay electric bill' }),
    ).not.toBeChecked();
  });

  it('is not current when not selected', () => {
    render(
      <TaskRow
        view={view(task())}
        today="2026-12-14"
        selected={false}
        flash={false}
        {...stop}
        actions={actions()}
      />,
    );
    expect(screen.getByRole('listitem')).not.toHaveAttribute('aria-current');
  });

  it('clicking the title selects; the checkbox toggles', async () => {
    const a = actions();
    const user = userEvent.setup();
    render(
      <TaskRow
        view={view(task())}
        today="2026-12-14"
        selected={false}
        flash={false}
        {...stop}
        actions={a}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Pay electric bill' }));
    expect(a.select).toHaveBeenCalledWith('T1');
    await user.click(screen.getByRole('checkbox'));
    expect(a.toggle).toHaveBeenCalledWith('T1', true);
  });

  it('handles Space, arrows, Delete and Escape on the title button', async () => {
    const a = actions();
    const user = userEvent.setup();
    render(
      <TaskRow
        view={view(task())}
        today="2026-12-14"
        selected
        flash={false}
        {...stop}
        actions={a}
      />,
    );
    screen.getByRole('button', { name: 'Pay electric bill' }).focus();
    await user.keyboard(' ');
    expect(a.toggle).toHaveBeenCalledTimes(1);
    expect(a.toggle).toHaveBeenCalledWith('T1', true);
    await user.keyboard('{ArrowDown}');
    expect(a.move).toHaveBeenLastCalledWith('T1', 1);
    await user.keyboard('{ArrowUp}');
    expect(a.move).toHaveBeenLastCalledWith('T1', -1);
    await user.keyboard('{Home}');
    expect(a.jump).toHaveBeenLastCalledWith('first');
    await user.keyboard('{End}');
    expect(a.jump).toHaveBeenLastCalledWith('last');
    await user.keyboard('{Delete}');
    expect(a.remove).toHaveBeenCalledWith('T1', 'Pay electric bill');
    await user.keyboard('{Escape}');
    expect(a.clear).toHaveBeenCalled();
  });

  it('is one Tab stop per list: only the tab-stop row focuses its title; the checkbox never does', async () => {
    const a = actions();
    const user = userEvent.setup();
    render(
      <div>
        <TaskRow
          view={view(task())}
          today="2026-12-14"
          selected={false}
          flash={false}
          tabStop
          pos={1}
          size={2}
          actions={a}
        />
        <TaskRow
          view={view(task({ id: 'T2', title: 'Second' }))}
          today="2026-12-14"
          selected={false}
          flash={false}
          tabStop={false}
          pos={2}
          size={2}
          actions={a}
        />
      </div>,
    );
    expect(screen.getByRole('button', { name: 'Pay electric bill' })).toHaveAttribute(
      'tabindex',
      '0',
    );
    expect(screen.getByRole('button', { name: 'Second' })).toHaveAttribute('tabindex', '-1');
    for (const c of screen.getAllByRole('checkbox')) expect(c).toHaveAttribute('tabindex', '-1');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Pay electric bill' })).toHaveFocus();
    expect(a.activate).toHaveBeenCalledWith('T1');
    // list semantics
    const items = screen.getAllByRole('listitem');
    expect(items[1]).toHaveAttribute('aria-posinset', '2');
    expect(items[1]).toHaveAttribute('aria-setsize', '2');
  });

  it('Space on the checkbox toggles exactly once', async () => {
    const a = actions();
    const user = userEvent.setup();
    render(
      <TaskRow
        view={view(task())}
        today="2026-12-14"
        selected
        flash={false}
        {...stop}
        actions={a}
      />,
    );
    screen.getByRole('checkbox').focus();
    await user.keyboard(' ');
    expect(a.toggle).toHaveBeenCalledTimes(1);
  });

  it('shows a done task muted and struck through, and not as due today', () => {
    render(
      <TaskRow
        view={view(task({ done: true }))}
        today="2026-12-14"
        selected={false}
        flash={false}
        {...stop}
        actions={actions()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Pay electric bill' }).className).toContain('done');
    expect(screen.getByText('Today').className).not.toContain('dueToday');
    expect(screen.getByRole('checkbox', { name: /Mark not done/ })).toBeChecked();
  });
});
