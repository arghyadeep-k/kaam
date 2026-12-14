import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createTask, setDone, updateTask } from '../../data';
import { CalendarPage } from './CalendarPage';
import { renderDesktop } from './testUtils';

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
    await user.click(screen.getByRole('button', { name: 'Move to…' }));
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
});
