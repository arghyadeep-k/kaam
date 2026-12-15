import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createTag, createTask, setDone, updateTask } from '../../data';
import { CalendarPage } from './CalendarPage';
import { renderDesktop } from './testUtils';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

// CalendarPage brings its own providers.
async function setup(url: string) {
  return renderDesktop(<CalendarPage />, url, false);
}

describe('CalendarPage month grid', () => {
  it('renders 35 cells for December 2026, Monday first, with day numbers', async () => {
    await setup('/calendar?month=2026-12');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('December 2026');
    const cells = document.querySelectorAll('[data-date]');
    expect(cells).toHaveLength(35);
    expect(cells[0]).toHaveAttribute('data-date', '2026-11-30');
    expect(cells[34]).toHaveAttribute('data-date', '2027-01-03');
  });

  it('renders 42 cells for a month that spans six weeks', async () => {
    await setup('/calendar?month=2026-08');
    expect(document.querySelectorAll('[data-date]')).toHaveLength(42);
  });

  it('shows at most 3 pills and "+N more" that opens the whole day', async () => {
    const user = userEvent.setup();
    await setup('/calendar?month=2026-12');
    await act(async () => {
      for (const n of ['A', 'B', 'C', 'D', 'E']) {
        const id = await createTask({ title: `Task ${n}`, dueDate: '2026-12-10' });
        if (n === 'B') await setDone(id, true);
      }
    });
    const cell = document.querySelector('[data-date="2026-12-10"]') as HTMLElement;
    expect(within(cell).getAllByRole('link')).toHaveLength(3);
    await user.click(within(cell).getByRole('button', { name: '+2 more' }));
    const dialog = screen.getByRole('dialog', { name: 'Thu, Dec 10' });
    expect(within(dialog).getAllByRole('link')).toHaveLength(5);
  });

  it('shows done tasks muted, links pills to the task, and lists unscheduled cards', async () => {
    await setup('/calendar?month=2026-12');
    let doneId = '';
    await act(async () => {
      doneId = await createTask({ title: 'Finished thing', dueDate: '2026-12-03' });
      await setDone(doneId, true);
      await createTask({ title: 'Someday thing' });
    });
    const pill = within(
      document.querySelector('[data-date="2026-12-03"]') as HTMLElement,
    ).getByRole('link');
    expect(pill.className).toContain('pillDone');
    expect(pill).toHaveAttribute('href', `/tasks?sel=${doneId}&done=1`);
    const panel = screen.getByRole('complementary', { name: 'Unscheduled tasks' });
    expect(within(panel).getByText('Someday thing')).toBeInTheDocument();
    expect(within(panel).getByText('Calendar feed')).toBeInTheDocument();
  });

  it('moves a task with the keyboard-friendly "Move to…" dialog', async () => {
    const user = userEvent.setup();
    const { store } = await setup('/calendar?month=2026-12');
    let id = '';
    await act(async () => {
      id = await createTask({ title: 'Move me' });
    });
    await user.click(screen.getByRole('button', { name: 'Move to… Move me' }));
    const dialog = screen.getByRole('dialog', { name: 'Move to…' });
    const input = within(dialog).getByLabelText('Date');
    await user.type(input, '2026-12-20');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(store.getDataset().tasks.find((t) => t.id === id)?.dueDate).toBe('2026-12-20'),
    );
    await act(async () => {
      await updateTask(id, { dueDate: null });
    });
  });

  it('navigates months and switches to the week view', async () => {
    const user = userEvent.setup();
    const { router } = await setup('/calendar?month=2026-12');
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(router.state.location.search).toContain('month=2027-01');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('January 2027');
    await user.click(screen.getByRole('button', { name: 'Week' }));
    expect(router.state.location.search).toContain('week=');
    expect(document.querySelectorAll('[data-date]')).toHaveLength(7);
  });

  it('a done task\'s pill link says ", done", an open one does not', async () => {
    await setup('/calendar?month=2026-12');
    await act(async () => {
      const a = await createTask({ title: 'Open one', dueDate: '2026-12-03' });
      const b = await createTask({ title: 'Closed one', dueDate: '2026-12-03' });
      await setDone(b, true);
      void a;
    });
    const cell = document.querySelector('[data-date="2026-12-03"]') as HTMLElement;
    expect(within(cell).getByRole('link', { name: 'Closed one, done' })).toBeInTheDocument();
    expect(within(cell).getByRole('link', { name: 'Open one' })).toBeInTheDocument();
  });

  it('every Move to… button names its task, in the grid and in the Unscheduled panel', async () => {
    await setup('/calendar?month=2026-12');
    await act(async () => {
      await createTask({ title: 'Dated one', dueDate: '2026-12-03' });
      await createTask({ title: 'Loose one' });
      await createTask({ title: 'Loose two' });
    });
    const panel = screen.getByRole('complementary', { name: 'Unscheduled tasks' });
    expect(within(panel).getByRole('button', { name: 'Move to… Loose one' })).toHaveTextContent(
      'Move to…',
    );
    expect(within(panel).getByRole('button', { name: 'Move to… Loose two' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move to… Dated one' })).toBeInTheDocument();
  });

  it('tags show in their set order: the first tag colours the pill dot', async () => {
    await setup('/calendar?month=2026-12');
    await act(async () => {
      await createTag('zebra', '#111111');
      await createTag('apple', '#222222');
      await createTask({ title: 'Striped', dueDate: '2026-12-03', tagNames: ['apple', 'zebra'] });
    });
    const dot = document.querySelector(
      '[data-date="2026-12-03"] [data-pill] span[aria-hidden]',
    ) as HTMLElement;
    // zebra was created first, so it sorts first even though "apple" is first alphabetically
    expect(dot.style.background).toBe('rgb(17, 17, 17)');
  });

  it('after a Move, focus lands on the pill on its new day', async () => {
    const user = userEvent.setup();
    await setup('/calendar?month=2026-12');
    await act(async () => {
      await createTask({ title: 'Focus me' });
    });
    await user.click(screen.getByRole('button', { name: 'Move to… Focus me' }));
    const dialog = screen.getByRole('dialog', { name: 'Move to…' });
    await user.type(within(dialog).getByLabelText('Date'), '2026-12-21');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    const pill = await within(
      document.querySelector('[data-date="2026-12-21"]') as HTMLElement,
    ).findByRole('link', { name: 'Focus me' });
    await waitFor(() => expect(pill).toHaveFocus());
  });

  it('after a Move to a day that is not shown, focus goes to the next unscheduled card', async () => {
    const user = userEvent.setup();
    await setup('/calendar?month=2026-12');
    await act(async () => {
      await createTask({ title: 'Alpha loose' });
      await createTask({ title: 'Beta loose' });
    });
    const panel = screen.getByRole('complementary', { name: 'Unscheduled tasks' });
    const first = within(panel).getAllByRole('link')[0] as HTMLElement;
    const second = within(panel).getAllByRole('link')[1] as HTMLElement;
    const firstTitle = first.textContent as string;
    await user.click(within(panel).getByRole('button', { name: `Move to… ${firstTitle}` }));
    const dialog = screen.getByRole('dialog', { name: 'Move to…' });
    await user.type(within(dialog).getByLabelText('Date'), '2031-05-05');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(second).toHaveFocus());
  });
});
