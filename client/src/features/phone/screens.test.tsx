import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { addDays, todayISO } from '@kaam/shared';
import { createList, createTask, saveSmartList, setDone, useLingerIds } from '../../data';
import { DEFAULT_FILTER } from '@kaam/shared';
import { CalendarScreen } from './CalendarScreen';
import { ListsScreen } from './ListsScreen';
import { TagsScreen } from './TagsScreen';
import { TodayScreen } from './TodayScreen';
import { renderPhone } from './testUtils';

const today = todayISO();

// Linger tests wait ~2.2s per row; keep headroom over vitest's 5s default under full-suite load.
vi.setConfig({ testTimeout: 20_000 });

describe('TodayScreen', () => {
  const seed = async () => {
    await createTask({ title: 'Late one', dueDate: addDays(today, -2), tagNames: ['home'] });
    await createTask({ title: 'Do now', dueDate: today, tagNames: ['homelab'] });
    await createTask({ title: 'Tomorrow thing', dueDate: addDays(today, 1), tagNames: ['home'] });
    await createTask({ title: 'This week', dueDate: addDays(today, 4) });
    await createTask({ title: 'Far away', dueDate: addDays(today, 20) });
    await createTask({ title: 'Undated' });
  };

  it('groups overdue, today, tomorrow and this week; leaves out later and undated tasks', async () => {
    await renderPhone(<TodayScreen />, '/today', seed);
    await screen.findByText('Do now');
    const groups = screen.getAllByRole('list').map((r) => r.getAttribute('aria-label'));
    expect(groups).toEqual(['Overdue tasks', 'Today tasks', 'Tomorrow tasks', 'This week tasks']);
    // Every row is a list item that knows its place.
    const today = screen.getByRole('list', { name: 'Today tasks' });
    expect(within(today).getAllByRole('listitem')[0]).toHaveAttribute('aria-posinset', '1');
    expect(screen.queryByText('Far away')).not.toBeInTheDocument();
    expect(screen.queryByText('Undated')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
  });

  it('tag chips filter the list through the URL, All clears it', async () => {
    const user = userEvent.setup();
    await renderPhone(<TodayScreen />, '/today', seed);
    await screen.findByText('Do now');
    const chips = screen.getByRole('group', { name: 'Filter by tag' });
    expect(within(chips).getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(chips).getByRole('button', { name: '#home' }));
    await waitFor(() => expect(screen.queryByText('Do now')).not.toBeInTheDocument());
    expect(screen.getByText('Late one')).toBeInTheDocument();
    expect(screen.getByText('Tomorrow thing')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/today?tags=home');
    expect(within(chips).getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(within(chips).getByRole('button', { name: '#homelab' }));
    await screen.findByText('Do now');
    await user.click(within(chips).getByRole('button', { name: 'All' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/today$/));
  });

  it('shows the empty copy for a filter with no matches', async () => {
    await renderPhone(<TodayScreen />, '/today?tags=home&mode=all', async () => {
      await createTask({ title: 'Only work', dueDate: today, tagNames: ['work'] });
      await createTask({ title: 'x', tagNames: ['home'] });
    });
    expect(await screen.findByText('Nothing matches these tags')).toBeInTheDocument();
    expect(
      screen.getByText('Try matching any tag instead of all, or clear the filter.'),
    ).toBeInTheDocument();
  });

  it('the checkbox completes the task: it lingers struck through with Undo, then goes', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<TodayScreen />, '/today', seed);
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Do now' }));
    await screen.findByRole('checkbox', { name: 'Mark not done: Do now' });
    expect(store.getDataset().tasks.find((t) => t.title === 'Do now')?.done).toBe(true);
    expect(await screen.findByText('Task completed')).toBeInTheDocument();
    expect((await screen.findAllByRole('button', { name: 'Undo' }))[0]).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Do now')).not.toBeInTheDocument(), {
      timeout: 3500,
    });
    expect(screen.getByText('Late one')).toBeInTheDocument();
  });

  it('Undo during the linger puts the task back for good', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<TodayScreen />, '/today', seed);
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Do now' }));
    await waitFor(() =>
      expect(store.getDataset().tasks.find((t) => t.title === 'Do now')?.done).toBe(true),
    );
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(
      () => expect(store.getDataset().tasks.find((t) => t.title === 'Do now')?.done).toBe(false),
      { timeout: 3000 },
    );
    const lingering = renderHook(() => useLingerIds());
    expect(lingering.result.current.size).toBe(0); // Undo cancelled it
    for (let t = 0; t < 2600; t += 100) {
      await new Promise((r) => setTimeout(r, 100));
      const rows = document.querySelectorAll('[data-task-id]');
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r.className).not.toMatch(/leaving/);
    }
    expect(screen.getByRole('checkbox', { name: 'Mark done: Do now' })).not.toBeChecked();
  });

  it('focus goes to the Add button when the last row leaves, and stays put if the user clicked away', async () => {
    const user = userEvent.setup();
    await renderPhone(<TodayScreen />, '/today', async () => {
      await createTask({ title: 'Only one', dueDate: today });
    });
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Only one' }));
    await waitFor(() => expect(screen.queryByText('Only one')).not.toBeInTheDocument(), {
      timeout: 8000,
    });
    await waitFor(
      () => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add task' })),
      { timeout: 3000 },
    );
  });

  it('a user who clicked away before the row left keeps focus on the body', async () => {
    const user = userEvent.setup();
    await renderPhone(<TodayScreen />, '/today', seed);
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Late one' }));
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByText('Late one')).not.toBeInTheDocument(), {
      timeout: 8000,
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(document.activeElement).toBe(document.body);
  });

  it('focus moves to the next row when the focused row leaves after its linger', async () => {
    const user = userEvent.setup();
    await renderPhone(<TodayScreen />, '/today', seed);
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Late one' }));
    await waitFor(() => expect(screen.queryByText('Late one')).not.toBeInTheDocument(), {
      timeout: 8000,
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('checkbox', { name: 'Mark done: Do now' }),
      ),
    );
  });

  it('a task completed elsewhere hides at once; with Show completed on it stays struck through', async () => {
    const off = await renderPhone(<TodayScreen />, '/today', seed);
    await screen.findByText('Do now');
    await act(async () => {
      await setDone(off.store.getDataset().tasks.find((t) => t.title === 'Do now')!.id, true);
    });
    await waitFor(() => expect(screen.queryByText('Do now')).not.toBeInTheDocument(), {
      timeout: 500,
    });
    off.unmount();
    const on = await renderPhone(<TodayScreen />, '/today?done=1', seed);
    await screen.findByText('Do now');
    await act(async () => {
      await setDone(on.store.getDataset().tasks.find((t) => t.title === 'Do now')!.id, true);
    });
    expect(await screen.findByRole('checkbox', { name: 'Mark not done: Do now' })).toBeChecked();
  });

  it('opens the filter with the current params', async () => {
    await renderPhone(<TodayScreen />, '/today?tags=home&mode=all', seed);
    expect(screen.getByRole('link', { name: 'Filter by tags and lists' })).toHaveAttribute(
      'href',
      '/filter?tags=home&mode=all',
    );
  });
});

describe('CalendarScreen', () => {
  const seed = async () => {
    await createTask({ title: 'On the day', dueDate: addDays(today, 2) });
    await createTask({ title: 'Today task', dueDate: today });
  };

  it('selecting a day fills the agenda sheet and the Add button presets that day', async () => {
    const user = userEvent.setup();
    await renderPhone(<CalendarScreen />, '/calendar', seed);
    await screen.findByText('Today task');
    expect(screen.getByText('1 open of 1')).toBeInTheDocument();
    const target = addDays(today, 2);
    const day = Number(target.slice(8));
    const month = target.slice(0, 7) === today.slice(0, 7);
    if (month) {
      await user.click(
        screen.getByRole('button', { name: new RegExp(`^[A-Za-z]+ ${day}, 1 task$`) }),
      );
      await screen.findByText('On the day');
      expect(screen.queryByText('Today task')).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Add task on selected day' }));
    expect(await screen.findByRole('dialog', { name: 'Add task' })).toBeInTheDocument();
    if (month) expect(screen.getByText(/^Due /)).toBeInTheDocument();
  });

  it('shows the empty agenda copy for an empty day', async () => {
    await renderPhone(<CalendarScreen />, `/calendar?day=${addDays(today, 3)}`, seed);
    expect(await screen.findByText('No tasks on this day. Tap + to add one.')).toBeInTheDocument();
  });

  it('month buttons change the month in the URL', async () => {
    const user = userEvent.setup();
    await renderPhone(<CalendarScreen />, '/calendar?month=2026-12&day=2026-12-14', seed);
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByTestId('location')).toHaveTextContent('month=2027-01');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('January 2027');
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('November 2026');
  });

  it('Week shows 7 days and Agenda lists the days with tasks', async () => {
    const user = userEvent.setup();
    await renderPhone(<CalendarScreen />, '/calendar', seed);
    await user.click(screen.getByRole('button', { name: 'Week' }));
    const grid = screen.getByTestId('calendar-grid');
    expect(within(grid).getAllByRole('button')).toHaveLength(7);
    await user.click(screen.getByRole('button', { name: 'Agenda' }));
    const agenda = await screen.findByRole('region', { name: 'Agenda' });
    expect(within(agenda).getAllByRole('heading', { level: 3 })).toHaveLength(2);
  });
});

describe('ListsScreen', () => {
  it('lists the lists with counts, smart lists and Settings', async () => {
    await renderPhone(<ListsScreen />, '/lists', async () => {
      const id = await createList('Errands');
      await createTask({ title: 'A', listId: id });
      await createTask({ title: 'B' });
      await saveSmartList('Everything', DEFAULT_FILTER);
    });
    const inbox = await screen.findByRole('link', { name: /^Inbox/ });
    expect(inbox).toHaveTextContent('1');
    expect(screen.getByRole('link', { name: /^Errands/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/lists?view=list:'),
    );
    expect(screen.getByRole('link', { name: /^Everything/ })).toHaveAttribute(
      'href',
      expect.stringContaining('?view=smart:'),
    );
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.queryByRole('button', { name: 'Options for Inbox' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Options for Errands' })).toBeInTheDocument();
  });

  it('shows filtered tasks with a Clear filter action', async () => {
    const user = userEvent.setup();
    await renderPhone(<ListsScreen />, '/lists?tags=home', async () => {
      await createTask({ title: 'Home thing', tagNames: ['home'] });
      await createTask({ title: 'Other' });
    });
    expect(await screen.findByRole('heading', { name: 'Filtered tasks' })).toBeInTheDocument();
    expect(screen.getByText('Home thing')).toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/lists$/);
  });

  it('renames and deletes a list through its menu', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<ListsScreen />, '/lists', async () => {
      await createList('Old name');
    });
    await user.click(await screen.findByRole('button', { name: 'Options for Old name' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = await screen.findByLabelText('Name');
    await user.clear(input);
    await user.type(input, 'New name');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await screen.findByRole('link', { name: /^New name/ });
    await user.click(screen.getByRole('button', { name: 'Options for New name' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(store.getDataset().lists.filter((l) => l.name === 'New name')).toHaveLength(0),
    );
  });
});

describe('TagsScreen', () => {
  it('lists tags with counts and links to Today filtered by the tag', async () => {
    await renderPhone(<TagsScreen />, '/tags', async () => {
      await createTask({ title: 'A', tagNames: ['home'] });
      await createTask({ title: 'B', tagNames: ['home'] });
    });
    const link = await screen.findByRole('link', { name: /^#home/ });
    expect(link).toHaveAttribute('href', '/today?tags=home');
    expect(link).toHaveTextContent('2');
  });

  it('renames a tag and changes its colour from the edit sheet', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<TagsScreen />, '/tags', async () => {
      await createTask({ title: 'A', tagNames: ['home'] });
    });
    await user.click(await screen.findByRole('button', { name: 'Edit #home' }));
    const input = await screen.findByLabelText('Name');
    await user.clear(input);
    await user.type(input, 'house');
    await user.click(screen.getByRole('radio', { name: '#7C3AED' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(store.getDataset().tags[0]).toMatchObject({ name: 'house', color: '#7C3AED' }),
    );
    await screen.findByRole('link', { name: /^#house/ });
  });

  it('deletes a tag after confirming', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<TagsScreen />, '/tags', async () => {
      await createTask({ title: 'A', tagNames: ['gone'] });
    });
    await user.click(await screen.findByRole('button', { name: 'Edit #gone' }));
    await user.click(await screen.findByRole('button', { name: 'Delete tag' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(store.getDataset().tags).toHaveLength(0));
  });

  it('creates a new tag', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<TagsScreen />, '/tags');
    await user.click(screen.getByRole('button', { name: 'New tag' }));
    await user.type(await screen.findByLabelText('Name'), 'fresh');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.getDataset().tags.map((t) => t.name)).toEqual(['fresh']));
  });
});
